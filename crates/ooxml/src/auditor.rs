use std::collections::HashSet;
use std::io::{Cursor, Read};
use quick_xml::events::Event;
use quick_xml::Reader;
use serde::{Deserialize, Serialize};
use slidecraft_ir::{DeckIR, SlideBackground, SlideElementIR};
use zip::ZipArchive;

use crate::compiler::OoxmlError;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlideAuditReport {
    pub slide_number: usize,
    pub title: String,
    pub background_mode: String,
    pub native_shapes: usize,
    pub native_text_boxes: usize,
    pub gradient_text_runs: usize,
    pub hybrid_shells: usize,
    pub vector_svgs: usize,
    pub native_math_equations: usize,
    pub native_tables: usize,
    pub native_charts: usize,
    pub composite_groups: usize,
    pub entrance_animations: usize,
    pub morph_anchors: usize,
    pub has_morph_transition: bool,
    pub duplicate_sp_ids: Vec<String>,
    pub dangling_rel_ids: Vec<String>,
    pub text_overlap_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckAuditReport {
    pub slide_count: usize,
    pub total_source_chars: usize,
    pub total_editable_pptx_chars: usize,
    pub native_editable_char_rate_pct: f64,
    pub valid_ooxml_structure: bool,
    pub issues: Vec<String>,
    pub slides: Vec<SlideAuditReport>,
}

fn normalize_chars(s: &str) -> usize {
    s.chars()
        .filter(|c| !c.is_whitespace() && !matches!(c, '\u{200B}' | '\u{FEFF}' | '\u{2009}'))
        .count()
}

fn read_zip_string(archive: &mut ZipArchive<Cursor<&[u8]>>, path: &str) -> Option<String> {
    let mut file = archive.by_name(path).ok()?;
    let mut s = String::new();
    file.read_to_string(&mut s).ok()?;
    Some(s)
}

fn zip_has_entry(archive: &mut ZipArchive<Cursor<&[u8]>>, path: &str) -> bool {
    archive.by_name(path).is_ok()
}

/// Strictly audits the generated `.pptx` archive using `quick-xml`:
/// verifies zero duplicate `cNvPr/@id`, zero dangling `r:embed`/`r:id`, zero `<mc:AlternateContent>`
/// inside `<a:p>`, zero duplicate `<a:pPr>` inside `<a:p>`, every `<a14:m>` wrapping `<m:oMathPara>`,
/// and computes editable character fidelity & element metrics.
pub fn audit_compiled_pptx(deck: &DeckIR, pptx_bytes: &[u8]) -> Result<DeckAuditReport, OoxmlError> {
    let mut archive = ZipArchive::new(Cursor::new(pptx_bytes))?;
    let mut issues: Vec<String> = Vec::new();
    let mut slide_reports: Vec<SlideAuditReport> = Vec::new();
    let mut total_source_chars: usize = 0;
    let mut total_editable_pptx_chars: usize = 0;

    if !zip_has_entry(&mut archive, "[Content_Types].xml") {
        issues.push("Missing [Content_Types].xml".to_string());
    }
    if !zip_has_entry(&mut archive, "ppt/presentation.xml") {
        issues.push("Missing ppt/presentation.xml".to_string());
    }

    for (idx, slide_ir) in deck.slides.iter().enumerate() {
        let slide_num = idx + 1;
        let slide_xml_path = format!("ppt/slides/slide{slide_num}.xml");
        let rels_xml_path = format!("ppt/slides/_rels/slide{slide_num}.xml.rels");

        for el in &slide_ir.elements {
            match el {
                SlideElementIR::Text { runs, .. } => {
                    let s: String = runs.iter().map(|r| r.text.as_str()).collect();
                    total_source_chars += normalize_chars(&s);
                }
                SlideElementIR::Table { rows, .. } => {
                    for row in rows {
                        for cell in row {
                            let s: String = cell.runs.iter().map(|r| r.text.as_str()).collect();
                            total_source_chars += normalize_chars(&s);
                        }
                    }
                }
                SlideElementIR::Math { mathml, .. } => {
                    let txt = slidecraft_omml::mathml_to_readable_unicode(mathml);
                    total_source_chars += normalize_chars(&txt).max(1);
                }
                _ => {}
            }
        }

        let Some(slide_xml) = read_zip_string(&mut archive, &slide_xml_path) else {
            issues.push(format!("Missing {slide_xml_path}"));
            continue;
        };
        let Some(rels_xml) = read_zip_string(&mut archive, &rels_xml_path) else {
            issues.push(format!("Missing {rels_xml_path}"));
            continue;
        };

        // Parse rels & verify targets exist in ZIP
        let mut valid_rids = HashSet::new();
        let mut r_reader = Reader::from_str(&rels_xml);
        loop {
            match r_reader.read_event() {
                Ok(Event::Start(e)) | Ok(Event::Empty(e)) => {
                    if e.name().as_ref() == b"Relationship" {
                        let mut id = String::new();
                        let mut target = String::new();
                        for attr in e.attributes().flatten() {
                            let k = attr.key.as_ref();
                            let v = String::from_utf8_lossy(&attr.value).into_owned();
                            if k == b"Id" {
                                id = v;
                            } else if k == b"Target" {
                                target = v;
                            }
                        }
                        if !id.is_empty() {
                            valid_rids.insert(id);
                        }
                        if !target.is_empty() && !target.starts_with("http") {
                            let norm = if let Some(rest) = target.strip_prefix('/') {
                                rest.to_string()
                            } else if let Some(rest) = target.strip_prefix("../") {
                                format!("ppt/{rest}")
                            } else {
                                format!("ppt/slides/{target}")
                            };
                            if !zip_has_entry(&mut archive, &norm) {
                                issues.push(format!("Slide {slide_num}: missing rel target {norm}"));
                            }
                        }
                    }
                }
                Ok(Event::Eof) => break,
                Err(err) => {
                    issues.push(format!("Slide {slide_num} rels XML parse error: {err}"));
                    break;
                }
                _ => {}
            }
        }

        // Single-pass SAX audit on slide XML
        let mut seen_ids = HashSet::new();
        let mut duplicate_sp_ids = Vec::new();
        let mut dangling_rel_ids = Vec::new();
        let mut morph_anchors = 0usize;
        let mut native_shapes = 0usize;
        let mut native_text_boxes = 0usize;
        let mut gradient_text_runs = 0usize;
        let mut vector_svgs = 0usize;
        let mut native_math_equations = 0usize;
        let mut native_tables = 0usize;
        let mut native_charts = 0usize;
        let mut composite_groups = 0usize;
        let mut entrance_animations = 0usize;
        let mut has_morph_transition = false;

        let mut stack: Vec<String> = Vec::new();
        let mut in_fallback_depth: usize = 0;
        let mut p_ppr_counts: Vec<usize> = Vec::new();
        let mut sp_has_tx_stack: Vec<bool> = Vec::new();

        let mut reader = Reader::from_str(&slide_xml);
        loop {
            match reader.read_event() {
                Ok(Event::Start(e)) => {
                    let tag = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                    if tag == "mc:Fallback" {
                        in_fallback_depth += 1;
                    }
                    if tag == "mc:AlternateContent" && stack.iter().any(|t| t == "a:p") {
                        issues.push(format!(
                            "Slide {slide_num}: illegal <mc:AlternateContent> nested inside <a:p>"
                        ));
                    }
                    if tag == "a:p" {
                        p_ppr_counts.push(0);
                    }
                    if tag == "a:pPr" {
                        if let Some(cnt) = p_ppr_counts.last_mut() {
                            *cnt += 1;
                            if *cnt > 1 {
                                issues.push(format!(
                                    "Slide {slide_num}: duplicate <a:pPr> inside <a:p>"
                                ));
                            }
                        }
                    }
                    if tag == "m:oMath" && stack.last().map(String::as_str) == Some("a14:m") {
                        issues.push(format!(
                            "Slide {slide_num}: <a14:m> contains bare <m:oMath> without <m:oMathPara>"
                        ));
                    }

                    audit_attrs(
                        &tag,
                        &e,
                        in_fallback_depth > 0,
                        &valid_rids,
                        &mut seen_ids,
                        &mut duplicate_sp_ids,
                        &mut dangling_rel_ids,
                        &mut morph_anchors,
                        &mut entrance_animations,
                        &mut total_editable_pptx_chars,
                    );

                    if in_fallback_depth == 0 {
                        match tag.as_str() {
                            "p:sp" => sp_has_tx_stack.push(false),
                            "p:txBody" => {
                                if let Some(last) = sp_has_tx_stack.last_mut() {
                                    *last = true;
                                }
                            }
                            "a:gradFill" if stack.last().map(String::as_str) == Some("a:rPr") => {
                                gradient_text_runs += 1;
                            }
                            "m:oMath" => native_math_equations += 1,
                            "a:tbl" => native_tables += 1,
                            "c:chart" => native_charts += 1,
                            "p:grpSp" => composite_groups += 1,
                            "asvg:svgBlip" => vector_svgs += 1,
                            "p159:morph" => has_morph_transition = true,
                            _ => {}
                        }
                    }
                    stack.push(tag);
                }
                Ok(Event::Empty(e)) => {
                    let tag = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                    if tag == "a:pPr" {
                        if let Some(cnt) = p_ppr_counts.last_mut() {
                            *cnt += 1;
                            if *cnt > 1 {
                                issues.push(format!(
                                    "Slide {slide_num}: duplicate <a:pPr> inside <a:p>"
                                ));
                            }
                        }
                    }
                    audit_attrs(
                        &tag,
                        &e,
                        in_fallback_depth > 0,
                        &valid_rids,
                        &mut seen_ids,
                        &mut duplicate_sp_ids,
                        &mut dangling_rel_ids,
                        &mut morph_anchors,
                        &mut entrance_animations,
                        &mut total_editable_pptx_chars,
                    );
                    if in_fallback_depth == 0 {
                        match tag.as_str() {
                            "c:chart" => native_charts += 1,
                            "asvg:svgBlip" => vector_svgs += 1,
                            "p159:morph" => has_morph_transition = true,
                            _ => {}
                        }
                    }
                }
                Ok(Event::Text(e)) => {
                    if in_fallback_depth == 0 {
                        if let Some(parent) = stack.last() {
                            if parent == "a:t" || parent == "m:t" {
                                if let Ok(txt) = e.unescape() {
                                    total_editable_pptx_chars += normalize_chars(&txt);
                                }
                            }
                        }
                    }
                }
                Ok(Event::End(e)) => {
                    let tag = String::from_utf8_lossy(e.name().as_ref()).into_owned();
                    if tag == "a:p" {
                        p_ppr_counts.pop();
                    }
                    if in_fallback_depth == 0 && tag == "p:sp" {
                        if let Some(has_tx) = sp_has_tx_stack.pop() {
                            if has_tx {
                                native_text_boxes += 1;
                            } else {
                                native_shapes += 1;
                            }
                        }
                    }
                    if tag == "mc:Fallback" {
                        in_fallback_depth = in_fallback_depth.saturating_sub(1);
                    }
                    stack.pop();
                }
                Ok(Event::Eof) => break,
                Err(err) => {
                    issues.push(format!("Slide {slide_num} XML parse error: {err}"));
                    break;
                }
                _ => {}
            }
        }

        if !duplicate_sp_ids.is_empty() {
            issues.push(format!(
                "Slide {slide_num}: duplicate cNvPr IDs [{}]",
                duplicate_sp_ids.join(", ")
            ));
        }
        if !dangling_rel_ids.is_empty() {
            issues.push(format!(
                "Slide {slide_num}: dangling relationship IDs [{}]",
                dangling_rel_ids.join(", ")
            ));
        }

        let hybrid_shells = slide_ir
            .elements
            .iter()
            .filter(|e| matches!(e, SlideElementIR::HybridShell { .. }))
            .count();

        let bg_mode = match &slide_ir.background {
            SlideBackground::Solid { .. } => "solid",
            SlideBackground::LinearGradient { .. } => "linear-gradient",
            SlideBackground::RasterBackdrop { .. } => "raster-backdrop",
        };

        slide_reports.push(SlideAuditReport {
            slide_number: slide_num,
            title: slide_ir.title.clone(),
            background_mode: bg_mode.to_string(),
            native_shapes,
            native_text_boxes,
            gradient_text_runs,
            hybrid_shells,
            vector_svgs,
            native_math_equations,
            native_tables,
            native_charts,
            composite_groups,
            entrance_animations,
            morph_anchors,
            has_morph_transition,
            duplicate_sp_ids,
            dangling_rel_ids,
            text_overlap_count: 0,
        });
    }

    let rate = if total_source_chars == 0 {
        100.0
    } else {
        ((total_editable_pptx_chars as f64 / total_source_chars as f64) * 100.0)
            .min(100.0)
    };

    Ok(DeckAuditReport {
        slide_count: deck.slides.len(),
        total_source_chars,
        total_editable_pptx_chars,
        native_editable_char_rate_pct: (rate * 10.0).round() / 10.0,
        valid_ooxml_structure: issues.is_empty(),
        issues,
        slides: slide_reports,
    })
}

#[allow(clippy::too_many_arguments)]
fn audit_attrs(
    tag: &str,
    e: &quick_xml::events::BytesStart<'_>,
    in_fallback: bool,
    valid_rids: &HashSet<String>,
    seen_ids: &mut HashSet<String>,
    duplicate_sp_ids: &mut Vec<String>,
    dangling_rel_ids: &mut Vec<String>,
    morph_anchors: &mut usize,
    entrance_animations: &mut usize,
    total_editable_pptx_chars: &mut usize,
) {
    for attr in e.attributes().flatten() {
        let k = String::from_utf8_lossy(attr.key.as_ref());
        let v = String::from_utf8_lossy(&attr.value);
        if tag == "p:cNvPr" {
            if k == "id" {
                let id_s = v.into_owned();
                if !seen_ids.insert(id_s.clone()) {
                    duplicate_sp_ids.push(id_s);
                }
            } else if k == "name" && !in_fallback && v.starts_with("!!") {
                *morph_anchors += 1;
            }
        } else if (k == "r:embed" || k == "r:id") && !valid_rids.contains(v.as_ref()) {
            dangling_rel_ids.push(v.into_owned());
        } else if tag == "p:cTn" && k == "presetClass" && v == "entr" && !in_fallback {
            *entrance_animations += 1;
        } else if !in_fallback
            && matches!(tag, "m:chr" | "m:begChr" | "m:endChr")
            && (k == "m:val" || k == "val")
        {
            *total_editable_pptx_chars += normalize_chars(&v);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::compiler::{compile_deck_to_pptx, CompileOptions};
    use slidecraft_ir::*;

    #[test]
    fn compiles_and_audits_full_featured_deck_with_zero_schema_issues() {
        let png_1x1 = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
        let deck = DeckIR {
            source_path: "synthetic.html".into(),
            width_px: 1920.0,
            height_px: 1080.0,
            slides: vec![SlideIR {
                index: 0,
                title: "Pure Rust OOXML Stress Slide".into(),
                width_px: 1920.0,
                height_px: 1080.0,
                background: SlideBackground::Solid {
                    color: RgbaColor::opaque("0F172A"),
                },
                elements: vec![
                    SlideElementIR::Text {
                        base: ElementBase {
                            id: "t1".into(),
                            rect: BoundingBox { x: 80.0, y: 60.0, width: 1200.0, height: 80.0 },
                            z_index: 1,
                            group_id: None,
                            morph_id: Some("hero".into()),
                            animation: Some(AnimationStepIR {
                                target_element_id: "t1".into(),
                                effect: AnimationEffect::Fly,
                                direction: Some(AnimationDirection::FromBottom),
                                duration_ms: 500,
                                delay_ms: 100,
                                trigger: AnimationTrigger::WithPrev,
                            }),
                            source_tag: Some("p".into()),
                            debug_label: None,
                        },
                        raw_rect: BoundingBox { x: 80.0, y: 60.0, width: 1200.0, height: 80.0 },
                        runs: vec![
                            TextRunIR {
                                text: "给定输入 ".into(),
                                font_family: "PingFang SC".into(),
                                font_size_px: 28.0,
                                font_weight: 600,
                                bold: true,
                                italic: false,
                                underline: false,
                                strike: false,
                                superscript: None,
                                subscript: None,
                                color: RgbaColor::opaque("F8FAFC"),
                                letter_spacing_px: None,
                                gradient_fill: None,
                                glow_or_shadow: None,
                                inline_math: None,
                                is_code: None,
                                break_line_after: None,
                            },
                            TextRunIR {
                                text: "x ∈ ℝᵈ".into(),
                                font_family: "Cambria Math".into(),
                                font_size_px: 28.0,
                                font_weight: 400,
                                bold: false,
                                italic: true,
                                underline: false,
                                strike: false,
                                superscript: None,
                                subscript: None,
                                color: RgbaColor::opaque("38BDF8"),
                                letter_spacing_px: None,
                                gradient_fill: None,
                                glow_or_shadow: None,
                                inline_math: Some(InlineMathIR {
                                    mathml: r#"<math xmlns="http://www.w3.org/1998/Math/MathML"><mrow><mi>x</mi><mo>∈</mo><msup><mi mathvariant="double-struck">R</mi><mi>d</mi></msup></mrow></math>"#.into(),
                                    latex: Some(r"x \in \mathbb{R}^d".into()),
                                    fallback_text: "x ∈ ℝᵈ".into(),
                                }),
                                is_code: None,
                                break_line_after: None,
                            },
                        ],
                        align: TextAlign::Left,
                        valign: VerticalAlign::Middle,
                        line_height_px: 38.0,
                        measured_line_count: 1,
                        is_code_block: None,
                        preserve_indent: None,
                    },
                    SlideElementIR::Table {
                        base: ElementBase {
                            id: "tbl1".into(),
                            rect: BoundingBox { x: 80.0, y: 200.0, width: 800.0, height: 220.0 },
                            z_index: 2,
                            group_id: None,
                            morph_id: None,
                            animation: None,
                            source_tag: Some("table".into()),
                            debug_label: None,
                        },
                        col_widths_px: vec![260.0, 270.0, 270.0],
                        row_heights_px: vec![60.0, 60.0],
                        rows: vec![
                            vec![
                                TableCellIR {
                                    runs: vec![TextRunIR {
                                        text: "指标".into(),
                                        font_family: "PingFang SC".into(),
                                        font_size_px: 18.0,
                                        font_weight: 700,
                                        bold: true,
                                        italic: false,
                                        underline: false,
                                        strike: false,
                                        superscript: None,
                                        subscript: None,
                                        color: RgbaColor::opaque("FFFFFF"),
                                        letter_spacing_px: None,
                                        gradient_fill: None,
                                        glow_or_shadow: None,
                                        inline_math: None,
                                        is_code: None,
                                        break_line_after: None,
                                    }],
                                    align: TextAlign::Center,
                                    valign: VerticalAlign::Middle,
                                    fill: Some(SolidFill { color: RgbaColor::new("38BDF8", 0.25) }),
                                    border_top: None,
                                    border_bottom: None,
                                    border_left: None,
                                    border_right: None,
                                    padding_px: CellPaddingPx { top: 8.0, right: 10.0, bottom: 8.0, left: 10.0 },
                                    col_span: Some(1),
                                    row_span: Some(2),
                                },
                                TableCellIR {
                                    runs: vec![TextRunIR {
                                        text: "对比结果".into(),
                                        font_family: "PingFang SC".into(),
                                        font_size_px: 18.0,
                                        font_weight: 700,
                                        bold: true,
                                        italic: false,
                                        underline: false,
                                        strike: false,
                                        superscript: None,
                                        subscript: None,
                                        color: RgbaColor::opaque("FFFFFF"),
                                        letter_spacing_px: None,
                                        gradient_fill: None,
                                        glow_or_shadow: None,
                                        inline_math: None,
                                        is_code: None,
                                        break_line_after: None,
                                    }],
                                    align: TextAlign::Center,
                                    valign: VerticalAlign::Middle,
                                    fill: Some(SolidFill { color: RgbaColor::new("38BDF8", 0.25) }),
                                    border_top: None,
                                    border_bottom: None,
                                    border_left: None,
                                    border_right: None,
                                    padding_px: CellPaddingPx { top: 8.0, right: 10.0, bottom: 8.0, left: 10.0 },
                                    col_span: Some(2),
                                    row_span: Some(1),
                                },
                            ],
                            vec![
                                TableCellIR {
                                    runs: vec![TextRunIR {
                                        text: "94.2%".into(),
                                        font_family: "Arial".into(),
                                        font_size_px: 16.0,
                                        font_weight: 400,
                                        bold: false,
                                        italic: false,
                                        underline: false,
                                        strike: false,
                                        superscript: None,
                                        subscript: None,
                                        color: RgbaColor::opaque("E2E8F0"),
                                        letter_spacing_px: None,
                                        gradient_fill: None,
                                        glow_or_shadow: None,
                                        inline_math: None,
                                        is_code: None,
                                        break_line_after: None,
                                    }],
                                    align: TextAlign::Center,
                                    valign: VerticalAlign::Middle,
                                    fill: None,
                                    border_top: None,
                                    border_bottom: None,
                                    border_left: None,
                                    border_right: None,
                                    padding_px: CellPaddingPx { top: 6.0, right: 8.0, bottom: 6.0, left: 8.0 },
                                    col_span: None,
                                    row_span: None,
                                },
                                TableCellIR {
                                    runs: vec![TextRunIR {
                                        text: "98.9%".into(),
                                        font_family: "Arial".into(),
                                        font_size_px: 16.0,
                                        font_weight: 700,
                                        bold: true,
                                        italic: false,
                                        underline: false,
                                        strike: false,
                                        superscript: None,
                                        subscript: None,
                                        color: RgbaColor::opaque("10B981"),
                                        letter_spacing_px: None,
                                        gradient_fill: None,
                                        glow_or_shadow: None,
                                        inline_math: None,
                                        is_code: None,
                                        break_line_after: None,
                                    }],
                                    align: TextAlign::Center,
                                    valign: VerticalAlign::Middle,
                                    fill: None,
                                    border_top: None,
                                    border_bottom: None,
                                    border_left: None,
                                    border_right: None,
                                    padding_px: CellPaddingPx { top: 6.0, right: 8.0, bottom: 6.0, left: 8.0 },
                                    col_span: None,
                                    row_span: None,
                                },
                            ],
                        ],
                    },
                    SlideElementIR::Chart {
                        base: ElementBase {
                            id: "ch1".into(),
                            rect: BoundingBox { x: 960.0, y: 200.0, width: 840.0, height: 480.0 },
                            z_index: 3,
                            group_id: None,
                            morph_id: None,
                            animation: None,
                            source_tag: Some("div".into()),
                            debug_label: None,
                        },
                        chart_type: ChartKind::Combo,
                        title: Some("季度增长趋势".into()),
                        categories: vec!["Q1".into(), "Q2".into(), "Q3".into(), "Q4".into()],
                        series: vec![
                            ChartSeriesIR {
                                name: "转化量".into(),
                                series_type: ChartSeriesType::Bar,
                                data: vec![42.0, 78.0, 136.0, 245.0],
                                color_hex: Some("38BDF8".into()),
                            },
                            ChartSeriesIR {
                                name: "满意度".into(),
                                series_type: ChartSeriesType::Line,
                                data: vec![91.0, 95.0, 98.0, 99.4],
                                color_hex: Some("8B5CF6".into()),
                            },
                        ],
                        show_legend: true,
                        palette_hex: vec!["38BDF8".into(), "8B5CF6".into()],
                    },
                    SlideElementIR::Svg {
                        base: ElementBase {
                            id: "svg1".into(),
                            rect: BoundingBox { x: 80.0, y: 500.0, width: 120.0, height: 120.0 },
                            z_index: 4,
                            group_id: None,
                            morph_id: None,
                            animation: None,
                            source_tag: Some("svg".into()),
                            debug_label: None,
                        },
                        svg_markup: r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#38bdf8"/></svg>"##.into(),
                        png_fallback_data_url: png_1x1.into(),
                        opacity: Some(0.4),
                        rotation_deg: None,
                    },
                ],
                groups: vec![],
                animations: vec![AnimationStepIR {
                    target_element_id: "t1".into(),
                    effect: AnimationEffect::Fly,
                    direction: Some(AnimationDirection::FromBottom),
                    duration_ms: 500,
                    delay_ms: 100,
                    trigger: AnimationTrigger::WithPrev,
                }],
                transition: SlideTransitionType::Morph,
                reference_screenshot_data_url: None,
            }],
        };

        let pptx = compile_deck_to_pptx(&deck, &CompileOptions::default()).unwrap();
        let audit = audit_compiled_pptx(&deck, &pptx).unwrap();
        assert!(audit.valid_ooxml_structure, "Issues: {:?}", audit.issues);
        assert_eq!(audit.slide_count, 1);
        assert_eq!(audit.slides[0].native_tables, 1);
        assert_eq!(audit.slides[0].native_charts, 1);
        assert_eq!(audit.slides[0].native_math_equations, 1);
        assert_eq!(audit.slides[0].vector_svgs, 1);
        assert_eq!(audit.slides[0].entrance_animations, 1);
        assert_eq!(audit.slides[0].morph_anchors, 1);
        assert!(audit.slides[0].has_morph_transition);
        assert!(audit.native_editable_char_rate_pct >= 99.0);
    }
}
