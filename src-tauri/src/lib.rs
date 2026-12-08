use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use slidecraft_ir::{BoundingBox, DeckIR, SlideElementIR};
use slidecraft_ooxml::{audit_compiled_pptx, compile_deck_to_pptx, CompileOptions, DeckAuditReport};
use slidecraft_probe::{
    compile_bundle_session_to_pptx, discover_bundle_slides, discover_system_browser, BrowserInfo,
    BundleDiscoveryResult, BundleSandboxManager, BundleSession, CompileSessionOptions,
    ElementOverrideMode, SandboxHttpServer,
};
use tauri::ipc::Channel;
use tauri::{Manager, State};

// Embedded built-in samples & AI prompt spec (so packaged .app works 100% standalone anywhere!)
const SPEC_PROMPT_MD: &str = include_str!("../../spec/ai-slide-system-prompt.md");
const SAMPLE_BUNDLE_JS_DECK: &[u8] =
    include_bytes!("../../fixtures/bundles/ai-js-paginated-bundle.zip");
const SAMPLE_BUNDLE_MULTI_HTML: &[u8] =
    include_bytes!("../../fixtures/bundles/multi-html-iframe-bundle.zip");
const SAMPLE_FIXTURE_01_HTML: &[u8] = include_bytes!("../../fixtures/01-glassmorphism-bento.html");

struct CompiledSessionCache {
    base_deck_ir: DeckIR,
    selected_slide_ids: Vec<String>,
    strip_player_chrome: bool,
    enable_groups: bool,
    enable_animations: bool,
    enable_morph: bool,
    pptx_bytes: Vec<u8>,
    filename: String,
    audit: DeckAuditReport,
}

struct AppState {
    sandbox: BundleSandboxManager,
    server: Arc<SandboxHttpServer>,
    discoveries: RwLock<HashMap<String, BundleDiscoveryResult>>,
    compiled_cache: RwLock<HashMap<String, CompiledSessionCache>>,
    custom_browser_path: RwLock<Option<PathBuf>>,
}

