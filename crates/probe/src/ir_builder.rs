use std::collections::{HashMap, HashSet};
use serde::Deserialize;
use serde_json::Value;
use slidecraft_ir::{
    calibrate_text_bounding_box, classify_container_visuals, extract_native_fill, parse_css_color,
    parse_css_shadows, parse_simple_linear_gradient, resolve_cross_platform_font,
    AccentSideBorder, AnimationDirection, AnimationEffect, AnimationStepIR, AnimationTrigger,
    BorderLineStyle, BorderSide, BorderStyle, BoundingBox, CellPaddingPx, ChartKind,
    ChartSeriesIR, ChartSeriesType, ContainerRenderDecision, ElementBase, FillStyle, InlineMathIR,
    LogicalGroupIR, ObjectFit, RawVisualStyleSummary, RgbaColor, ShadowStyle, ShapeType,
    SlideBackground, SlideElementIR, SlideIR, SlideTransitionType, SolidFill, TableCellIR,
    TextAlign, TextRunIR, VerticalAlign,
};
use slidecraft_omml::mathml_to_readable_unicode;

use crate::cdp::{CdpClip, CdpError, CdpPage};

pub const INIT_HOOKS_JS: &str = include_str!("../js/init_hooks.js");
pub const ANIMATIONS_JS: &str = include_str!("../js/animations.js");
pub const ACTIVE_SLIDE_JS: &str = include_str!("../js/active_slide.js");
pub const CHROME_HIDE_JS: &str = include_str!("../js/chrome_hide.js");
pub const EXTRACT_DOM_JS: &str = include_str!("../js/extract_dom.js");

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawInlineMath {
    mathml: String,
    latex: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawExtractedRun {
    text: String,
    font_family: String,
    font_size_px: f64,
    font_weight: u32,
    italic: bool,
    underline: bool,
    strike: bool,
    superscript: Option<bool>,
    subscript: Option<bool>,
    color_str: String,
    opacity: Option<f64>,
    letter_spacing_px: Option<f64>,
    bg_clip_text_gradient_str: Option<String>,
    text_shadow_str: Option<String>,
    inline_math: Option<RawInlineMath>,
    is_code: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawAnim {
    effect: String,
    direction: Option<String>,
    duration_ms: u32,
    delay_ms: u32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawGroupMeta {
    group_uid: String,
    rect: BoundingBox,
    morph_id: Option<String>,
    anim: Option<RawAnim>,
    label: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawTableBorder {
    #[serde(default)]
    width: f64,
    #[serde(default)]
    color: String,
    #[serde(default)]
    style: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawTableCell {
    #[serde(default)]
    runs: Vec<RawExtractedRun>,
    #[serde(default)]
    align: String,
    #[serde(default)]
    valign: String,
    #[serde(default)]
    bg_color_str: String,
    border_top: Option<RawTableBorder>,
    border_bottom: Option<RawTableBorder>,
    border_left: Option<RawTableBorder>,
    border_right: Option<RawTableBorder>,
    padding_px: CellPaddingPx,
    #[serde(default)]
    col_span: u32,
    #[serde(default)]
    row_span: u32,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawTableData {
    col_widths_px: Vec<f64>,
    row_heights_px: Vec<f64>,
    rows: Vec<Vec<RawTableCell>>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawChartData {
    lib: String,
    raw_option: Value,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSvgLabel {
    text: String,
    rect: BoundingBox,
    #[serde(default)]
    font_family: Option<String>,
    font_size_px: f64,
    font_weight: u32,
    color_str: String,
    align: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSvgData {
    clean_svg_markup: String,
    #[serde(default)]
    extracted_labels: Vec<RawSvgLabel>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawMathData {
    latex: Option<String>,
    mathml: String,
    font_size_px: f64,
    color_str: String,
    align: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawImageData {
    data_url: String,
    border_radius_px: f64,
    object_fit: String,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawExtractedItem {
    uid: String,
    item_type: String,
    rect: BoundingBox,
    z_index: i32,
    group_uid: Option<String>,
    morph_id: Option<String>,
    anim: Option<RawAnim>,
    source_tag: String,
    effective_opacity: Option<f64>,
    rotation_deg: Option<f64>,
    style_summary: Option<RawVisualStyleSummary>,
    runs: Option<Vec<RawExtractedRun>>,
    align: Option<String>,
    valign: Option<String>,
    line_height_px: Option<f64>,
    measured_line_count: Option<u32>,
    is_code_block: Option<bool>,
    table_data: Option<RawTableData>,
    chart_data: Option<RawChartData>,
    svg_data: Option<RawSvgData>,
    math_data: Option<RawMathData>,
    image_data: Option<RawImageData>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawSceneOutput {
    css_scale: f64,
    slide_style_summary: RawVisualStyleSummary,
    has_decor_backdrop: bool,
    has_stage_backdrop: bool,
    items: Vec<RawExtractedItem>,
    groups: Vec<RawGroupMeta>,
}

#[derive(Debug, Clone)]
pub struct ExtractSlideOptions {
    pub capture_reference_screenshot: bool,
    pub preserve_web_fonts: bool,
    pub slide_transition: SlideTransitionType,
}

impl Default for ExtractSlideOptions {
    fn default() -> Self {
        Self {
            capture_reference_screenshot: true,
            preserve_web_fonts: false,
            slide_transition: SlideTransitionType::None,
        }
    }
}

pub async fn extract_slide_ir_via_cdp(
    page: &CdpPage,
    slide_idx: usize,
    slide_title: &str,
    width_px: f64,
    height_px: f64,
    opts: &ExtractSlideOptions,
) -> Result<SlideIR, CdpError> {
    let slide_selector = format!(r#"[data-h2p-slide-idx="{slide_idx}"]"#);

    // 1. Capture WAAPI/CSS transition animations and fast-forward to steady state
    let _ = page.eval_value(ANIMATIONS_JS).await;
    tokio::time::sleep(std::time::Duration::from_millis(60)).await;

    // 2. Measure exact visual slide bounding box (matches extract_dom.js getBoundingClientRect space!)
    let slide_clip = get_element_clip(page, &slide_selector, 1.0).await?;
    let width_px = slide_clip
        .as_ref()
        .map(|c| c.width.round())
        .filter(|w| *w > 200.0)
        .unwrap_or(width_px);
    let height_px = slide_clip
        .as_ref()
        .map(|c| c.height.round())
        .filter(|h| *h > 150.0)
        .unwrap_or(height_px);

    // Optional crisp JPEG reference screenshot for Studio preview
    let reference_screenshot_data_url = if opts.capture_reference_screenshot {
        if let Some(clip) = slide_clip {
            page.capture_screenshot_data_url("jpeg", Some(88), Some(clip), false)
                .await
                .ok()
        } else {
            None
        }
    } else {
        None
    };

    // 3. Run exact battle-tested browser DOM extraction script
    let call_expr = format!(
        "({fn_src})({sel_json})",
        fn_src = EXTRACT_DOM_JS,
        sel_json = serde_json::to_string(&slide_selector).unwrap()
    );
    let raw_scene: RawSceneOutput = page.eval_json(&call_expr).await?;
    let css_scale = if raw_scene.css_scale > 0.05 {
        raw_scene.css_scale
    } else {
        1.0
    };

    // 4. Determine Slide Background (solid / linear-gradient / raster-backdrop)
    let bg_decision = classify_container_visuals(&raw_scene.slide_style_summary);
    let background = if raw_scene.has_decor_backdrop
        || raw_scene.has_stage_backdrop
        || matches!(bg_decision, ContainerRenderDecision::HybridShell { .. })
    {
        let jpg_url = capture_slide_backdrop_jpeg(page, slide_idx).await?;
        SlideBackground::RasterBackdrop {
            png_data_url: jpg_url,
        }
    } else if let Some(grad) =
        parse_simple_linear_gradient(&raw_scene.slide_style_summary.background_image)
    {
        SlideBackground::LinearGradient { gradient: grad }
    } else {
        let color = parse_css_color(&raw_scene.slide_style_summary.background_color)
            .filter(|c| c.alpha > 0.01)
            .unwrap_or_else(|| RgbaColor::opaque("FFFFFF"));
        SlideBackground::Solid { color }
    };

    // 5. Convert extracted raw items into SlideElementIR + perform selective shell & SVG rasterization
    let mut elements: Vec<SlideElementIR> = Vec::new();
    let mut group_member_ids: HashMap<String, Vec<String>> = HashMap::new();
    let mut animations: Vec<AnimationStepIR> = Vec::new();
    let mut synth_label_counter: usize = 0;

    for item in raw_scene.items {
        let mut record_anim = |target_id: &str, anim: &Option<RawAnim>| {
            if let Some(a) = anim {
                animations.push(convert_anim(target_id, a));
            }
        };

        match item.item_type.as_str() {
            "container-box" => {
                let Some(style) = &item.style_summary else {
                    continue;
                };
                let decision = classify_container_visuals(style);
                match decision {
                    ContainerRenderDecision::SkipEmpty => continue,
                    ContainerRenderDecision::HybridShell { reasons } => {
                        let png_data_url =
                            capture_isolated_shell_png(page, slide_idx, &item.uid).await?;
                        if let Some(gid) = &item.group_uid {
                            group_member_ids
                                .entry(gid.clone())
                                .or_default()
                                .push(item.uid.clone());
                        }
                        record_anim(&item.uid, &item.anim);
                        elements.push(SlideElementIR::HybridShell {
                            base: ElementBase {
                                id: item.uid,
                                rect: item.rect,
                                z_index: item.z_index,
                                group_id: item.group_uid,
                                morph_id: item.morph_id,
                                animation: None,
                                source_tag: Some(item.source_tag),
                                debug_label: None,
                            },
                            png_data_url,
                            reasons,
                        });
                    }
                    ContainerRenderDecision::NativeShape => {
                        let shape_el = build_native_shape_ir(&item, style, css_scale);
                        if let Some(gid) = &item.group_uid {
                            group_member_ids
                                .entry(gid.clone())
                                .or_default()
                                .push(item.uid.clone());
                        }
                        record_anim(&item.uid, &item.anim);
                        elements.push(shape_el);
                    }
                }
            }
            "text-block" => {
                let Some(raw_runs) = &item.runs else { continue };
                if raw_runs.is_empty() {
                    continue;
                }
                let align = parse_text_align(item.align.as_deref().unwrap_or("left"));
                let valign = parse_valign(item.valign.as_deref().unwrap_or("middle"));
                let line_count = item.measured_line_count.unwrap_or(1).max(1);
                let is_code = item.is_code_block.unwrap_or(false);
                let calibrated = calibrate_text_bounding_box(
                    &item.rect,
                    align,
                    line_count,
                    width_px,
                    is_code,
                );
                let runs: Vec<TextRunIR> = raw_runs
                    .iter()
                    .map(|r| convert_raw_run(r, opts.preserve_web_fonts, css_scale))
                    .collect();

                if let Some(gid) = &item.group_uid {
                    group_member_ids
                        .entry(gid.clone())
                        .or_default()
                        .push(item.uid.clone());
                }
                record_anim(&item.uid, &item.anim);
                elements.push(SlideElementIR::Text {
                    base: ElementBase {
                        id: item.uid,
                        rect: calibrated,
                        z_index: item.z_index,
                        group_id: item.group_uid,
                        morph_id: item.morph_id,
                        animation: None,
                        source_tag: Some(item.source_tag),
                        debug_label: None,
                    },
                    raw_rect: item.rect,
                    runs,
                    align,
                    valign,
                    line_height_px: item.line_height_px.unwrap_or(20.0),
                    measured_line_count: line_count,
                    is_code_block: item.is_code_block,
                    preserve_indent: None,
                });
            }
            "table" => {
                let Some(td) = item.table_data else { continue };
                let rows: Vec<Vec<TableCellIR>> = td
                    .rows
                    .into_iter()
                    .map(|row| {
                        row.into_iter()
                            .map(|cell| {
                                let fill = parse_css_color(&cell.bg_color_str)
                                    .filter(|c| c.alpha > 0.01)
                                    .map(|color| SolidFill { color });
                                let runs = cell
                                    .runs
                                    .iter()
                                    .map(|r| convert_raw_run(r, opts.preserve_web_fonts, css_scale))
                                    .collect();
                                TableCellIR {
                                    runs,
                                    align: parse_text_align(&cell.align),
                                    valign: parse_valign(&cell.valign),
                                    fill,
                                    border_top: convert_raw_border(&cell.border_top),
                                    border_bottom: convert_raw_border(&cell.border_bottom),
                                    border_left: convert_raw_border(&cell.border_left),
                                    border_right: convert_raw_border(&cell.border_right),
                                    padding_px: cell.padding_px,
                                    col_span: if cell.col_span > 1 {
                                        Some(cell.col_span)
                                    } else {
                                        None
                                    },
                                    row_span: if cell.row_span > 1 {
                                        Some(cell.row_span)
                                    } else {
                                        None
                                    },
                                }
                            })
                            .collect()
                    })
                    .collect();

                record_anim(&item.uid, &item.anim);
                elements.push(SlideElementIR::Table {
                    base: ElementBase {
                        id: item.uid,
                        rect: item.rect,
                        z_index: item.z_index,
                        group_id: None,
                        morph_id: item.morph_id,
                        animation: None,
                        source_tag: Some("table".into()),
                        debug_label: None,
                    },
                    col_widths_px: td.col_widths_px,
                    row_heights_px: td.row_heights_px,
                    rows,
                });
            }
            "chart" => {
                if let Some(cd) = &item.chart_data {
                    if let Some(chart_el) = convert_chart_to_ir(&item, cd) {
                        record_anim(&item.uid, &item.anim);
                        elements.push(chart_el);
                        continue;
                    }
                }
                // Fallback rasterization if custom chart option cannot be mapped natively
                if let Ok(png) = capture_element_raster_png(page, &item.uid).await {
                    record_anim(&item.uid, &item.anim);
                    elements.push(SlideElementIR::Image {
                        base: ElementBase {
                            id: item.uid,
                            rect: item.rect,
                            z_index: item.z_index,
                            group_id: item.group_uid,
                            morph_id: item.morph_id,
                            animation: None,
                            source_tag: Some("chart-fallback".into()),
                            debug_label: None,
                        },
                        data_url: png,
                        border_radius_px: Some(0.0),
                        object_fit: Some(ObjectFit::Contain),
                        opacity: item.effective_opacity,
                        rotation_deg: item.rotation_deg,
                    });
                }
            }
            "svg" => {
                let Some(sd) = item.svg_data else { continue };
                let png_fallback =
                    rasterize_clean_svg_to_png(page, &sd.clean_svg_markup, item.rect.width, item.rect.height)
                        .await
                        .unwrap_or_else(|_| {
                            "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==".to_string()
                        });
                if let Some(gid) = &item.group_uid {
                    group_member_ids
                        .entry(gid.clone())
                        .or_default()
                        .push(item.uid.clone());
                }
                record_anim(&item.uid, &item.anim);
                let base_z = item.z_index;
                let gid_clone = item.group_uid.clone();
                elements.push(SlideElementIR::Svg {
                    base: ElementBase {
                        id: item.uid,
                        rect: item.rect,
                        z_index: base_z,
                        group_id: item.group_uid,
                        morph_id: item.morph_id,
                        animation: None,
                        source_tag: Some("svg".into()),
                        debug_label: None,
                    },
                    svg_markup: sd.clean_svg_markup,
                    png_fallback_data_url: png_fallback,
                    opacity: item.effective_opacity,
                    rotation_deg: item.rotation_deg,
                });

                // Emit peeled editable SVG `<text>` labels above the vector graphic
                for lbl in sd.extracted_labels {
                    synth_label_counter += 1;
                    let lbl_id = format!("svglbl_{synth_label_counter}");
                    let align = parse_text_align(&lbl.align);
                    let cal = calibrate_text_bounding_box(&lbl.rect, align, 1, width_px, false);
                    let color = parse_css_color(&lbl.color_str)
                        .unwrap_or_else(|| RgbaColor::opaque("0F172A"));
                    if let Some(gid) = &gid_clone {
                        group_member_ids
                            .entry(gid.clone())
                            .or_default()
                            .push(lbl_id.clone());
                    }
                    elements.push(SlideElementIR::Text {
                        base: ElementBase {
                            id: lbl_id,
                            rect: cal,
                            z_index: base_z + 1,
                            group_id: gid_clone.clone(),
                            morph_id: None,
                            animation: None,
                            source_tag: Some("svg-text".into()),
                            debug_label: None,
                        },
                        raw_rect: lbl.rect,
                        runs: vec![TextRunIR {
                            text: lbl.text.clone(),
                            font_family: resolve_cross_platform_font(
                                lbl.font_family.as_deref().unwrap_or("sans-serif"),
                                &lbl.text,
                                opts.preserve_web_fonts,
                            ),
                            font_size_px: lbl.font_size_px,
                            font_weight: lbl.font_weight,
                            bold: lbl.font_weight >= 600,
                            italic: false,
                            underline: false,
                            strike: false,
                            superscript: None,
                            subscript: None,
                            color,
                            letter_spacing_px: None,
                            gradient_fill: None,
                            glow_or_shadow: None,
                            inline_math: None,
                            is_code: None,
                            break_line_after: None,
                        }],
                        align,
                        valign: VerticalAlign::Middle,
                        line_height_px: lbl.font_size_px * 1.2,
                        measured_line_count: 1,
                        is_code_block: None,
                        preserve_indent: None,
                    });
                }
            }
            "math" => {
                let Some(md) = item.math_data else { continue };
                let color =
                    parse_css_color(&md.color_str).unwrap_or_else(|| RgbaColor::opaque("0F172A"));
                if let Some(gid) = &item.group_uid {
                    group_member_ids
                        .entry(gid.clone())
                        .or_default()
                        .push(item.uid.clone());
                }
                record_anim(&item.uid, &item.anim);
                elements.push(SlideElementIR::Math {
                    base: ElementBase {
                        id: item.uid,
                        rect: item.rect,
                        z_index: item.z_index,
                        group_id: item.group_uid,
                        morph_id: item.morph_id,
                        animation: None,
                        source_tag: Some("math".into()),
                        debug_label: None,
                    },
                    latex: md.latex,
                    mathml: md.mathml,
                    font_size_px: md.font_size_px,
                    color,
                    align: parse_text_align(&md.align),
                    fallback_png_data_url: None,
                });
            }
            "image" => {
                let Some(img) = item.image_data else { continue };
                if let Some(gid) = &item.group_uid {
                    group_member_ids
                        .entry(gid.clone())
                        .or_default()
                        .push(item.uid.clone());
                }
                record_anim(&item.uid, &item.anim);
                elements.push(SlideElementIR::Image {
                    base: ElementBase {
                        id: item.uid,
                        rect: item.rect,
                        z_index: item.z_index,
                        group_id: item.group_uid,
                        morph_id: item.morph_id,
                        animation: None,
                        source_tag: Some(item.source_tag),
                        debug_label: None,
                    },
                    data_url: img.data_url,
                    border_radius_px: Some(img.border_radius_px),
                    object_fit: Some(match img.object_fit.as_str() {
                        "cover" => ObjectFit::Cover,
                        "fill" => ObjectFit::Fill,
                        _ => ObjectFit::Contain,
                    }),
                    opacity: item.effective_opacity,
                    rotation_deg: item.rotation_deg,
                });
            }
            _ => {}
        }
    }

    // 6. Finalize LogicalGroupIR & animations on group targets
    let mut groups: Vec<LogicalGroupIR> = Vec::new();
    for g in raw_scene.groups {
        let members = group_member_ids.remove(&g.group_uid).unwrap_or_default();
        if members.len() >= 2 {
            if let Some(a) = &g.anim {
                animations.push(convert_anim(&g.group_uid, a));
            }
            groups.push(LogicalGroupIR {
                group_id: g.group_uid,
                rect: g.rect,
                element_ids: members,
                morph_id: g.morph_id,
                animation: None,
                label: g.label,
            });
        }
    }

    Ok(SlideIR {
        index: slide_idx,
        title: slide_title.to_string(),
        width_px,
        height_px,
        background,
        elements,
        groups,
        animations,
        transition: opts.slide_transition,
        reference_screenshot_data_url,
    })
}

fn convert_anim(target_id: &str, a: &RawAnim) -> AnimationStepIR {
    let effect = match a.effect.as_str() {
        "fly" => AnimationEffect::Fly,
        "zoom" => AnimationEffect::Zoom,
        "wipe" => AnimationEffect::Wipe,
        _ => AnimationEffect::Fade,
    };
    let direction = a.direction.as_deref().map(|d| match d {
        "fromTop" => AnimationDirection::FromTop,
        "fromLeft" => AnimationDirection::FromLeft,
        "fromRight" => AnimationDirection::FromRight,
        _ => AnimationDirection::FromBottom,
    });
    AnimationStepIR {
        target_element_id: target_id.to_string(),
        effect,
        direction,
        duration_ms: a.duration_ms,
        delay_ms: a.delay_ms,
        trigger: AnimationTrigger::WithPrev,
    }
}

fn parse_text_align(s: &str) -> TextAlign {
    match s {
        "center" => TextAlign::Center,
        "right" => TextAlign::Right,
        "justify" => TextAlign::Justify,
        _ => TextAlign::Left,
    }
}

fn parse_valign(s: &str) -> VerticalAlign {
    match s {
        "top" => VerticalAlign::Top,
        "bottom" => VerticalAlign::Bottom,
        _ => VerticalAlign::Middle,
    }
}

fn parse_px(s: &str) -> f64 {
    s.trim()
        .trim_end_matches("px")
        .trim()
        .parse::<f64>()
        .unwrap_or(0.0)
}

fn apply_opacity_to_color(c: RgbaColor, opacity: f64) -> RgbaColor {
    if opacity >= 0.995 {
        return c;
    }
    RgbaColor::new(c.hex, ((c.alpha * opacity) * 1000.0).round() / 1000.0)
}

fn apply_opacity_to_fill(fill: Option<FillStyle>, opacity: f64) -> Option<FillStyle> {
    if opacity >= 0.995 {
        return fill;
    }
    fill.map(|f| match f {
        FillStyle::Solid { color } => FillStyle::Solid {
            color: apply_opacity_to_color(color, opacity),
        },
        FillStyle::LinearGradient {
            css_angle_deg,
            ooxml_angle_deg,
            stops,
        } => FillStyle::LinearGradient {
            css_angle_deg,
            ooxml_angle_deg,
            stops: stops
                .into_iter()
                .map(|mut s| {
                    s.color = apply_opacity_to_color(s.color, opacity);
                    s
                })
                .collect(),
        },
    })
}

fn scale_shadow(mut s: ShadowStyle, css_scale: f64) -> ShadowStyle {
    if (css_scale - 1.0).abs() < 0.01 {
        return s;
    }
    s.offset_x_px *= css_scale;
    s.offset_y_px *= css_scale;
    s.blur_px *= css_scale;
    s
}

fn build_native_shape_ir(
    item: &RawExtractedItem,
    style: &RawVisualStyleSummary,
    css_scale: f64,
) -> SlideElementIR {
    let eff_op = style
        .opacity
        .trim()
        .parse::<f64>()
        .ok()
        .unwrap_or_else(|| item.effective_opacity.unwrap_or(1.0))
        .clamp(0.0, 1.0);
    let fill = apply_opacity_to_fill(
        extract_native_fill(&style.background_color, &style.background_image),
        eff_op,
    );
    let radius_raw = parse_px(&style.border_radius);
    let min_dim = item.rect.width.min(item.rect.height);

    let shape_type =
        if radius_raw >= min_dim * 0.46 && (item.rect.width - item.rect.height).abs() <= 4.0 {
            ShapeType::Ellipse
        } else if radius_raw > 0.5 {
            ShapeType::RoundRect
        } else {
            ShapeType::Rect
        };

    let sides = [
        (BorderSide::Top, parse_px(&style.border_top_width), &style.border_top_color),
        (BorderSide::Right, parse_px(&style.border_right_width), &style.border_right_color),
        (BorderSide::Bottom, parse_px(&style.border_bottom_width), &style.border_bottom_color),
        (BorderSide::Left, parse_px(&style.border_left_width), &style.border_left_color),
    ];
    let non_zero: Vec<(BorderSide, f64, &String)> =
        sides.into_iter().filter(|(_, w, _)| *w > 0.0).collect();

    let mut border: Option<BorderStyle> = None;
    let mut accent_side_border: Option<AccentSideBorder> = None;

    let b_style = match style.border_top_style.as_str() {
        "dashed" => BorderLineStyle::Dashed,
        "dotted" => BorderLineStyle::Dotted,
        _ => BorderLineStyle::Solid,
    };

    if non_zero.len() == 4 {
        let base_side = non_zero
            .iter()
            .min_by(|a, b| a.1.partial_cmp(&b.1).unwrap())
            .unwrap();
        let max_side = non_zero
            .iter()
            .max_by(|a, b| a.1.partial_cmp(&b.1).unwrap())
            .unwrap();
        if let Some(col) = parse_css_color(base_side.2).filter(|c| c.alpha > 0.005) {
            border = Some(BorderStyle {
                width_px: base_side.1,
                color: apply_opacity_to_color(col, eff_op),
                style: b_style,
            });
        }
        if max_side.1 >= base_side.1 * 2.0 && max_side.1 >= 3.0 {
            if let Some(col) = parse_css_color(max_side.2).filter(|c| c.alpha > 0.005) {
                accent_side_border = Some(AccentSideBorder {
                    side: max_side.0,
                    width_px: max_side.1,
                    color: apply_opacity_to_color(col, eff_op),
                });
            }
        }
    } else if non_zero.len() == 1 {
        let (s, w, c_str) = non_zero[0];
        if let Some(col) = parse_css_color(c_str).filter(|c| c.alpha > 0.005) {
            accent_side_border = Some(AccentSideBorder {
                side: s,
                width_px: w,
                color: apply_opacity_to_color(col, eff_op),
            });
        }
    } else if non_zero.len() > 1 {
        let (_, w, c_str) = non_zero[0];
        if let Some(col) = parse_css_color(c_str).filter(|c| c.alpha > 0.005) {
            border = Some(BorderStyle {
                width_px: w,
                color: apply_opacity_to_color(col, eff_op),
                style: b_style,
            });
        }
    }

    let shadow = parse_css_shadows(&style.box_shadow)
        .into_iter()
        .find(|s| !s.inset.unwrap_or(false))
        .map(|s| scale_shadow(s, css_scale));

    SlideElementIR::Shape {
        base: ElementBase {
            id: item.uid.clone(),
            rect: item.rect.clone(),
            z_index: item.z_index,
            group_id: item.group_uid.clone(),
            morph_id: item.morph_id.clone(),
            animation: None,
            source_tag: Some(item.source_tag.clone()),
            debug_label: None,
        },
        shape_type,
        border_radius_px: radius_raw,
        fill,
        border,
        accent_side_border,
        shadow,
        rotation_deg: item.rotation_deg,
    }
}

fn convert_raw_run(raw: &RawExtractedRun, preserve_web_fonts: bool, css_scale: f64) -> TextRunIR {
    let gradient_fill = raw
        .bg_clip_text_gradient_str
        .as_deref()
        .and_then(parse_simple_linear_gradient);

    let mut color = parse_css_color(&raw.color_str).unwrap_or_else(|| RgbaColor::opaque("0F172A"));
    if let Some(grad) = &gradient_fill {
        if let Some(first) = grad.stops.first() {
            color = first.color.clone();
        }
    } else if color.alpha <= 0.01 {
        color = RgbaColor::opaque("FFFFFF");
    }
    color = apply_opacity_to_color(color, raw.opacity.unwrap_or(1.0));

    let glow_or_shadow = raw
        .text_shadow_str
        .as_deref()
        .and_then(|s| parse_css_shadows(s).into_iter().next())
        .map(|s| scale_shadow(s, css_scale));

    let inline_math = raw.inline_math.as_ref().map(|im| {
        let fb = mathml_to_readable_unicode(&im.mathml);
        InlineMathIR {
            mathml: im.mathml.clone(),
            latex: im.latex.clone(),
            fallback_text: if fb.is_empty() { raw.text.clone() } else { fb },
        }
    });

    let display_text = inline_math
        .as_ref()
        .map(|im| im.fallback_text.clone())
        .unwrap_or_else(|| raw.text.clone());

    let font_family = if inline_math.is_some() {
        "Cambria Math".to_string()
    } else {
        resolve_cross_platform_font(&raw.font_family, &display_text, preserve_web_fonts)
    };

    TextRunIR {
        text: display_text,
        font_family,
        font_size_px: raw.font_size_px,
        font_weight: raw.font_weight,
        bold: raw.font_weight >= 600,
        italic: raw.italic,
        underline: raw.underline,
        strike: raw.strike,
        superscript: raw.superscript,
        subscript: raw.subscript,
        color,
        letter_spacing_px: raw.letter_spacing_px,
        gradient_fill,
        glow_or_shadow,
        inline_math,
        is_code: raw.is_code,
        break_line_after: None,
    }
}

fn convert_raw_border(raw: &Option<RawTableBorder>) -> Option<BorderStyle> {
    let b = raw.as_ref()?;
    if b.width <= 0.0 || b.style == "none" || b.style == "hidden" {
        return None;
    }
    let color = parse_css_color(&b.color)?;
    if color.alpha <= 0.01 {
        return None;
    }
    let style = match b.style.as_str() {
        "dashed" => BorderLineStyle::Dashed,
        "dotted" => BorderLineStyle::Dotted,
        _ => BorderLineStyle::Solid,
    };
    Some(BorderStyle {
        width_px: b.width,
        color,
        style,
    })
}

fn convert_chart_to_ir(item: &RawExtractedItem, cd: &RawChartData) -> Option<SlideElementIR> {
    let opt = &cd.raw_option;
    if cd.lib == "echarts" {
        let palette_hex: Vec<String> = opt
            .get("color")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|v| v.as_str().and_then(parse_css_color).map(|c| c.hex))
                    .collect()
            })
            .filter(|v: &Vec<String>| !v.is_empty())
            .unwrap_or_else(|| {
                vec![
                    "2563EB".into(),
                    "7C3AED".into(),
                    "10B981".into(),
                    "F59E0B".into(),
                    "EF4444".into(),
                ]
            });

        let x_axis = opt
            .get("xAxis")
            .and_then(|x| if x.is_array() { x.get(0) } else { Some(x) });
        let raw_series = opt.get("series").and_then(Value::as_array)?;
        if raw_series.is_empty() {
            return None;
        }

        let mut categories: Vec<String> = x_axis
            .and_then(|x| x.get("data"))
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .map(|d| {
                        if let Some(obj) = d.as_object() {
                            obj.get("value")
                                .and_then(value_to_string)
                                .unwrap_or_default()
                        } else {
                            value_to_string(d).unwrap_or_default()
                        }
                    })
                    .collect()
            })
            .unwrap_or_default();

        let mut series = Vec::new();
        for (i, s) in raw_series.iter().enumerate() {
            let st_raw = s
                .get("type")
                .and_then(Value::as_str)
                .unwrap_or("bar")
                .to_ascii_lowercase();
            let series_type = match st_raw.as_str() {
                "line" => {
                    if s.get("areaStyle").is_some() {
                        ChartSeriesType::Area
                    } else {
                        ChartSeriesType::Line
                    }
                }
                "pie" => {
                    if s.get("radius").map(Value::is_array).unwrap_or(false) {
                        ChartSeriesType::Doughnut
                    } else {
                        ChartSeriesType::Pie
                    }
                }
                "radar" => ChartSeriesType::Radar,
                _ => ChartSeriesType::Bar,
            };

            let raw_data = s
                .get("data")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            if categories.is_empty()
                && matches!(series_type, ChartSeriesType::Pie | ChartSeriesType::Doughnut)
            {
                categories = raw_data
                    .iter()
                    .enumerate()
                    .map(|(idx, d)| {
                        d.get("name")
                            .and_then(Value::as_str)
                            .map(str::to_string)
                            .unwrap_or_else(|| format!("Item {}", idx + 1))
                    })
                    .collect();
            }

            let data: Vec<f64> = raw_data
                .iter()
                .map(|d| {
                    if let Some(obj) = d.as_object() {
                        obj.get("value").and_then(Value::as_f64).unwrap_or(0.0)
                    } else {
                        d.as_f64().unwrap_or(0.0)
                    }
                })
                .collect();

            let color_hex = s
                .get("itemStyle")
                .and_then(|is| is.get("color"))
                .and_then(Value::as_str)
                .and_then(parse_css_color)
                .map(|c| c.hex)
                .or_else(|| Some(palette_hex[i % palette_hex.len()].clone()));

            series.push(ChartSeriesIR {
                name: s
                    .get("name")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .unwrap_or_else(|| format!("Series {}", i + 1)),
                series_type,
                data,
                color_hex,
            });
        }

        if categories.is_empty() {
            if let Some(first) = series.first() {
                categories = (1..=first.data.len()).map(|i| format!("#{i}")).collect();
            }
        }

        let distinct: HashSet<String> = series
            .iter()
            .map(|s| format!("{:?}", s.series_type))
            .collect();
        let chart_type = if distinct.len() > 1 {
            ChartKind::Combo
        } else {
            match series[0].series_type {
                ChartSeriesType::Bar => ChartKind::Bar,
                ChartSeriesType::Line => ChartKind::Line,
                ChartSeriesType::Pie => ChartKind::Pie,
                ChartSeriesType::Doughnut => ChartKind::Doughnut,
                ChartSeriesType::Area => ChartKind::Area,
                ChartSeriesType::Radar => ChartKind::Radar,
            }
        };

        let show_legend = opt
            .get("legend")
            .map(|l| l.get("show").and_then(Value::as_bool).unwrap_or(true))
            .unwrap_or(false);
        let title = opt
            .get("title")
            .and_then(|t| if t.is_array() { t.get(0) } else { Some(t) })
            .and_then(|t| t.get("text"))
            .and_then(Value::as_str)
            .map(str::to_string);

        return Some(SlideElementIR::Chart {
            base: ElementBase {
                id: item.uid.clone(),
                rect: item.rect.clone(),
                z_index: item.z_index,
                group_id: None,
                morph_id: item.morph_id.clone(),
                animation: None,
                source_tag: Some(item.source_tag.clone()),
                debug_label: None,
            },
            chart_type,
            title,
            categories,
            series,
            show_legend,
            palette_hex,
        });
    }

    // Chart.js config support
    let c_type = opt
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or("bar")
        .to_ascii_lowercase();
    let data_obj = opt.get("data")?;
    let categories: Vec<String> = data_obj
        .get("labels")
        .and_then(Value::as_array)
        .map(|a| a.iter().filter_map(value_to_string).collect())
        .unwrap_or_default();
    let datasets = data_obj.get("datasets").and_then(Value::as_array)?;
    if datasets.is_empty() {
        return None;
    }

    let palette_hex: Vec<String> = vec![
        "2563EB".to_string(),
        "7C3AED".to_string(),
        "10B981".to_string(),
        "F59E0B".to_string(),
        "EF4444".to_string(),
    ];
    let series_type = match c_type.as_str() {
        "line" => ChartSeriesType::Line,
        "pie" => ChartSeriesType::Pie,
        "doughnut" => ChartSeriesType::Doughnut,
        _ => ChartSeriesType::Bar,
    };

    let series: Vec<ChartSeriesIR> = datasets
        .iter()
        .enumerate()
        .map(|(i, ds)| {
            let bg = ds
                .get("backgroundColor")
                .and_then(|v| if v.is_array() { v.get(0) } else { Some(v) })
                .or_else(|| ds.get("borderColor"))
                .and_then(Value::as_str)
                .and_then(parse_css_color)
                .map(|c| c.hex)
                .unwrap_or_else(|| palette_hex[i % palette_hex.len()].clone());
            let data = ds
                .get("data")
                .and_then(Value::as_array)
                .map(|a| a.iter().map(|v| v.as_f64().unwrap_or(0.0)).collect())
                .unwrap_or_default();
            ChartSeriesIR {
                name: ds
                    .get("label")
                    .and_then(Value::as_str)
                    .map(str::to_string)
                    .unwrap_or_else(|| format!("Series {}", i + 1)),
                series_type,
                data,
                color_hex: Some(bg),
            }
        })
        .collect();

    let chart_type = match series_type {
        ChartSeriesType::Line => ChartKind::Line,
        ChartSeriesType::Pie => ChartKind::Pie,
        ChartSeriesType::Doughnut => ChartKind::Doughnut,
        _ => ChartKind::Bar,
    };
    let show_legend = opt
        .pointer("/options/plugins/legend/display")
        .and_then(Value::as_bool)
        .unwrap_or(true);

    Some(SlideElementIR::Chart {
        base: ElementBase {
            id: item.uid.clone(),
            rect: item.rect.clone(),
            z_index: item.z_index,
            group_id: None,
            morph_id: item.morph_id.clone(),
            animation: None,
            source_tag: Some("canvas".into()),
            debug_label: None,
        },
        chart_type,
        title: None,
        categories,
        series,
        show_legend,
        palette_hex,
    })
}

fn value_to_string(v: &Value) -> Option<String> {
    match v {
        Value::String(s) => Some(s.clone()),
        Value::Number(n) => Some(n.to_string()),
        Value::Bool(b) => Some(b.to_string()),
        _ => None,
    }
}

pub async fn get_element_clip(
    page: &CdpPage,
    selector: &str,
    scale: f64,
) -> Result<Option<CdpClip>, CdpError> {
    let expr = format!(
        r#"(() => {{
            const el = document.querySelector({sel});
            if (!el) return null;
            const r = el.getBoundingClientRect();
            if (r.width <= 0.5 || r.height <= 0.5) return null;
            return {{ x: r.left + window.scrollX, y: r.top + window.scrollY, width: r.width, height: r.height }};
        }})()"#,
        sel = serde_json::to_string(selector).unwrap()
    );
    let val = page.eval_value(&expr).await?;
    if val.is_null() {
        return Ok(None);
    }
    Ok(Some(CdpClip {
        x: val["x"].as_f64().unwrap_or(0.0),
        y: val["y"].as_f64().unwrap_or(0.0),
        width: val["width"].as_f64().unwrap_or(1920.0),
        height: val["height"].as_f64().unwrap_or(1080.0),
        scale,
    }))
}

pub async fn capture_slide_backdrop_jpeg(
    page: &CdpPage,
    slide_idx: usize,
) -> Result<String, CdpError> {
    let selector = format!(r#"[data-h2p-slide-idx="{slide_idx}"]"#);
    let sel_json = serde_json::to_string(&selector).unwrap();

    let hide_js = format!(
        r#"(() => {{
            const noTrans = document.createElement('style');
            noTrans.id = '__h2p_backdrop_notrans__';
            noTrans.textContent = '* {{ transition: none !important; }}';
            document.head.appendChild(noTrans);
            const slide = document.querySelector({sel_json});
            if (!slide) return;
            function hideTemp(el) {{
                if (el.hasAttribute('data-h2p-prev-vis')) return;
                el.setAttribute('data-h2p-prev-vis', el.style.visibility || '');
                el.style.setProperty('visibility', 'hidden', 'important');
            }}
            for (const el of Array.from(slide.querySelectorAll('*'))) {{
                if (el.getAttribute('data-h2p-decor-backdrop') === 'true' || el.closest('[data-h2p-decor-backdrop="true"]')) continue;
                hideTemp(el);
            }}
            const parent = slide.parentElement;
            if (parent) {{
                for (const sib of Array.from(parent.children)) {{
                    if (!(sib instanceof HTMLElement) || sib === slide) continue;
                    if (sib.getAttribute('data-h2p-stage-backdrop') === 'true') continue;
                    hideTemp(sib);
                }}
            }}
            document.querySelectorAll('[data-h2p-ui-chrome="true"]').forEach(n => {{ if (n instanceof HTMLElement) hideTemp(n); }});
        }})()"#
    );
    let _ = page.eval_value(&hide_js).await;

    let shot_res = async {
        let clip = get_element_clip(page, &selector, 1.5).await?;
        page.capture_screenshot_data_url("jpeg", Some(93), clip, false)
            .await
    }
    .await;

    let _ = page
        .eval_value(
            r#"(() => {
                document.getElementById('__h2p_backdrop_notrans__')?.remove();
                for (const el of Array.from(document.querySelectorAll('[data-h2p-prev-vis]'))) {
                    const prev = el.getAttribute('data-h2p-prev-vis') || '';
                    if (prev) el.style.visibility = prev; else el.style.removeProperty('visibility');
                    el.removeAttribute('data-h2p-prev-vis');
                }
            })()"#,
        )
        .await;

    shot_res
}

pub async fn capture_isolated_shell_png(
    page: &CdpPage,
    slide_idx: usize,
    node_uid: &str,
) -> Result<String, CdpError> {
    let slide_sel = format!(r#"[data-h2p-slide-idx="{slide_idx}"]"#);
    let target_sel = format!(r#"[data-h2p-uid="{node_uid}"]"#);

    let iso_js = format!(
        r#"(() => {{
            const styleTag = document.createElement('style');
            styleTag.id = '__h2p_shell_isolation__';
            styleTag.textContent = '* {{ transition: none !important; }} html, body, {slide_sel} {{ background: transparent !important; background-image: none !important; }}';
            document.head.appendChild(styleTag);
            const target = document.querySelector({target_json});
            if (!target) return;
            const ancestors = new Set();
            let curr = target;
            while (curr) {{ ancestors.add(curr); curr = curr.parentElement; }}
            for (const el of Array.from(document.body.querySelectorAll('*'))) {{
                if (el === target) {{
                    el.setAttribute('data-h2p-shell-color', el.style.color || '');
                    el.setAttribute('data-h2p-shell-tshadow', el.style.textShadow || '');
                    el.setAttribute('data-h2p-shell-bshadow', el.style.boxShadow || '');
                    el.style.setProperty('color', 'transparent', 'important');
                    el.style.setProperty('text-shadow', 'none', 'important');
                    const csShadow = window.getComputedStyle(el).boxShadow;
                    if (csShadow && csShadow !== 'none') {{
                        const insetOnly = csShadow.split(/,(?![^(]*\))/).map(s => s.trim()).filter(s => /\binset\b/i.test(s)).join(', ');
                        el.style.setProperty('box-shadow', insetOnly || 'none', 'important');
                    }}
                    continue;
                }}
                if (ancestors.has(el)) {{
                    el.setAttribute('data-h2p-anc-bg', el.style.background || '');
                    el.setAttribute('data-h2p-anc-border', el.style.borderColor || '');
                    el.setAttribute('data-h2p-anc-bshadow', el.style.boxShadow || '');
                    el.setAttribute('data-h2p-anc-backdrop', el.style.backdropFilter || '');
                    el.style.setProperty('background', 'transparent', 'important');
                    el.style.setProperty('border-color', 'transparent', 'important');
                    el.style.setProperty('box-shadow', 'none', 'important');
                    el.style.setProperty('backdrop-filter', 'none', 'important');
                    el.style.setProperty('-webkit-backdrop-filter', 'none', 'important');
                }} else {{
                    el.setAttribute('data-h2p-hide-vis', el.style.visibility || '');
                    el.style.setProperty('visibility', 'hidden', 'important');
                }}
            }}
        }})()"#,
        slide_sel = slide_sel,
        target_json = serde_json::to_string(&target_sel).unwrap()
    );
    let _ = page.eval_value(&iso_js).await;

    let shot_res = async {
        let clip = get_element_clip(page, &target_sel, 2.0).await?;
        page.capture_screenshot_data_url("png", None, clip, true)
            .await
    }
    .await;

    let restore_js = format!(
        r#"(() => {{
            document.getElementById('__h2p_shell_isolation__')?.remove();
            const target = document.querySelector({target_json});
            if (target) {{
                const restore = (a, p) => {{ const v = target.getAttribute(a) || ''; if (v) target.style.setProperty(p, v); else target.style.removeProperty(p); target.removeAttribute(a); }};
                restore('data-h2p-shell-color', 'color');
                restore('data-h2p-shell-tshadow', 'text-shadow');
                restore('data-h2p-shell-bshadow', 'box-shadow');
            }}
            document.querySelectorAll('[data-h2p-anc-bg]').forEach(el => {{
                const restore = (a, p) => {{ const v = el.getAttribute(a) || ''; if (v) el.style.setProperty(p, v); else el.style.removeProperty(p); el.removeAttribute(a); }};
                restore('data-h2p-anc-bg', 'background');
                restore('data-h2p-anc-border', 'border-color');
                restore('data-h2p-anc-bshadow', 'box-shadow');
                restore('data-h2p-anc-backdrop', 'backdrop-filter');
                el.style.removeProperty('-webkit-backdrop-filter');
            }});
            document.querySelectorAll('[data-h2p-hide-vis]').forEach(el => {{
                const prev = el.getAttribute('data-h2p-hide-vis') || '';
                if (prev) el.style.visibility = prev; else el.style.removeProperty('visibility');
                el.removeAttribute('data-h2p-hide-vis');
            }});
        }})()"#,
        target_json = serde_json::to_string(&target_sel).unwrap()
    );
    let _ = page.eval_value(&restore_js).await;

    shot_res
}

