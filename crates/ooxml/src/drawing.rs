use slidecraft_ir::{
    has_cjk, AccentSideBorder, BorderLineStyle, BorderSide, BorderStyle, BoundingBox, FillStyle,
    LinearGradientFill, RgbaColor, ShadowStyle, ShapeType, SlideScaleContext, TextAlign,
    TextRunIR, VerticalAlign,
};
use slidecraft_omml::{
    compile_mathml_to_display_omml, compile_mathml_to_inline_omml, compiler::escape_xml,
    MathOmmlOptions,
};

pub const SVG_BLIP_EXT_URI: &str = "{96DAC541-7B7A-43D3-8B79-37D633B846F1}";

/// Dual representation for any shape/table/group node:
/// When `has_math` is true, `fallback_xml` holds the Keynote / Office 2007 Unicode clone
/// (ZERO `<a14:m>`!) wrapped at `<p:spTree>` level in `[MS-ODRAWXML]` `<mc:AlternateContent>`.
#[derive(Debug, Clone)]
pub struct RenderedNode {
    pub element_id: String,
    pub group_id: Option<String>,
    pub spid: u32,
    pub box_emu: (i64, i64, i64, i64),
    pub choice_xml: String,
    pub fallback_xml: Option<String>,
    pub has_math: bool,
    pub is_groupable: bool, // `<p:sp>` and `<p:pic>` only (NEVER `<p:graphicFrame>`)
}

