use std::collections::HashSet;
use std::path::Path;
use serde::{Deserialize, Serialize};
use thiserror::Error;

use crate::browser::{BrowserError, HeadlessBrowserProcess};
use crate::cdp::{CdpConnection, CdpError, CdpPage};
use crate::ir_builder::{
    get_element_clip, ACTIVE_SLIDE_JS, ANIMATIONS_JS, CHROME_HIDE_JS, INIT_HOOKS_JS,
};
use crate::sandbox::{BundleSession, SandboxHttpServer};

#[derive(Debug, Error)]
pub enum DiscoveryError {
    #[error(transparent)]
    Browser(#[from] BrowserError),
    #[error(transparent)]
    Cdp(#[from] CdpError),
    #[error("HTTP 沙箱启动失败: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum PaginationMode {
    #[serde(rename = "multi-html")]
    MultiHtml,
    #[serde(rename = "section-stack")]
    SectionStack,
    #[serde(rename = "js-state-stepper")]
    JsStateStepper,
    #[serde(rename = "single-page")]
    SinglePage,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredSlidePreview {
    pub slide_id: String,
    pub page_number: usize,
    pub title: String,
    pub width_px: f64,
    pub height_px: f64,
    pub mode: PaginationMode,
    pub entry_html: String,
    pub locator_index: usize,
    pub thumbnail_data_url: String,
    pub stripped_chrome_controls: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BundleDiscoveryResult {
    pub session_id: String,
    pub bundle_name: String,
    pub active_entry_html: String,
    pub pagination_mode: PaginationMode,
    pub stripped_chrome_count: usize,
    pub stripped_chrome_selectors: Vec<String>,
    pub slides: Vec<DiscoveredSlidePreview>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SlideStepSnapshot {
    active_idx: usize,
    slides_state_sig: String,
    hash: String,
    visible_sig: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ActiveSlideMetrics {
    total_candidates: usize,
    visible_candidates: usize,
    has_iframe_shell: bool,
}

pub async fn wait_for_live_counters_to_settle(page: &CdpPage) {
    let expr = format!(
        r#"(async () => {{
            {ACTIVE_SLIDE_JS}
            const active = findActiveSlideElement();
            const root = active.el;
            const counters = Array.from(root.querySelectorAll('[data-count], [data-target], [data-to], [data-num]'));
            if (counters.length === 0) return;
            const snap = () => counters.map(el => (el.textContent || '').trim()).join('|');
            let prev = snap();
            let stableTicks = 0;
            const deadline = Date.now() + 2600;
            while (Date.now() < deadline) {{
                await new Promise(r => setTimeout(r, 120));
                const curr = snap();
                if (curr === prev) {{
                    stableTicks++;
                    if (stableTicks >= 3) break;
                }} else {{
                    prev = curr;
                    stableTicks = 0;
                }}
            }}
        }})()"#
    );
    let _ = page.eval_value(&expr).await;
}

pub async fn hide_web_chrome(page: &CdpPage, hide_now: bool) -> Vec<String> {
    let expr = format!(
        "({fn_src})({hide})",
        fn_src = CHROME_HIDE_JS,
        hide = if hide_now { "true" } else { "false" }
    );
    page.eval_json::<Vec<String>>(&expr)
        .await
        .unwrap_or_default()
}

pub async fn mark_active_slide_index(page: &CdpPage, slide_idx: usize) -> Result<(String, f64, f64), CdpError> {
    let expr = format!(
        r#"(() => {{
            {ACTIVE_SLIDE_JS}
            document.querySelectorAll('[data-h2p-slide-idx]').forEach(n => n.removeAttribute('data-h2p-slide-idx'));
            const active = findActiveSlideElement();
            const el = active.el;
            el.setAttribute('data-h2p-slide-idx', '{slide_idx}');
            const r = el.getBoundingClientRect();
            const h = el.querySelector('h1, h2, h3, .title, [data-slide-title]');
            const title = el.getAttribute('data-slide-title')
                || (h ? (h.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60) : '')
                || ('第 ' + ({slide_idx} + 1) + ' 页');
            const w = r.width > 200 ? r.width : (el.offsetWidth > 200 ? el.offsetWidth : 1920);
            const ht = r.height > 150 ? r.height : (el.offsetHeight > 150 ? el.offsetHeight : 1080);
            return {{ title, widthPx: Math.round(w), heightPx: Math.round(ht) }};
        }})()"#
    );
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Res {
        title: String,
        width_px: f64,
        height_px: f64,
    }
    let res: Res = page.eval_json(&expr).await?;
    Ok((res.title, res.width_px, res.height_px))
}