pub async fn capture_element_raster_png(
    page: &CdpPage,
    node_uid: &str,
) -> Result<String, CdpError> {
    let target_sel = format!(r#"[data-h2p-uid="{node_uid}"]"#);
    let clip = get_element_clip(page, &target_sel, 2.0).await?;
    page.capture_screenshot_data_url("png", None, clip, true)
        .await
}

pub async fn rasterize_clean_svg_to_png(
    page: &CdpPage,
    svg_markup: &str,
    width_px: f64,
    height_px: f64,
) -> Result<String, CdpError> {
    let out_w = (width_px * 2.0).ceil().max(8.0) as u32;
    let out_h = (height_px * 2.0).ceil().max(8.0) as u32;
    let expr = format!(
        r#"(async () => {{
            try {{
                const parser = new DOMParser();
                const doc = parser.parseFromString({markup}, 'image/svg+xml');
                const svgEl = doc.documentElement;
                if (svgEl && svgEl.tagName.toLowerCase() === 'svg') {{
                    svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
                    svgEl.setAttribute('width', '{out_w}');
                    svgEl.setAttribute('height', '{out_h}');
                }}
                const serialized = new XMLSerializer().serializeToString(svgEl);
                const blob = new Blob([serialized], {{ type: 'image/svg+xml;charset=utf-8' }});
                const url = URL.createObjectURL(blob);
                try {{
                    const img = new Image();
                    img.decoding = 'sync';
                    await new Promise((res, rej) => {{ img.onload = res; img.onerror = rej; img.src = url; }});
                    const canvas = document.createElement('canvas');
                    canvas.width = {out_w};
                    canvas.height = {out_h};
                    const ctx = canvas.getContext('2d');
                    if (!ctx) return null;
                    ctx.clearRect(0, 0, {out_w}, {out_h});
                    ctx.drawImage(img, 0, 0, {out_w}, {out_h});
                    return canvas.toDataURL('image/png');
                }} finally {{
                    URL.revokeObjectURL(url);
                }}
            }} catch (_) {{ return null; }}
        }})()"#,
        markup = serde_json::to_string(svg_markup).unwrap()
    );
    let val = page.eval_value(&expr).await?;
    val.as_str()
        .filter(|s| s.starts_with("data:image/png"))
        .map(str::to_string)
        .ok_or_else(|| CdpError::Protocol("SVG canvas rasterization returned null".into()))
}