pub fn build_srgb_clr_xml(color: &RgbaColor) -> String {
    let alpha_val = ((color.alpha * 100_000.0).round() as i64).clamp(0, 100_000);
    if alpha_val < 100_000 {
        format!(
            r#"<a:srgbClr val="{}"><a:alpha val="{}"/></a:srgbClr>"#,
            color.hex, alpha_val
        )
    } else {
        format!(r#"<a:srgbClr val="{}"/>"#, color.hex)
    }
}

pub fn build_solid_fill_xml(color: &RgbaColor) -> String {
    format!("<a:solidFill>{}</a:solidFill>", build_srgb_clr_xml(color))
}

pub fn build_grad_fill_xml(grad: &LinearGradientFill) -> String {
    let mut stops_xml = String::new();
    for stop in &grad.stops {
        let pos = ((stop.position * 1000.0).round() as i64).clamp(0, 100_000);
        stops_xml.push_str(&format!(
            r#"<a:gs pos="{}">{}</a:gs>"#,
            pos,
            build_srgb_clr_xml(&stop.color)
        ));
    }
    let ang = ((grad.ooxml_angle_deg * 60_000.0).round() as i64).clamp(0, 21_599_999);
    format!(
        r#"<a:gradFill flip="none" rotWithShape="1"><a:gsLst>{stops_xml}</a:gsLst><a:lin ang="{ang}" scaled="1"/></a:gradFill>"#
    )
}

pub fn build_fill_xml(fill: Option<&FillStyle>) -> String {
    match fill {
        Some(FillStyle::Solid { color }) => build_solid_fill_xml(color),
        Some(FillStyle::LinearGradient {
            css_angle_deg,
            ooxml_angle_deg,
            stops,
        }) => build_grad_fill_xml(&LinearGradientFill {
            css_angle_deg: *css_angle_deg,
            ooxml_angle_deg: *ooxml_angle_deg,
            stops: stops.clone(),
        }),
        None => "<a:noFill/>".to_string(),
    }
}

pub fn build_outer_shadow_xml(shadow: &ShadowStyle, scale: &SlideScaleContext) -> String {
    let blur_rad = scale.px_to_emu(shadow.blur_px).max(0);
    let dist = scale
        .px_to_emu(shadow.offset_x_px.hypot(shadow.offset_y_px))
        .max(0);
    let angle_deg = (shadow.offset_y_px.atan2(shadow.offset_x_px).to_degrees() + 360.0) % 360.0;
    let dir = ((angle_deg * 60_000.0).round() as i64) % 21_600_000;
    let alpha_val = ((shadow.color.alpha * 100_000.0).round() as i64).clamp(5_000, 100_000);
    let algn = if dist == 0 { "ctr" } else { "tl" };

    format!(
        r#"<a:effectLst><a:outerShdw blurRad="{blur_rad}" dist="{dist}" dir="{dir}" algn="{algn}" rotWithShape="0"><a:srgbClr val="{}"><a:alpha val="{alpha_val}"/></a:srgbClr></a:outerShdw></a:effectLst>"#,
        shadow.color.hex
    )
}

pub fn build_line_xml(border: Option<&BorderStyle>, scale: &SlideScaleContext) -> String {
    let Some(b) = border else {
        return "<a:ln><a:noFill/></a:ln>".to_string();
    };
    if b.width_px <= 0.0 || b.color.alpha <= 0.005 {
        return "<a:ln><a:noFill/></a:ln>".to_string();
    }
    let w_emu = SlideScaleContext::pt_to_emu(scale.px_to_pt(b.width_px).max(0.5));
    let dash = match b.style {
        BorderLineStyle::Dashed => "dash",
        BorderLineStyle::Dotted => "sysDot",
        BorderLineStyle::Solid => "solid",
    };
    format!(
        r#"<a:ln w="{w_emu}">{}<a:prstDash val="{dash}"/></a:ln>"#,
        build_solid_fill_xml(&b.color)
    )
}

pub fn rect_to_emu(rect: &BoundingBox, scale: &SlideScaleContext) -> (i64, i64, i64, i64) {
    let x = scale.px_to_emu(rect.x).max(0);
    let y = scale.px_to_emu(rect.y).max(0);
    let cx = scale.px_to_emu(rect.width).max(12_700);
    let cy = scale.px_to_emu(rect.height).max(12_700);
    (x, y, cx, cy)
}

pub fn build_xfrm_xml(
    x: i64,
    y: i64,
    cx: i64,
    cy: i64,
    rotation_deg: Option<f64>,
) -> String {
    let rot_attr = match rotation_deg {
        Some(deg) if deg.abs() >= 0.5 => {
            let norm = ((deg % 360.0) + 360.0) % 360.0;
            format!(r#" rot="{}""#, (norm * 60_000.0).round() as i64)
        }
        _ => String::new(),
    };
    format!(
        r#"<a:xfrm{rot_attr}><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm>"#
    )
}

pub fn build_shape_nodes(
    spid: u32,
    extra_spid: Option<u32>,
    element_id: &str,
    group_id: Option<&str>,
    name: &str,
    rect: &BoundingBox,
    shape_type: ShapeType,
    border_radius_px: f64,
    fill: Option<&FillStyle>,
    border: Option<&BorderStyle>,
    accent_side_border: Option<&AccentSideBorder>,
    shadow: Option<&ShadowStyle>,
    rotation_deg: Option<f64>,
    scale: &SlideScaleContext,
) -> Vec<RenderedNode> {
    let mut out = Vec::new();
    let (x, y, cx, cy) = rect_to_emu(rect, scale);

    if fill.is_some() || border.is_some() || shadow.is_some() {
        let geom_xml = match shape_type {
            ShapeType::Ellipse => r#"<a:prstGeom prst="ellipse"><a:avLst/></a:prstGeom>"#.to_string(),
            ShapeType::RoundRect => {
                let min_side = rect.width.min(rect.height).max(1.0);
                let adj = ((border_radius_px / min_side).clamp(0.02, 0.5) * 100_000.0).round() as i64;
                format!(r#"<a:prstGeom prst="roundRect"><a:avLst><a:gd name="adj" fmla="val {adj}"/></a:avLst></a:prstGeom>"#)
            }
            ShapeType::Rect | ShapeType::Line => {
                r#"<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>"#.to_string()
            }
        };

        let fill_xml = build_fill_xml(fill);
        let ln_xml = build_line_xml(border, scale);
        let eff_xml = shadow
            .filter(|s| s.color.alpha > 0.01)
            .map(|s| build_outer_shadow_xml(s, scale))
            .unwrap_or_default();

        let xml = format!(
            r#"<p:sp><p:nvSpPr><p:cNvPr id="{spid}" name="{}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>{}{}{}{}{}</p:spPr></p:sp>"#,
            escape_xml(name),
            build_xfrm_xml(x, y, cx, cy, rotation_deg),
            geom_xml,
            fill_xml,
            ln_xml,
            eff_xml
        );

        out.push(RenderedNode {
            element_id: element_id.to_string(),
            group_id: group_id.map(str::to_string),
            spid,
            box_emu: (x, y, cx, cy),
            choice_xml: xml,
            fallback_xml: None,
            has_math: false,
            is_groupable: true,
        });
    }

    if let (Some(side), Some(strip_id)) = (accent_side_border, extra_spid) {
        if side.width_px > 0.0 && side.color.alpha > 0.005 {
            let bw_emu = scale.px_to_emu(side.width_px).max(6_350);
            let (sx, sy, scx, scy) = match side.side {
                BorderSide::Top => (x, y, cx, bw_emu),
                BorderSide::Bottom => (x, y + cy - bw_emu, cx, bw_emu),
                BorderSide::Left => (x, y, bw_emu, cy),
                BorderSide::Right => (x + cx - bw_emu, y, bw_emu, cy),
            };
            let xml = format!(
                r#"<p:sp><p:nvSpPr><p:cNvPr id="{strip_id}" name="{}_accent"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>{}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>{}<a:ln><a:noFill/></a:ln></p:spPr></p:sp>"#,
                escape_xml(name),
                build_xfrm_xml(sx, sy, scx, scy, rotation_deg),
                build_solid_fill_xml(&side.color)
            );
            out.push(RenderedNode {
                element_id: format!("{element_id}_accent"),
                group_id: group_id.map(str::to_string),
                spid: strip_id,
                box_emu: (sx, sy, scx, scy),
                choice_xml: xml,
                fallback_xml: None,
                has_math: false,
                is_groupable: true,
            });
        }
    }

    out
}

pub fn build_pic_node(
    spid: u32,
    element_id: &str,
    group_id: Option<&str>,
    name: &str,
    rect: &BoundingBox,
    embed_rid: &str,
    svg_rid: Option<&str>,
    rotation_deg: Option<f64>,
    scale: &SlideScaleContext,
) -> RenderedNode {
    let (x, y, cx, cy) = rect_to_emu(rect, scale);
    let blip_inner = match svg_rid {
        Some(srid) => format!(
            r#"<a:extLst><a:ext uri="{SVG_BLIP_EXT_URI}"><asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="{srid}"/></a:ext></a:extLst>"#
        ),
        None => String::new(),
    };
    let blip_xml = if blip_inner.is_empty() {
        format!(r#"<a:blip r:embed="{embed_rid}"/>"#)
    } else {
        format!(r#"<a:blip r:embed="{embed_rid}">{blip_inner}</a:blip>"#)
    };

    let xml = format!(
        r#"<p:pic><p:nvPicPr><p:cNvPr id="{spid}" name="{}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill>{blip_xml}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>{}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>"#,
        escape_xml(name),
        build_xfrm_xml(x, y, cx, cy, rotation_deg)
    );

    RenderedNode {
        element_id: element_id.to_string(),
        group_id: group_id.map(str::to_string),
        spid,
        box_emu: (x, y, cx, cy),
        choice_xml: xml,
        fallback_xml: None,
        has_math: false,
        is_groupable: true,
    }
}

pub fn align_to_ooxml(align: TextAlign) -> &'static str {
    match align {
        TextAlign::Left => "l",
        TextAlign::Center => "ctr",
        TextAlign::Right => "r",
        TextAlign::Justify => "just",
    }
}

pub fn valign_to_ooxml(valign: VerticalAlign) -> &'static str {
    match valign {
        VerticalAlign::Top => "t",
        VerticalAlign::Middle => "ctr",
        VerticalAlign::Bottom => "b",
    }
}

/// Renders paragraphs (`<a:p>...</a:p>`) for BOTH textboxes and table cells in a single clean pass:
/// - GUARANTEES AT MOST ONE `<a:pPr>` at child index 0 per `<a:p>` (zero PptxGenJS corruption!),
/// - Inline math emits direct `<a14:m><m:oMathPara><m:oMath>` on the Choice branch and clean Cambria Math
///   Unicode `<a:r>` on the Fallback branch (`(choice_paras_xml, fallback_paras_xml, has_math)`).
pub fn build_paragraphs_xml(
    runs: &[TextRunIR],
    align: TextAlign,
    line_height_px: f64,
    is_single_line: bool,
    scale: &SlideScaleContext,
) -> (String, String, bool) {
    if runs.is_empty() {
        let p = format!(
            r#"<a:p><a:pPr algn="{}"/><a:endParaRPr lang="en-US" sz="1000" dirty="0"/></a:p>"#,
            align_to_ooxml(align)
        );
        return (p.clone(), p, false);
    }

    let max_font_pt = runs
        .iter()
        .map(|r| (scale.px_to_pt(r.font_size_px) * 10.0).round() / 10.0)
        .fold(8.0f64, |m, v| m.max(v.max(6.0)));
    let raw_lh_pt = ((scale.px_to_pt(line_height_px) * 10.0).round() / 10.0).max(8.0);
    let line_spacing_pt = if is_single_line {
        raw_lh_pt.max((max_font_pt * 1.08 * 10.0).round() / 10.0)
    } else {
        raw_lh_pt
    };
    let spc_pts = (line_spacing_pt * 100.0).round() as i64;
    let algn = align_to_ooxml(align);

    let mut choice_paras: Vec<(String, i64)> = vec![(String::new(), (max_font_pt * 100.0).round() as i64)];
    let mut fallback_paras: Vec<String> = vec![String::new()];
    let mut has_math = false;

    for run in runs {
        let font_pt = ((scale.px_to_pt(run.font_size_px) * 10.0).round() / 10.0).max(6.0);
        let sz = (font_pt * 100.0).round() as i64;

        if let Some(imath) = &run.inline_math {
            if let Some(compiled) = compile_mathml_to_inline_omml(
                &imath.mathml,
                &MathOmmlOptions {
                    font_size_pt: font_pt.max(9.0),
                    color: run.color.clone(),
                    align: TextAlign::Left,
                },
            ) {
                has_math = true;
                if let Some(last) = choice_paras.last_mut() {
                    last.0.push_str(&compiled.omml_xml);
                    last.1 = last.1.max(sz);
                }
                if let Some(last_fb) = fallback_paras.last_mut() {
                    last_fb.push_str(&compiled.fallback_run_xml);
                }
                if run.break_line_after.unwrap_or(false) {
                    choice_paras.push((String::new(), sz));
                    fallback_paras.push(String::new());
                }
                continue;
            }
        }

        let segments: Vec<&str> = run.text.split('\n').collect();
        for (idx, seg) in segments.iter().enumerate() {
            let is_last = idx + 1 == segments.len();
            let break_after = !is_last || run.break_line_after.unwrap_or(false);
            let effective = if !seg.is_empty() {
                *seg
            } else if break_after {
                " "
            } else {
                ""
            };

            if !effective.is_empty() {
                let run_xml = build_text_run_xml(run, effective, sz, scale);
                if let Some(last) = choice_paras.last_mut() {
                    last.0.push_str(&run_xml);
                    last.1 = last.1.max(sz);
                }
                if let Some(last_fb) = fallback_paras.last_mut() {
                    last_fb.push_str(&run_xml);
                }
            }

            if break_after && (!is_last || run.break_line_after.unwrap_or(false)) {
                choice_paras.push((String::new(), sz));
                fallback_paras.push(String::new());
            }
        }
    }

    // Trim trailing empty paragraph caused by a trailing `break_line_after`
    while choice_paras.len() > 1 && choice_paras.last().map(|p| p.0.is_empty()).unwrap_or(false) {
        choice_paras.pop();
        fallback_paras.pop();
    }

    let mut out_choice = String::new();
    let mut out_fallback = String::new();

    for ((c_body, p_sz), f_body) in choice_paras.into_iter().zip(fallback_paras.into_iter()) {
        let p_pr = format!(
            r#"<a:pPr algn="{algn}" indent="0" marL="0"><a:lnSpc><a:spcPts val="{spc_pts}"/></a:lnSpc><a:buNone/></a:pPr>"#
        );
        let end_pr = format!(r#"<a:endParaRPr lang="en-US" sz="{p_sz}" dirty="0"/>"#);
        out_choice.push_str(&format!("<a:p>{p_pr}{c_body}{end_pr}</a:p>"));
        out_fallback.push_str(&format!("<a:p>{p_pr}{f_body}{end_pr}</a:p>"));
    }

    (out_choice, out_fallback, has_math)
}

fn build_text_run_xml(run: &TextRunIR, text: &str, sz: i64, scale: &SlideScaleContext) -> String {
    let lang = if has_cjk(text) { "zh-CN" } else { "en-US" };
    let mut attrs = format!(r#" lang="{lang}" altLang="en-US" sz="{sz}""#);
    if run.bold {
        attrs.push_str(r#" b="1""#);
    }
    if run.italic {
        attrs.push_str(r#" i="1""#);
    }
    if run.underline {
        attrs.push_str(r#" u="sng""#);
    }
    if run.strike {
        attrs.push_str(r#" strike="sngStrike""#);
    }
    if run.superscript.unwrap_or(false) {
        attrs.push_str(r#" baseline="30000""#);
    } else if run.subscript.unwrap_or(false) {
        attrs.push_str(r#" baseline="-25000""#);
    }
    if let Some(lsp) = run.letter_spacing_px {
        let spc = (scale.px_to_pt(lsp) * 100.0).round() as i64;
        if spc != 0 {
            attrs.push_str(&format!(r#" spc="{spc}""#));
        }
    }
    attrs.push_str(r#" dirty="0""#);

    // Strictly obey CT_TextCharacterProperties order: Fill -> Effect -> Fonts
    let fill_xml = match &run.gradient_fill {
        Some(grad) => build_grad_fill_xml(grad),
        None => build_solid_fill_xml(&run.color),
    };
    let effect_xml = run
        .glow_or_shadow
        .as_ref()
        .filter(|s| s.color.alpha > 0.01)
        .map(|s| build_outer_shadow_xml(s, scale))
        .unwrap_or_default();

    let face = escape_xml(&run.font_family);
    let preserve = if text.starts_with(char::is_whitespace)
        || text.ends_with(char::is_whitespace)
        || text.contains("  ")
    {
        r#" xml:space="preserve""#
    } else {
        ""
    };

    format!(
        r#"<a:r><a:rPr{attrs}>{fill_xml}{effect_xml}<a:latin typeface="{face}"/><a:ea typeface="{face}"/><a:cs typeface="{face}"/></a:rPr><a:t{preserve}>{}</a:t></a:r>"#,
        escape_xml(text)
    )
}

pub fn build_text_node(
    spid: u32,
    fallback_spid: u32,
    element_id: &str,
    group_id: Option<&str>,
    name: &str,
    rect: &BoundingBox,
    runs: &[TextRunIR],
    align: TextAlign,
    valign: VerticalAlign,
    line_height_px: f64,
    is_single_line: bool,
    scale: &SlideScaleContext,
) -> RenderedNode {
    let (x, y, cx, cy) = rect_to_emu(rect, scale);
    let (choice_paras, fallback_paras, has_math) =
        build_paragraphs_xml(runs, align, line_height_px, is_single_line, scale);
    let anchor = valign_to_ooxml(valign);
    let escaped_name = escape_xml(name);
    let xfrm = build_xfrm_xml(x, y, cx, cy, None);

    let wrap_sp = |id: u32, paras: &str| {
        format!(
            r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="{escaped_name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>{xfrm}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="{anchor}"/><a:lstStyle/>{paras}</p:txBody></p:sp>"#
        )
    };

    let choice_xml = wrap_sp(spid, &choice_paras);
    let fallback_xml = if has_math {
        Some(wrap_sp(fallback_spid, &fallback_paras))
    } else {
        None
    };

    RenderedNode {
        element_id: element_id.to_string(),
        group_id: group_id.map(str::to_string),
        spid,
        box_emu: (x, y, cx, cy),
        choice_xml,
        fallback_xml,
        has_math,
        is_groupable: true,
    }
}

pub fn build_display_math_node(
    spid: u32,
    fallback_spid: u32,
    element_id: &str,
    group_id: Option<&str>,
    name: &str,
    rect: &BoundingBox,
    mathml: &str,
    latex: Option<&str>,
    font_size_px: f64,
    color: &RgbaColor,
    align: TextAlign,
    scale: &SlideScaleContext,
) -> RenderedNode {
    let (x, y, cx, cy) = rect_to_emu(rect, scale);
    let font_pt = scale.px_to_pt(font_size_px).max(11.0);
    let escaped_name = escape_xml(name);
    let xfrm = build_xfrm_xml(x, y, cx, cy, None);

    let wrap_sp = |id: u32, paras: &str| {
        format!(
            r#"<p:sp><p:nvSpPr><p:cNvPr id="{id}" name="{escaped_name}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr>{xfrm}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="0" tIns="0" rIns="0" bIns="0" rtlCol="0" anchor="ctr"/><a:lstStyle/>{paras}</p:txBody></p:sp>"#
        )
    };

    if let Some(compiled) = compile_mathml_to_display_omml(
        mathml,
        &MathOmmlOptions {
            font_size_pt: font_pt,
            color: color.clone(),
            align,
        },
    ) {
        return RenderedNode {
            element_id: element_id.to_string(),
            group_id: group_id.map(str::to_string),
            spid,
            box_emu: (x, y, cx, cy),
            choice_xml: wrap_sp(spid, &compiled.omml_paragraph_xml),
            fallback_xml: Some(wrap_sp(fallback_spid, &compiled.fallback_paragraph_xml)),
            has_math: true,
            is_groupable: true,
        };
    }

    // Fallback plain text if MathML fails to parse
    let text = latex.unwrap_or("Formula");
    let sz = (font_pt * 100.0).round() as i64;
    let p = format!(
        r#"<a:p><a:pPr algn="{}"/><a:r><a:rPr lang="en-US" sz="{sz}" i="1" dirty="0">{}<a:latin typeface="Cambria Math"/></a:rPr><a:t>{}</a:t></a:r><a:endParaRPr lang="en-US" sz="{sz}" dirty="0"/></a:p>"#,
        align_to_ooxml(align),
        build_solid_fill_xml(color),
        escape_xml(text)
    );
    RenderedNode {
        element_id: element_id.to_string(),
        group_id: group_id.map(str::to_string),
        spid,
        box_emu: (x, y, cx, cy),
        choice_xml: wrap_sp(spid, &p),
        fallback_xml: None,
        has_math: false,
        is_groupable: true,
    }
}