impl AppState {
    fn browser_override(&self) -> Option<PathBuf> {
        self.custom_browser_path.read().unwrap().clone()
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RuntimeInfoDto {
    is_desktop: bool,
    sandbox_base_url: String,
    browser: Option<BrowserInfo>,
    system_locale: Option<String>,
}

fn detect_system_locale() -> Option<String> {
    for key in ["LC_ALL", "LC_MESSAGES", "LANG", "LANGUAGE"] {
        if let Ok(val) = std::env::var(key) {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return Some(trimmed.to_string());
            }
        }
    }
    None
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SampleAttachmentDto {
    id: String,
    file_name: String,
    description: String,
    meta_label: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SamplesResponseDto {
    samples: Vec<SampleAttachmentDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct SpecResponseDto {
    prompt_markdown: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BundleFileInfoDto {
    relative_path: String,
    size_bytes: usize,
    category: &'static str,
    role_tag: &'static str,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct BundleSessionDto {
    session_id: String,
    bundle_name: String,
    files: Vec<BundleFileInfoDto>,
    html_candidates: Vec<String>,
    primary_entry_html: String,
    ordered_slide_htmls: Vec<String>,
    entry_strategy: &'static str,
    missing_local_refs: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DiscoverySessionResponseDto {
    session: BundleSessionDto,
    discovery: BundleDiscoveryResult,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DiscoveryOnlyResponseDto {
    discovery: BundleDiscoveryResult,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct UploadedEntryDto {
    relative_path: String,
    content_base64: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct CompileJobParamsDto {
    session_id: String,
    selected_slide_ids: Vec<String>,
    strip_player_chrome: bool,
    enable_groups: bool,
    enable_animations: bool,
    enable_morph: bool,
    #[serde(default)]
    element_overrides: HashMap<String, ElementOverrideMode>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InspectorElementDto {
    id: String,
    kind: String,
    rect: BoundingBox,
    #[serde(skip_serializing_if = "Option::is_none")]
    group_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    morph_id: Option<String>,
    summary: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct InspectorSlideDto {
    index: usize,
    title: String,
    width_px: f64,
    height_px: f64,
    live_sandbox_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    reference_screenshot_data_url: Option<String>,
    elements: Vec<InspectorElementDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CompileResultPayloadDto {
    filename: String,
    elapsed_ms: u64,
    pptx_size_bytes: usize,
    audit: DeckAuditReport,
    slides: Vec<InspectorSlideDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct CompileStreamEventDto {
    job_id: String,
    status: &'static str,
    stage: &'static str,
    detail: String,
    percent: u8,
    #[serde(skip_serializing_if = "Option::is_none")]
    result: Option<CompileResultPayloadDto>,
    #[serde(skip_serializing_if = "Option::is_none")]
    error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OverrideResponseDto {
    pptx_size_bytes: usize,
    audit: DeckAuditReport,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ExportFileResultDto {
    saved_path: String,
    size_bytes: usize,
}

fn classify_file(rel: &str) -> (&'static str, &'static str) {
    let low = rel.to_ascii_lowercase();
    if low.ends_with(".html") || low.ends_with(".htm") {
        ("html", "HTML 页面")
    } else if low.ends_with(".css") {
        ("css", "样式表")
    } else if low.ends_with(".js") || low.ends_with(".mjs") || low.ends_with(".ts") {
        ("js", "脚本模块")
    } else if low.ends_with(".png")
        || low.ends_with(".jpg")
        || low.ends_with(".jpeg")
        || low.ends_with(".svg")
        || low.ends_with(".webp")
        || low.ends_with(".gif")
    {
        ("image", "图片资源")
    } else if low.ends_with(".woff2")
        || low.ends_with(".woff")
        || low.ends_with(".ttf")
        || low.ends_with(".otf")
    {
        ("font", "字体资源")
    } else {
        ("other", "附属文件")
    }
}

fn to_session_dto(session: &BundleSession) -> BundleSessionDto {
    let mut files: Vec<BundleFileInfoDto> = session
        .files
        .iter()
        .map(|(rel, bytes)| {
            let (category, role_tag) = classify_file(rel);
            BundleFileInfoDto {
                relative_path: rel.clone(),
                size_bytes: bytes.len(),
                category,
                role_tag,
            }
        })
        .collect();
    files.sort_by(|a, b| a.relative_path.cmp(&b.relative_path));

    let entry_strategy = if session.meta.html_candidates.len() <= 1 {
        "single-html"
    } else {
        "multi-html-shell"
    };

    BundleSessionDto {
        session_id: session.meta.session_id.clone(),
        bundle_name: session.meta.bundle_name.clone(),
        files,
        html_candidates: session.meta.html_candidates.clone(),
        primary_entry_html: session.meta.default_entry_html.clone(),
        ordered_slide_htmls: session.meta.html_candidates.clone(),
        entry_strategy,
        missing_local_refs: Vec::new(),
    }
}

fn summarize_element(el: &SlideElementIR) -> String {
    match el {
        SlideElementIR::Text { runs, .. } => {
            let text: String = runs.iter().map(|r| r.text.as_str()).collect();
            let clean = text.split_whitespace().collect::<Vec<_>>().join(" ");
            let truncated: String = clean.chars().take(48).collect();
            if truncated.is_empty() {
                "文本块".into()
            } else {
                truncated
            }
        }
        SlideElementIR::Shape { shape_type, .. } => format!("矢量图形 ({shape_type:?})"),
        SlideElementIR::HybridShell { reasons, .. } => {
            if reasons.is_empty() {
                "混合视觉卡片底壳".into()
            } else {
                format!("卡片底壳 ({})", reasons.join(", "))
            }
        }
        SlideElementIR::Table { rows, .. } => {
            let cols = rows.first().map(|r| r.len()).unwrap_or(0);
            format!("原生数据表格 ({}×{})", rows.len(), cols)
        }
        SlideElementIR::Chart {
            chart_type, title, ..
        } => title
            .clone()
            .unwrap_or_else(|| format!("原生图表 ({chart_type:?})")),
        SlideElementIR::Svg { .. } => "矢量 SVG 图形".into(),
        SlideElementIR::Math { latex, .. } => latex
            .as_deref()
            .map(|l| format!("公式: {}", l.chars().take(36).collect::<String>()))
            .unwrap_or_else(|| "原生 OMML 数学公式".into()),
        SlideElementIR::Image { .. } => "高清位图图片".into(),
    }
}

fn build_inspector_slides(
    deck: &DeckIR,
    session_id: &str,
    entry_html: &str,
    sandbox_origin: &str,
) -> Vec<InspectorSlideDto> {
    deck.slides
        .iter()
        .map(|s| {
            let elements = s
                .elements
                .iter()
                .map(|el| {
                    let b = el.base();
                    InspectorElementDto {
                        id: b.id.clone(),
                        kind: el.kind_name().to_string(),
                        rect: b.rect.clone(),
                        group_id: b.group_id.clone(),
                        morph_id: b.morph_id.clone(),
                        summary: summarize_element(el),
                    }
                })
                .collect();
            InspectorSlideDto {
                index: s.index,
                title: s.title.clone(),
                width_px: s.width_px,
                height_px: s.height_px,
                live_sandbox_url: format!("{sandbox_origin}/sandbox/{session_id}/{entry_html}"),
                reference_screenshot_data_url: s.reference_screenshot_data_url.clone(),
                elements,
            }
        })
        .collect()
}

fn build_output_filename(bundle_name: &str) -> String {
    let stem = Path::new(bundle_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("slidecraft-deck");
    let clean: String = stem
        .chars()
        .map(|c| {
            if matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = clean.trim();
    if trimmed.is_empty() {
        "slidecraft-deck.pptx".to_string()
    } else {
        format!("{trimmed}.pptx")
    }
}

async fn run_discovery_and_register(
    state: &AppState,
    session: Arc<BundleSession>,
    override_entry: Option<&str>,
) -> Result<DiscoverySessionResponseDto, String> {
    let browser_override = state.browser_override();
    let discovery = discover_bundle_slides(
        &session,
        &state.server,
        override_entry,
        browser_override.as_deref(),
    )
    .await
    .map_err(|e| e.to_string())?;

    state
        .discoveries
        .write()
        .unwrap()
        .insert(session.meta.session_id.clone(), discovery.clone());

    Ok(DiscoverySessionResponseDto {
        session: to_session_dto(&session),
        discovery,
    })
}

#[tauri::command]
fn get_runtime_info(state: State<'_, AppState>) -> RuntimeInfoDto {
    let override_path = state.browser_override();
    let browser = discover_system_browser(override_path.as_deref());
    RuntimeInfoDto {
        is_desktop: true,
        sandbox_base_url: format!("http://127.0.0.1:{}", state.server.port),
        browser,
        system_locale: detect_system_locale(),
    }
}

#[tauri::command]
fn set_browser_path(
    state: State<'_, AppState>,
    path: Option<String>,
) -> Result<Option<BrowserInfo>, String> {
    let parsed = path
        .map(|p| p.trim().to_string())
        .filter(|p| !p.is_empty())
        .map(PathBuf::from);
    if let Some(ref p) = parsed {
        if !p.is_file() {
            return Err(format!("所选路径不是有效的可执行文件：{}", p.display()));
        }
    }
    *state.custom_browser_path.write().unwrap() = parsed.clone();
    Ok(discover_system_browser(parsed.as_deref()))
}

#[tauri::command]
fn get_samples() -> SamplesResponseDto {
    SamplesResponseDto {
        samples: vec![
            SampleAttachmentDto {
                id: "bundle-js-deck".into(),
                file_name: "ai-strategy-deck.zip".into(),
                description: "External CSS, ES Module keyboard pagination & lazy ECharts".into(),
                meta_label: "4 files".into(),
            },
            SampleAttachmentDto {
                id: "bundle-multi-html".into(),
                file_name: "multi-html-slides.zip".into(),
                description: "Index navigation shell with 3 standalone slide HTML files".into(),
                meta_label: "5 files".into(),
            },
            SampleAttachmentDto {
                id: "fixture-01".into(),
                file_name: "glassmorphism-bento.html".into(),
                description: "Glassmorphism cards, gradient headings & vector SVGs".into(),
                meta_label: "Single file".into(),
            },
        ],
    }
}

#[tauri::command]
fn get_spec_markdown() -> SpecResponseDto {
    SpecResponseDto {
        prompt_markdown: SPEC_PROMPT_MD.to_string(),
    }
}

#[tauri::command]
async fn import_sample(
    state: State<'_, AppState>,
    sample_id: String,
) -> Result<DiscoverySessionResponseDto, String> {
    let session = match sample_id.as_str() {
        "bundle-js-deck" => state
            .sandbox
            .create_from_zip_bytes(SAMPLE_BUNDLE_JS_DECK, "ai-strategy-deck.zip")
            .map_err(|e| e.to_string())?,
        "bundle-multi-html" => state
            .sandbox
            .create_from_zip_bytes(SAMPLE_BUNDLE_MULTI_HTML, "multi-html-slides.zip")
            .map_err(|e| e.to_string())?,
        "fixture-01" => state
            .sandbox
            .create_from_entries(
                vec![(
                    "glassmorphism-bento.html".to_string(),
                    SAMPLE_FIXTURE_01_HTML.to_vec(),
                )],
                "glassmorphism-bento.html",
            )
            .map_err(|e| e.to_string())?,
        other => return Err(format!("未知的示例工程 ID: {other}")),
    };
    run_discovery_and_register(&state, session, None).await
}

#[tauri::command]
async fn import_local_path(
    state: State<'_, AppState>,
    path: String,
) -> Result<DiscoverySessionResponseDto, String> {
    let p = PathBuf::from(&path);
    if !p.exists() {
        return Err(format!("本地路径不存在：{path}"));
    }
    let session = state
        .sandbox
        .create_from_path(&p)
        .map_err(|e| e.to_string())?;
    run_discovery_and_register(&state, session, None).await
}

#[tauri::command]
async fn import_zip(
    state: State<'_, AppState>,
    bundle_name: String,
    zip_base64: String,
) -> Result<DiscoverySessionResponseDto, String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(zip_base64.trim())
        .map_err(|e| format!("ZIP Base64 解码失败: {e}"))?;
    let name = if bundle_name.trim().is_empty() {
        "uploaded-deck.zip"
    } else {
        bundle_name.trim()
    };
    let session = state
        .sandbox
        .create_from_zip_bytes(&bytes, name)
        .map_err(|e| e.to_string())?;
    run_discovery_and_register(&state, session, None).await
}

#[tauri::command]
async fn import_entries(
    state: State<'_, AppState>,
    bundle_name: String,
    entries: Vec<UploadedEntryDto>,
) -> Result<DiscoverySessionResponseDto, String> {
    if entries.is_empty() {
        return Err("上传的文件列表不能为空".into());
    }
    let mut raw: Vec<(String, Vec<u8>)> = Vec::with_capacity(entries.len());
    for entry in entries {
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(entry.content_base64.trim())
            .map_err(|e| format!("文件 {} 解码失败: {e}", entry.relative_path))?;
        raw.push((entry.relative_path, bytes));
    }
    let name = if bundle_name.trim().is_empty() {
        "uploaded-project"
    } else {
        bundle_name.trim()
    };
    let session = state
        .sandbox
        .create_from_entries(raw, name)
        .map_err(|e| e.to_string())?;
    run_discovery_and_register(&state, session, None).await
}

#[tauri::command]
async fn switch_entry_html(
    state: State<'_, AppState>,
    session_id: String,
    override_entry_html: Option<String>,
) -> Result<DiscoveryOnlyResponseDto, String> {
    let session = state
        .sandbox
        .get(&session_id)
        .ok_or_else(|| format!("会话不存在: {session_id}"))?;
    let res = run_discovery_and_register(&state, session, override_entry_html.as_deref()).await?;
    Ok(DiscoveryOnlyResponseDto {
        discovery: res.discovery,
    })
}

#[tauri::command]
async fn compile_stream(
    state: State<'_, AppState>,
    params: CompileJobParamsDto,
    on_event: Channel<CompileStreamEventDto>,
) -> Result<CompileResultPayloadDto, String> {
    let job_id = uuid::Uuid::new_v4().simple().to_string()[..12].to_string();
    let session = state
        .sandbox
        .get(&params.session_id)
        .ok_or_else(|| format!("会话不存在: {}", params.session_id))?;
    let discovery = state
        .discoveries
        .read()
        .unwrap()
        .get(&params.session_id)
        .cloned()
        .ok_or_else(|| "尚未完成幻灯片分页识别".to_string())?;

    let selected_slides: Vec<_> = if params.selected_slide_ids.is_empty() {
        discovery.slides.clone()
    } else {
        params
            .selected_slide_ids
            .iter()
            .filter_map(|id| discovery.slides.iter().find(|s| &s.slide_id == id).cloned())
            .collect()
    };

    if selected_slides.is_empty() {
        let msg = "没有勾选需要导出的幻灯片页面".to_string();
        let _ = on_event.send(CompileStreamEventDto {
            job_id: job_id.clone(),
            status: "failed",
            stage: "error",
            detail: msg.clone(),
            percent: 0,
            result: None,
            error: Some(msg.clone()),
        });
        return Err(msg);
    }

    let compile_opts = CompileSessionOptions {
        strip_player_chrome: params.strip_player_chrome,
        enable_groups: params.enable_groups,
        enable_animations: params.enable_animations,
        enable_morph: params.enable_morph,
        capture_reference_screenshot: true,
        element_overrides: params.element_overrides.clone(),
    };
    let browser_override = state.browser_override();

    let job_id_clone = job_id.clone();
    let res = compile_bundle_session_to_pptx(
        &session,
        &selected_slides,
        &state.server,
        &compile_opts,
        browser_override.as_deref(),
        |ev| {
            let _ = on_event.send(CompileStreamEventDto {
                job_id: job_id_clone.clone(),
                status: "running",
                stage: "compile",
                detail: ev.detail,
                percent: ev.percent,
                result: None,
                error: None,
            });
        },
    )
    .await;

    match res {
        Ok(artifact) => {
            let filename = build_output_filename(&session.meta.bundle_name);
            let sandbox_origin = format!("http://127.0.0.1:{}", state.server.port);
            let inspector_slides = build_inspector_slides(
                &artifact.deck_ir,
                &session.meta.session_id,
                &discovery.active_entry_html,
                &sandbox_origin,
            );
            let payload = CompileResultPayloadDto {
                filename: filename.clone(),
                elapsed_ms: artifact.elapsed_ms,
                pptx_size_bytes: artifact.pptx_bytes.len(),
                audit: artifact.audit.clone(),
                slides: inspector_slides,
            };

            state.compiled_cache.write().unwrap().insert(
                params.session_id.clone(),
                CompiledSessionCache {
                    base_deck_ir: artifact.deck_ir,
                    selected_slide_ids: params.selected_slide_ids,
                    strip_player_chrome: params.strip_player_chrome,
                    enable_groups: params.enable_groups,
                    enable_animations: params.enable_animations,
                    enable_morph: params.enable_morph,
                    pptx_bytes: artifact.pptx_bytes,
                    filename,
                    audit: artifact.audit,
                },
            );

            let _ = on_event.send(CompileStreamEventDto {
                job_id,
                status: "completed",
                stage: "done",
                detail: "已生成 PowerPoint 文件".into(),
                percent: 100,
                result: Some(payload.clone()),
                error: None,
            });

            Ok(payload)
        }
        Err(err) => {
            let msg = err.to_string();
            let _ = on_event.send(CompileStreamEventDto {
                job_id,
                status: "failed",
                stage: "error",
                detail: msg.clone(),
                percent: 0,
                result: None,
                error: Some(msg.clone()),
            });
            Err(msg)
        }
    }
}

#[tauri::command]
async fn update_element_overrides(
    state: State<'_, AppState>,
    session_id: String,
    element_overrides: HashMap<String, ElementOverrideMode>,
) -> Result<OverrideResponseDto, String> {
    let has_force_raster = element_overrides
        .values()
        .any(|m| matches!(m, ElementOverrideMode::ForceRaster));

    let cached_snapshot = {
        let map = state.compiled_cache.read().unwrap();
        let c = map
            .get(&session_id)
            .ok_or_else(|| "请先完成页面分析或导出编译".to_string())?;
        (
            c.base_deck_ir.clone(),
            c.selected_slide_ids.clone(),
            c.strip_player_chrome,
            c.enable_groups,
            c.enable_animations,
            c.enable_morph,
            c.filename.clone(),
        )
    };

    if !has_force_raster {
        // Ultra-fast in-memory Rust recompile (<15ms, zero Chrome needed!)
        let (mut deck, _, _, enable_groups, enable_animations, enable_morph, _) = cached_snapshot;
        for slide in &mut deck.slides {
            let idx = slide.index;
            slide.elements.retain(|el| {
                let key = format!("{idx}:{}", el.base().id);
                !matches!(element_overrides.get(&key), Some(ElementOverrideMode::Exclude))
            });
        }
        let ooxml_opts = CompileOptions {
            enable_animations,
            enable_morph,
            enable_groups,
        };
        let pptx_bytes =
            compile_deck_to_pptx(&deck, &ooxml_opts).map_err(|e| e.to_string())?;
        let audit = audit_compiled_pptx(&deck, &pptx_bytes).map_err(|e| e.to_string())?;
        let size = pptx_bytes.len();
        if let Some(entry) = state.compiled_cache.write().unwrap().get_mut(&session_id) {
            entry.pptx_bytes = pptx_bytes;
            entry.audit = audit.clone();
        }
        return Ok(OverrideResponseDto {
            pptx_size_bytes: size,
            audit,
        });
    }

    // Force-raster requires fresh 2x PNG capture from Chrome CDP
    let (_, selected_slide_ids, strip_player_chrome, enable_groups, enable_animations, enable_morph, filename) =
        cached_snapshot;
    let session = state
        .sandbox
        .get(&session_id)
        .ok_or_else(|| format!("会话不存在: {session_id}"))?;
    let discovery = state
        .discoveries
        .read()
        .unwrap()
        .get(&session_id)
        .cloned()
        .ok_or_else(|| "尚未完成幻灯片分页识别".to_string())?;
    let selected_slides: Vec<_> = if selected_slide_ids.is_empty() {
        discovery.slides.clone()
    } else {
        selected_slide_ids
            .iter()
            .filter_map(|id| discovery.slides.iter().find(|s| &s.slide_id == id).cloned())
            .collect()
    };

    let compile_opts = CompileSessionOptions {
        strip_player_chrome,
        enable_groups,
        enable_animations,
        enable_morph,
        capture_reference_screenshot: true,
        element_overrides,
    };
    let browser_override = state.browser_override();
    let artifact = compile_bundle_session_to_pptx(
        &session,
        &selected_slides,
        &state.server,
        &compile_opts,
        browser_override.as_deref(),
        |_| {},
    )
    .await
    .map_err(|e| e.to_string())?;

    let size = artifact.pptx_bytes.len();
    let audit = artifact.audit.clone();
    state.compiled_cache.write().unwrap().insert(
        session_id,
        CompiledSessionCache {
            base_deck_ir: artifact.deck_ir,
            selected_slide_ids,
            strip_player_chrome,
            enable_groups,
            enable_animations,
            enable_morph,
            pptx_bytes: artifact.pptx_bytes,
            filename,
            audit: artifact.audit,
        },
    );

    Ok(OverrideResponseDto {
        pptx_size_bytes: size,
        audit,
    })
}

#[tauri::command]
fn export_pptx_to_file(
    state: State<'_, AppState>,
    session_id: String,
    dest_path: String,
) -> Result<ExportFileResultDto, String> {
    let bytes = {
        let map = state.compiled_cache.read().unwrap();
        let entry = map
            .get(&session_id)
            .ok_or_else(|| "当前会话尚未生成 PPTX，请先点击导出按钮".to_string())?;
        entry.pptx_bytes.clone()
    };
    let final_path = if dest_path.to_ascii_lowercase().ends_with(".pptx") {
        dest_path
    } else {
        format!("{dest_path}.pptx")
    };
    std::fs::write(&final_path, &bytes).map_err(|e| format!("保存 PPTX 文件失败: {e}"))?;
    Ok(ExportFileResultDto {
        saved_path: final_path,
        size_bytes: bytes.len(),
    })
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let sandbox = BundleSandboxManager::new();
    let server = tauri::async_runtime::block_on(SandboxHttpServer::start(sandbox.clone()))
        .expect("Failed to start SlideCraft local sandbox HTTP server");

    let app_state = AppState {
        sandbox,
        server: Arc::new(server),
        discoveries: RwLock::new(HashMap::new()),
        compiled_cache: RwLock::new(HashMap::new()),
        custom_browser_path: RwLock::new(None),
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(app_state)
        .invoke_handler(tauri::generate_handler![
            get_runtime_info,
            set_browser_path,
            get_samples,
            get_spec_markdown,
            import_sample,
            import_local_path,
            import_zip,
            import_entries,
            switch_entry_html,
            compile_stream,
            update_element_overrides,
            export_pptx_to_file,
        ])
        .setup(|app| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_focus();
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running SlideCraft desktop application");
}