async fn capture_step_snapshot(page: &CdpPage) -> Result<SlideStepSnapshot, CdpError> {
    let expr = format!(
        r#"(() => {{
            {ACTIVE_SLIDE_JS}
            const all = findAllSlideCandidates();
            const active = findActiveSlideElement();
            const slidesStateSig = all.map((el, i) => {{
                const cs = window.getComputedStyle(el);
                const op = Math.round(parseFloat(cs.opacity || '1') * 10);
                const cls = typeof el.className === 'string' ? el.className.trim() : '';
                return i + ':' + cls + ':' + cs.display + ':' + op;
            }}).join('|');
            const headingText = Array.from(active.el.querySelectorAll('h1, h2, h3, h4, p, td, li'))
                .slice(0, 12)
                .map(n => (n.textContent || '').trim().slice(0, 48))
                .filter(Boolean)
                .join('||');
            return {{
                activeIdx: active.idx,
                slidesStateSig,
                hash: location.hash || '',
                visibleSig: active.idx + '::' + headingText,
            }};
        }})()"#
    );
    page.eval_json(&expr).await
}

/// Advances a JS-paginated deck by ONE slide, strictly preventing double-stepping across
/// transition-locked decks and Reveal.js / Swiper / custom keyboard handlers!
pub async fn step_to_next_slide(page: &CdpPage) -> Result<bool, CdpError> {
    let before = capture_step_snapshot(page).await?;

    // Strategy 1: Single native CDP ArrowRight keypress
    page.press_key("ArrowRight", "ArrowRight", 39).await?;
    tokio::time::sleep(std::time::Duration::from_millis(80)).await;
    let _ = page.eval_value(ANIMATIONS_JS).await;
    tokio::time::sleep(std::time::Duration::from_millis(60)).await;

    let mut after = capture_step_snapshot(page).await?;
    if after.slides_state_sig != before.slides_state_sig
        || after.hash != before.hash
        || after.visible_sig != before.visible_sig
    {
        // Wait briefly if a JS transition lock (400-550ms) is in progress
        let _ = page.eval_value("window.dispatchEvent(new Event('resize'));").await;
        return Ok(true);
    }

    // Strategy 2: Click Next button fallback
    let clicked: bool = page
        .eval_json(
            r#"(() => {
                const btns = Array.from(document.querySelectorAll('button, a, [role="button"], [onclick]'));
                for (const b of btns) {
                    const t = (b.textContent || '').trim();
                    const cls = (b.id || '') + ' ' + (typeof b.className === 'string' ? b.className : '') + ' ' + (b.getAttribute('aria-label') || '');
                    if (/^(next|下一页|›|»|→|▶)$/i.test(t) || /\b(next|btn-next|slide-next)\b/i.test(cls)) {
                        if (!b.disabled) { b.click(); return true; }
                    }
                }
                return false;
            })()"#,
        )
        .await
        .unwrap_or(false);

    if clicked {
        tokio::time::sleep(std::time::Duration::from_millis(90)).await;
        let _ = page.eval_value(ANIMATIONS_JS).await;
        tokio::time::sleep(std::time::Duration::from_millis(60)).await;
        after = capture_step_snapshot(page).await?;
        if after.slides_state_sig != before.slides_state_sig
            || after.hash != before.hash
            || after.visible_sig != before.visible_sig
        {
            let _ = page.eval_value("window.dispatchEvent(new Event('resize'));").await;
            return Ok(true);
        }
    }

    // Strategy 3: Cooldown retry (for decks with 400-550ms JS transition lock!)
    tokio::time::sleep(std::time::Duration::from_millis(520)).await;
    page.press_key("ArrowRight", "ArrowRight", 39).await?;
    tokio::time::sleep(std::time::Duration::from_millis(90)).await;
    let _ = page.eval_value(ANIMATIONS_JS).await;
    tokio::time::sleep(std::time::Duration::from_millis(60)).await;
    after = capture_step_snapshot(page).await?;
    if after.slides_state_sig != before.slides_state_sig
        || after.hash != before.hash
        || after.visible_sig != before.visible_sig
    {
        let _ = page.eval_value("window.dispatchEvent(new Event('resize'));").await;
        return Ok(true);
    }

    Ok(false)
}

