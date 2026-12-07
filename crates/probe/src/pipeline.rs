use std::collections::HashMap;
use std::path::Path;
use std::time::Instant;
use serde::{Deserialize, Serialize};
use slidecraft_ir::{DeckIR, ElementBase, SlideElementIR, SlideIR, SlideTransitionType};
use slidecraft_ooxml::{
    audit_compiled_pptx, compile_deck_to_pptx, CompileOptions, DeckAuditReport, OoxmlError,
};
use thiserror::Error;

use crate::browser::{BrowserError, HeadlessBrowserProcess};
use crate::cdp::{CdpConnection, CdpError};
use crate::discovery::{
    hide_web_chrome, mark_active_slide_index, step_to_next_slide,
    wait_for_live_counters_to_settle, DiscoveredSlidePreview, PaginationMode,
};
use crate::ir_builder::{
    capture_element_raster_png, extract_slide_ir_via_cdp, ExtractSlideOptions, ACTIVE_SLIDE_JS,
    ANIMATIONS_JS, INIT_HOOKS_JS,
};
use crate::sandbox::{BundleSession, SandboxHttpServer};

#[derive(Debug, Error)]
pub enum CompileSessionError {
    #[error(transparent)]
    Browser(#[from] BrowserError),
    #[error(transparent)]
    Cdp(#[from] CdpError),
    #[error(transparent)]
    Ooxml(#[from] OoxmlError),
    #[error("没有勾选需要导出的幻灯片页面")]
    NoSlidesSelected,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum ElementOverrideMode {
    #[serde(rename = "auto")]
    Auto,
    #[serde(rename = "force-raster")]
    ForceRaster,
    #[serde(rename = "exclude")]
    Exclude,
}

#[derive(Debug, Clone)]
pub struct CompileSessionOptions {
    pub strip_player_chrome: bool,
    pub enable_groups: bool,
    pub enable_animations: bool,
    pub enable_morph: bool,
    pub capture_reference_screenshot: bool,
    pub element_overrides: HashMap<String, ElementOverrideMode>,
}

impl Default for CompileSessionOptions {
    fn default() -> Self {
        Self {
            strip_player_chrome: true,
            enable_groups: true,
            enable_animations: true,
            enable_morph: true,
            capture_reference_screenshot: true,
            element_overrides: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompileProgressEvent {
    pub percent: u8,
    pub detail: String,
    pub slide_index: Option<usize>,
    pub total_slides: Option<usize>,
}

pub struct CompileSessionArtifact {
    pub deck_ir: DeckIR,
    pub pptx_bytes: Vec<u8>,
    pub audit: DeckAuditReport,
    pub elapsed_ms: u64,
}

/// End-to-end Rust compilation pipeline:
/// Loads the session in system Chrome/Edge via CDP, extracts every selected slide into `SlideIR`,
/// applies any user `element_overrides`, compiles native `.pptx` via `slidecraft-ooxml`, and audits it!
pub async fn compile_bundle_session_to_pptx<F>(
    session: &BundleSession,
    selected_slides: &[DiscoveredSlidePreview],
    server: &SandboxHttpServer,
    opts: &CompileSessionOptions,
    browser_override: Option<&Path>,
    mut on_progress: F,
) -> Result<CompileSessionArtifact, CompileSessionError>
where
    F: FnMut(CompileProgressEvent),
{
    if selected_slides.is_empty() {
        return Err(CompileSessionError::NoSlidesSelected);
    }

    let started = Instant::now();
    let total = selected_slides.len();
    on_progress(CompileProgressEvent {
        percent: 5,
        detail: "正在启动本机浏览器无头解析引擎...".into(),
        slide_index: None,
        total_slides: Some(total),
    });

    let base_url = server.base_url_for(&session.meta.session_id);
    let browser = HeadlessBrowserProcess::launch(browser_override).await?;
    let conn = CdpConnection::connect(&browser.ws_url).await?;
    let page = conn.new_page(1920, 1080, 1.0).await?;
    page.add_init_script(INIT_HOOKS_JS).await?;

    let mut extracted_slides: Vec<SlideIR> = Vec::with_capacity(total);
    let mut loaded_entry: Option<String> = None;
    let mut current_step_pos: usize = 0;

    let compile_res: Result<(), CompileSessionError> = async {
        for (out_idx, spec) in selected_slides.iter().enumerate() {
            let pct = 10 + ((out_idx as f64 / total as f64) * 74.0).round() as u8;
            on_progress(CompileProgressEvent {
                percent: pct.min(84),
                detail: format!("正在解析第 {} / {} 页：{}", out_idx + 1, total, spec.title),
                slide_index: Some(out_idx),
                total_slides: Some(total),
            });

            match spec.mode {
                PaginationMode::MultiHtml | PaginationMode::SinglePage => {
                    page.navigate(&format!("{base_url}{}", spec.entry_html))
                        .await?;
                    let _ = page.eval_value(ANIMATIONS_JS).await;
                    if opts.strip_player_chrome {
                        let _ = hide_web_chrome(&page, true).await;
                    }
                    wait_for_live_counters_to_settle(&page).await;
                    let _ = mark_active_slide_index(&page, out_idx).await?;
                    loaded_entry = Some(spec.entry_html.clone());
                    current_step_pos = 0;
                }
                PaginationMode::SectionStack => {
                    if loaded_entry.as_deref() != Some(spec.entry_html.as_str()) {
                        page.navigate(&format!("{base_url}{}", spec.entry_html))
                            .await?;
                        let _ = page.eval_value(ANIMATIONS_JS).await;
                        if opts.strip_player_chrome {
                            let _ = hide_web_chrome(&page, true).await;
                        }
                        loaded_entry = Some(spec.entry_html.clone());
                    }
                    let loc = spec.locator_index;
                    let mark_js = format!(
                        r#"(() => {{
                            {ACTIVE_SLIDE_JS}
                            const all = findAllSlideCandidates();
                            document.querySelectorAll('[data-h2p-slide-idx]').forEach(n => n.removeAttribute('data-h2p-slide-idx'));
                            const el = all[{loc}] || document.body;
                            el.setAttribute('data-h2p-slide-idx', '{out_idx}');
                            el.scrollIntoView({{ behavior: 'instant', block: 'start' }});
                        }})()"#
                    );
                    let _ = page.eval_value(&mark_js).await;
                    wait_for_live_counters_to_settle(&page).await;
                }
                PaginationMode::JsStateStepper => {
                    let need_reload = loaded_entry.as_deref() != Some(spec.entry_html.as_str())
                        || spec.locator_index < current_step_pos;
                    if need_reload {
                        page.navigate(&format!("{base_url}{}", spec.entry_html))
                            .await?;
                        let _ = page.eval_value(ANIMATIONS_JS).await;
                        if opts.strip_player_chrome {
                            let _ = hide_web_chrome(&page, true).await;
                        }
                        loaded_entry = Some(spec.entry_html.clone());
                        current_step_pos = 0;
                    }
                    while current_step_pos < spec.locator_index {
                        let moved = step_to_next_slide(&page).await?;
                        if !moved {
                            break;
                        }
                        current_step_pos += 1;
                    }
                    if opts.strip_player_chrome {
                        let _ = hide_web_chrome(&page, true).await;
                    }
                    wait_for_live_counters_to_settle(&page).await;
                    let _ = mark_active_slide_index(&page, out_idx).await?;
                }
            }

            let mut slide_ir = extract_slide_ir_via_cdp(
                &page,
                out_idx,
                &spec.title,
                spec.width_px,
                spec.height_px,
                &ExtractSlideOptions {
                    capture_reference_screenshot: opts.capture_reference_screenshot,
                    preserve_web_fonts: false,
                    slide_transition: SlideTransitionType::None,
                },
            )
            .await?;

            // Apply per-element user overrides (`exclude` / `force-raster`)
            if !opts.element_overrides.is_empty() {
                let mut updated = Vec::with_capacity(slide_ir.elements.len());
                for el in slide_ir.elements {
                    let key = format!("{out_idx}:{}", el.base().id);
                    match opts.element_overrides.get(&key).copied() {
                        Some(ElementOverrideMode::Exclude) => continue,
                        Some(ElementOverrideMode::ForceRaster) => {
                            if let Ok(png) = capture_element_raster_png(&page, &el.base().id).await
                            {
                                let b = el.base().clone();
                                updated.push(SlideElementIR::HybridShell {
                                    base: ElementBase {
                                        id: b.id,
                                        rect: b.rect,
                                        z_index: b.z_index,
                                        group_id: b.group_id,
                                        morph_id: b.morph_id,
                                        animation: b.animation,
                                        source_tag: b.source_tag,
                                        debug_label: Some("user-force-raster".into()),
                                    },
                                    png_data_url: png,
                                    reasons: vec!["user force-raster override".into()],
                                });
                            } else {
                                updated.push(el);
                            }
                        }
                        _ => updated.push(el),
                    }
                }
                slide_ir.elements = updated;
            }

            extracted_slides.push(slide_ir);
        }
        Ok(())
    }
    .await;

    page.close().await;
    browser.close().await;
    compile_res?;

    // Auto-detect Morph transitions when consecutive slides share `morphId` anchors
    for i in 1..extracted_slides.len() {
        let prev_morphs: std::collections::HashSet<&str> = extracted_slides[i - 1]
            .elements
            .iter()
            .filter_map(|e| e.base().morph_id.as_deref())
            .chain(
                extracted_slides[i - 1]
                    .groups
                    .iter()
                    .filter_map(|g| g.morph_id.as_deref()),
            )
            .collect();
        let has_shared = extracted_slides[i]
            .elements
            .iter()
            .filter_map(|e| e.base().morph_id.as_deref())
            .chain(
                extracted_slides[i]
                    .groups
                    .iter()
                    .filter_map(|g| g.morph_id.as_deref()),
            )
            .any(|m| prev_morphs.contains(m));

        if has_shared {
            extracted_slides[i].transition = SlideTransitionType::Morph;
        }
    }

    on_progress(CompileProgressEvent {
        percent: 90,
        detail: "正在以纯 Rust 编译原生 OOXML PowerPoint 文件...".into(),
        slide_index: None,
        total_slides: Some(total),
    });

    let deck_ir = DeckIR {
        source_path: session.meta.bundle_name.clone(),
        width_px: selected_slides[0].width_px,
        height_px: selected_slides[0].height_px,
        slides: extracted_slides,
    };

    let pptx_bytes = compile_deck_to_pptx(
        &deck_ir,
        &CompileOptions {
            enable_animations: opts.enable_animations,
            enable_morph: opts.enable_morph,
            enable_groups: opts.enable_groups,
        },
    )?;

    on_progress(CompileProgressEvent {
        percent: 96,
        detail: "正在执行 OOXML 结构与可编辑率自检...".into(),
        slide_index: None,
        total_slides: Some(total),
    });

    let audit = audit_compiled_pptx(&deck_ir, &pptx_bytes)?;

    Ok(CompileSessionArtifact {
        deck_ir,
        pptx_bytes,
        audit,
        elapsed_ms: started.elapsed().as_millis() as u64,
    })
}