async fn probe_active_slide_metrics(page: &CdpPage) -> Result<ActiveSlideMetrics, CdpError> {
    let expr = format!(
        r#"(() => {{
            {ACTIVE_SLIDE_JS}
            const all = findAllSlideCandidates();
            const active = findActiveSlideElement();
            let visibleCount = 0;
            for (const el of all) {{
                const cs = window.getComputedStyle(el);
                const r = el.getBoundingClientRect();
                if (cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.1 && r.width > 200 && r.height > 150) {{
                    visibleCount++;
                }}
            }}
            const iframes = Array.from(document.querySelectorAll('iframe')).map(f => f.getAttribute('src') || '').filter(Boolean);
            const el = active.el;
            const r = el.getBoundingClientRect();
            const h = el.querySelector('h1, h2, h3, .title');
            const title = el.getAttribute('data-slide-title')
                || (h ? (h.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60) : '')
                || document.title || '第 1 页';
            return {{
                title,
                widthPx: Math.round(r.width > 200 ? r.width : (el.offsetWidth > 200 ? el.offsetWidth : 1920)),
                heightPx: Math.round(r.height > 150 ? r.height : (el.offsetHeight > 150 ? el.offsetHeight : 1080)),
                totalCandidates: all.length,
                visibleCandidates: visibleCount,
                hasIframeShell: iframes.length > 0 && all.length === 0,
                iframeSrcs: iframes,
            }};
        }})()"#
    );
    page.eval_json(&expr).await
}

/// Runs smart multi-slide discovery across single HTML, multi-HTML iframe shells, section stacks,
/// and JS-paginated state-machine decks using the system Chrome/Edge CDP engine.
pub async fn discover_bundle_slides(
    session: &BundleSession,
    server: &SandboxHttpServer,
    override_entry_html: Option<&str>,
    browser_override: Option<&Path>,
) -> Result<BundleDiscoveryResult, DiscoveryError> {
    let active_entry = override_entry_html
        .unwrap_or(&session.meta.default_entry_html)
        .to_string();
    let base_url = server.base_url_for(&session.meta.session_id);

    let browser = HeadlessBrowserProcess::launch(browser_override).await?;
    let conn = CdpConnection::connect(&browser.ws_url).await?;
    let page = conn.new_page(1920, 1080, 1.0).await?;
    page.add_init_script(INIT_HOOKS_JS).await?;

    let result = discover_inner(&page, session, &base_url, &active_entry).await;

    page.close().await;
    browser.close().await;
    result
}

async fn discover_inner(
    page: &CdpPage,
    session: &BundleSession,
    base_url: &str,
    active_entry: &str,
) -> Result<BundleDiscoveryResult, DiscoveryError> {
    let entry_url = format!("{base_url}{active_entry}");
    page.navigate(&entry_url).await?;
    let _ = page.eval_value(ANIMATIONS_JS).await;
    let stripped = hide_web_chrome(page, true).await;
    let metrics = probe_active_slide_metrics(page).await?;

    // Case 1: Multi-HTML deck (e.g. index.html iframe shell wrapping slides/01.html..03.html)
    let sub_htmls: Vec<String> = session
        .meta
        .html_candidates
        .iter()
        .filter(|p| p.as_str() != active_entry)
        .cloned()
        .collect();
    if metrics.has_iframe_shell && !sub_htmls.is_empty() {
        let mut slides = Vec::new();
        for (i, html_path) in sub_htmls.iter().enumerate() {
            page.navigate(&format!("{base_url}{html_path}")).await?;
            let _ = page.eval_value(ANIMATIONS_JS).await;
            let s_chrome = hide_web_chrome(page, true).await;
            let (title, w, h) = mark_active_slide_index(page, 0).await?;
            let clip = get_element_clip(page, r#"[data-h2p-slide-idx="0"]"#, 0.45).await?;
            let thumb = page
                .capture_screenshot_data_url("jpeg", Some(82), clip, false)
                .await?;
            slides.push(DiscoveredSlidePreview {
                slide_id: format!("slide_{}", i + 1),
                page_number: i + 1,
                title,
                width_px: w,
                height_px: h,
                mode: PaginationMode::MultiHtml,
                entry_html: html_path.clone(),
                locator_index: 0,
                thumbnail_data_url: thumb,
                stripped_chrome_controls: s_chrome,
            });
        }
        return Ok(BundleDiscoveryResult {
            session_id: session.meta.session_id.clone(),
            bundle_name: session.meta.bundle_name.clone(),
            active_entry_html: active_entry.to_string(),
            pagination_mode: PaginationMode::MultiHtml,
            stripped_chrome_count: stripped.len(),
            stripped_chrome_selectors: stripped,
            slides,
        });
    }

    // Case 2: Section-stack (multiple slide sections simultaneously visible in vertical scroll)
    if metrics.total_candidates >= 2 && metrics.visible_candidates >= 2 {
        let mut slides = Vec::new();
        for i in 0..metrics.total_candidates {
            let prep_js = format!(
                r#"(() => {{
                    {ACTIVE_SLIDE_JS}
                    const all = findAllSlideCandidates();
                    document.querySelectorAll('[data-h2p-slide-idx]').forEach(n => n.removeAttribute('data-h2p-slide-idx'));
                    const el = all[{i}];
                    if (!el) return null;
                    el.setAttribute('data-h2p-slide-idx', '{i}');
                    el.scrollIntoView({{ behavior: 'instant', block: 'start' }});
                    const r = el.getBoundingClientRect();
                    const h = el.querySelector('h1, h2, h3, .title');
                    const title = el.getAttribute('data-slide-title')
                        || (h ? (h.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 60) : '')
                        || ('第 ' + ({i} + 1) + ' 页');
                    return {{ title, widthPx: Math.round(el.offsetWidth || r.width || 1920), heightPx: Math.round(el.offsetHeight || r.height || 1080) }};
                }})()"#
            );
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct SecMeta {
                title: String,
                width_px: f64,
                height_px: f64,
            }
            let Ok(meta) = page.eval_json::<SecMeta>(&prep_js).await else {
                continue;
            };
            let sel = format!(r#"[data-h2p-slide-idx="{i}"]"#);
            let clip = get_element_clip(page, &sel, 0.45).await?;
            let thumb = page
                .capture_screenshot_data_url("jpeg", Some(82), clip, false)
                .await?;
            slides.push(DiscoveredSlidePreview {
                slide_id: format!("slide_{}", i + 1),
                page_number: i + 1,
                title: meta.title,
                width_px: meta.width_px,
                height_px: meta.height_px,
                mode: PaginationMode::SectionStack,
                entry_html: active_entry.to_string(),
                locator_index: i,
                thumbnail_data_url: thumb,
                stripped_chrome_controls: stripped.clone(),
            });
        }
        return Ok(BundleDiscoveryResult {
            session_id: session.meta.session_id.clone(),
            bundle_name: session.meta.bundle_name.clone(),
            active_entry_html: active_entry.to_string(),
            pagination_mode: PaginationMode::SectionStack,
            stripped_chrome_count: stripped.len(),
            stripped_chrome_selectors: stripped,
            slides,
        });
    }

    // Case 3: JS State-Machine / Keyboard-Paginated Deck (or single-page)
    let mut slides = Vec::new();
    let mut visited_sigs: HashSet<String> = HashSet::new();
    let max_slides = if metrics.total_candidates >= 2 {
        metrics.total_candidates.min(80)
    } else {
        40
    };

    for step in 0..max_slides {
        if step > 0 {
            let moved = step_to_next_slide(page).await?;
            if !moved {
                break;
            }
            let _ = hide_web_chrome(page, true).await;
        }

        let snap = capture_step_snapshot(page).await?;
        let state_key = format!("{}|{}|{}", snap.active_idx, snap.hash, snap.visible_sig);
        if !visited_sigs.insert(state_key) {
            break;
        }

        wait_for_live_counters_to_settle(page).await;
        let (title, w, h) = mark_active_slide_index(page, step).await?;
        let sel = format!(r#"[data-h2p-slide-idx="{step}"]"#);
        let clip = get_element_clip(page, &sel, 0.45).await?;
        let thumb = page
            .capture_screenshot_data_url("jpeg", Some(82), clip, false)
            .await?;

        slides.push(DiscoveredSlidePreview {
            slide_id: format!("slide_{}", step + 1),
            page_number: step + 1,
            title,
            width_px: w,
            height_px: h,
            mode: if metrics.total_candidates >= 2 || step > 0 {
                PaginationMode::JsStateStepper
            } else {
                PaginationMode::SinglePage
            },
            entry_html: active_entry.to_string(),
            locator_index: step,
            thumbnail_data_url: thumb,
            stripped_chrome_controls: stripped.clone(),
        });

        // If single candidate DOM and no interactive nav controls, don't probe extra steps unnecessarily
        if metrics.total_candidates <= 1 && step == 0 {
            // Try one step to see if dynamic React/SPA deck steps on ArrowRight
            let moved = step_to_next_slide(page).await?;
            if !moved {
                break;
            }
            let snap2 = capture_step_snapshot(page).await?;
            let key2 = format!("{}|{}|{}", snap2.active_idx, snap2.hash, snap2.visible_sig);
            if !visited_sigs.insert(key2) {
                break;
            }
            slides[0].mode = PaginationMode::JsStateStepper;
            wait_for_live_counters_to_settle(page).await;
            let (title2, w2, h2) = mark_active_slide_index(page, 1).await?;
            let clip2 = get_element_clip(page, r#"[data-h2p-slide-idx="1"]"#, 0.45).await?;
            let thumb2 = page
                .capture_screenshot_data_url("jpeg", Some(82), clip2, false)
                .await?;
            slides.push(DiscoveredSlidePreview {
                slide_id: "slide_2".into(),
                page_number: 2,
                title: title2,
                width_px: w2,
                height_px: h2,
                mode: PaginationMode::JsStateStepper,
                entry_html: active_entry.to_string(),
                locator_index: 1,
                thumbnail_data_url: thumb2,
                stripped_chrome_controls: stripped.clone(),
            });
            // Continue from step 2 if SPA deck actually stepped
            for extra in 2..max_slides {
                let moved_next = step_to_next_slide(page).await?;
                if !moved_next {
                    break;
                }
                let snap_n = capture_step_snapshot(page).await?;
                let kn = format!("{}|{}|{}", snap_n.active_idx, snap_n.hash, snap_n.visible_sig);
                if !visited_sigs.insert(kn) {
                    break;
                }
                wait_for_live_counters_to_settle(page).await;
                let (tn, wn, hn) = mark_active_slide_index(page, extra).await?;
                let sel_n = format!(r#"[data-h2p-slide-idx="{extra}"]"#);
                let clip_n = get_element_clip(page, &sel_n, 0.45).await?;
                let thumb_n = page
                    .capture_screenshot_data_url("jpeg", Some(82), clip_n, false)
                    .await?;
                slides.push(DiscoveredSlidePreview {
                    slide_id: format!("slide_{}", extra + 1),
                    page_number: extra + 1,
                    title: tn,
                    width_px: wn,
                    height_px: hn,
                    mode: PaginationMode::JsStateStepper,
                    entry_html: active_entry.to_string(),
                    locator_index: extra,
                    thumbnail_data_url: thumb_n,
                    stripped_chrome_controls: stripped.clone(),
                });
            }
            break;
        }
    }

    let final_mode = if slides.len() > 1 {
        PaginationMode::JsStateStepper
    } else {
        PaginationMode::SinglePage
    };
    for s in &mut slides {
        s.mode = final_mode;
    }

    Ok(BundleDiscoveryResult {
        session_id: session.meta.session_id.clone(),
        bundle_name: session.meta.bundle_name.clone(),
        active_entry_html: active_entry.to_string(),
        pagination_mode: final_mode,
        stripped_chrome_count: stripped.len(),
        stripped_chrome_selectors: stripped,
        slides,
    })
}
