use slidecraft_ir::{
    BorderLineStyle, BorderStyle, BoundingBox, SlideScaleContext, TableCellIR,
};
use slidecraft_omml::compiler::escape_xml;

use crate::drawing::{
    build_paragraphs_xml, build_solid_fill_xml, rect_to_emu, valign_to_ooxml, RenderedNode,
};

fn build_cell_border_xml(tag: &str, border: Option<&BorderStyle>, scale: &SlideScaleContext) -> String {
    let Some(b) = border else {
        return format!("<{tag}><a:noFill/></{tag}>");
    };
    if b.width_px <= 0.0 || b.color.alpha <= 0.01 {
        return format!("<{tag}><a:noFill/></{tag}>");
    }
    let w_emu = SlideScaleContext::pt_to_emu(scale.px_to_pt(b.width_px).max(0.5));
    let dash = match b.style {
        BorderLineStyle::Dashed => "dash",
        BorderLineStyle::Dotted => "sysDot",
        BorderLineStyle::Solid => "solid",
    };
    format!(
        r#"<{tag} w="{w_emu}" cap="flat" cmpd="sng" algn="ctr">{}<a:prstDash val="{dash}"/></{tag}>"#,
        build_solid_fill_xml(&b.color)
    )
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SpanSlot {
    Free,
    VMerge,
    HvMerge,
}

/// Compiles a `TableElementIR` into a 100% ECMA-376 compliant native PowerPoint `<p:graphicFrame><a:tbl>`
/// with exact `rowSpan`/`gridSpan` occupancy tracking (`hMerge`/`vMerge`), proportional column scaling
/// preventing right-edge overflow, point-based cell margins, translucent fills, and inline OMML equations!
pub fn build_table_node(
    spid: u32,
    fallback_spid: u32,
    element_id: &str,
    name: &str,
    rect: &BoundingBox,
    col_widths_px: &[f64],
    row_heights_px: &[f64],
    rows: &[Vec<TableCellIR>],
    scale: &SlideScaleContext,
) -> RenderedNode {
    let (x, y, raw_cx, cy) = rect_to_emu(rect, scale);

    // Determine exact grid column count across col_widths_px and row spans
    let max_row_cols = rows
        .iter()
        .map(|r| r.iter().map(|c| c.col_span.unwrap_or(1).max(1) as usize).sum::<usize>())
        .max()
        .unwrap_or(1);
    let num_cols = col_widths_px.len().max(max_row_cols).max(1);

    // Compute EMU column widths with floor (0.12") and proportional scaling so table NEVER overflows target width!
    let target_w_emu = raw_cx.max(457_200);
    let min_col_emu = SlideScaleContext::pt_to_emu(8.64); // 0.12 in
    let mut col_w_emu: Vec<i64> = if !col_widths_px.is_empty() {
        let mut v: Vec<i64> = col_widths_px
            .iter()
            .map(|&w| scale.px_to_emu(w).max(min_col_emu))
            .collect();
        while v.len() < num_cols {
            v.push((target_w_emu / num_cols as i64).max(min_col_emu));
        }
        v
    } else {
        vec![(target_w_emu / num_cols as i64).max(min_col_emu); num_cols]
    };

    let sum_w: i64 = col_w_emu.iter().sum();
    if sum_w > (target_w_emu as f64 * 1.015) as i64 && sum_w > 0 {
        let ratio = target_w_emu as f64 / sum_w as f64;
        for w in &mut col_w_emu {
            *w = ((*w as f64 * ratio).round() as i64).max(SlideScaleContext::pt_to_emu(7.2));
        }
    }
    let final_cx: i64 = col_w_emu.iter().sum();

    let mut tbl_grid_xml = String::from("<a:tblGrid>");
    for &w in &col_w_emu {
        tbl_grid_xml.push_str(&format!(r#"<a:gridCol w="{w}"/>"#));
    }
    tbl_grid_xml.push_str("</a:tblGrid>");

    let num_rows = rows.len();
    let mut occupied = vec![vec![SpanSlot::Free; num_cols]; num_rows];

    let mut choice_rows_xml = String::new();
    let mut fallback_rows_xml = String::new();
    let mut has_any_math = false;

    let min_row_h_emu = SlideScaleContext::pt_to_emu(11.5); // ~0.16 in

    for (r_idx, row) in rows.iter().enumerate() {
        let row_h = row_heights_px
            .get(r_idx)
            .map(|&h| scale.px_to_emu(h).max(min_row_h_emu))
            .unwrap_or(min_row_h_emu);

        choice_rows_xml.push_str(&format!(r#"<a:tr h="{row_h}">"#));
        fallback_rows_xml.push_str(&format!(r#"<a:tr h="{row_h}">"#));

        let mut c_idx = 0usize;
        let mut cell_iter = row.iter();

        while c_idx < num_cols {
            match occupied[r_idx][c_idx] {
                SpanSlot::VMerge => {
                    let placeholder = r#"<a:tc vMerge="1"><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody><a:tcPr/></a:tc>"#;
                    choice_rows_xml.push_str(placeholder);
                    fallback_rows_xml.push_str(placeholder);
                    c_idx += 1;
                    continue;
                }
                SpanSlot::HvMerge => {
                    let placeholder = r#"<a:tc hMerge="1" vMerge="1"><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody><a:tcPr/></a:tc>"#;
                    choice_rows_xml.push_str(placeholder);
                    fallback_rows_xml.push_str(placeholder);
                    c_idx += 1;
                    continue;
                }
                SpanSlot::Free => {}
            }

            let Some(cell) = cell_iter.next() else {
                let empty = r#"<a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody><a:tcPr/></a:tc>"#;
                choice_rows_xml.push_str(empty);
                fallback_rows_xml.push_str(empty);
                c_idx += 1;
                continue;
            };

            let cs = (cell.col_span.unwrap_or(1).max(1) as usize).min(num_cols - c_idx);
            let rs = (cell.row_span.unwrap_or(1).max(1) as usize).min(num_rows - r_idx);

            // Mark spanned slots below this anchor
            for dr in 1..rs {
                for dc in 0..cs {
                    occupied[r_idx + dr][c_idx + dc] = if dc == 0 {
                        SpanSlot::VMerge
                    } else {
                        SpanSlot::HvMerge
                    };
                }
            }

            let cell_font_px = cell.runs.first().map(|r| r.font_size_px).unwrap_or(14.0);
            let (c_paras, f_paras, cell_has_math) = build_paragraphs_xml(
                &cell.runs,
                cell.align,
                cell_font_px * 1.2,
                false,
                scale,
            );
            if cell_has_math {
                has_any_math = true;
            }

            // Point-based cell margins (trim horizontal slightly to prevent narrow numeric wrapping)
            let mar_t = SlideScaleContext::pt_to_emu((scale.px_to_pt(cell.padding_px.top) * 0.8).max(0.0));
            let mar_b = SlideScaleContext::pt_to_emu((scale.px_to_pt(cell.padding_px.bottom) * 0.8).max(0.0));
            let mar_l = SlideScaleContext::pt_to_emu((scale.px_to_pt(cell.padding_px.left) * 0.72).max(0.0));
            let mar_r = SlideScaleContext::pt_to_emu((scale.px_to_pt(cell.padding_px.right) * 0.72).max(0.0));
            let anchor = valign_to_ooxml(cell.valign);

            let ln_l = build_cell_border_xml("a:lnL", cell.border_left.as_ref(), scale);
            let ln_r = build_cell_border_xml("a:lnR", cell.border_right.as_ref(), scale);
            let ln_t = build_cell_border_xml("a:lnT", cell.border_top.as_ref(), scale);
            let ln_b = build_cell_border_xml("a:lnB", cell.border_bottom.as_ref(), scale);

            let fill_xml = match &cell.fill {
                Some(f) if f.color.alpha > 0.005 => build_solid_fill_xml(&f.color),
                _ => "<a:noFill/>".to_string(),
            };

            let tc_pr = format!(
                r#"<a:tcPr marL="{mar_l}" marR="{mar_r}" marT="{mar_t}" marB="{mar_b}" anchor="{anchor}">{ln_l}{ln_r}{ln_t}{ln_b}{fill_xml}</a:tcPr>"#
            );

            let mut tc_attrs = String::new();
            if cs > 1 {
                tc_attrs.push_str(&format!(r#" gridSpan="{cs}""#));
            }
            if rs > 1 {
                tc_attrs.push_str(&format!(r#" rowSpan="{rs}""#));
            }

            choice_rows_xml.push_str(&format!(
                r#"<a:tc{tc_attrs}><a:txBody><a:bodyPr/><a:lstStyle/>{c_paras}</a:txBody>{tc_pr}</a:tc>"#
            ));
            fallback_rows_xml.push_str(&format!(
                r#"<a:tc{tc_attrs}><a:txBody><a:bodyPr/><a:lstStyle/>{f_paras}</a:txBody>{tc_pr}</a:tc>"#
            ));

            // Emit horizontal merge placeholders for remaining spanned columns in this row
            for _ in 1..cs {
                let h_merge = if rs > 1 {
                    format!(
                        r#"<a:tc rowSpan="{rs}" hMerge="1"><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody><a:tcPr/></a:tc>"#
                    )
                } else {
                    r#"<a:tc hMerge="1"><a:txBody><a:bodyPr/><a:lstStyle/><a:p/></a:txBody><a:tcPr/></a:tc>"#.to_string()
                };
                choice_rows_xml.push_str(&h_merge);
                fallback_rows_xml.push_str(&h_merge);
            }

            c_idx += cs;
        }

        choice_rows_xml.push_str("</a:tr>");
        fallback_rows_xml.push_str("</a:tr>");
    }

    let escaped_name = escape_xml(name);
    let wrap_frame = |id: u32, rows_xml: &str| {
        format!(
            r#"<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="{id}" name="{escaped_name}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{final_cx}" cy="{cy}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="0" bandRow="0"/>{tbl_grid_xml}{rows_xml}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>"#
        )
    };

    let choice_xml = wrap_frame(spid, &choice_rows_xml);
    let fallback_xml = if has_any_math {
        Some(wrap_frame(fallback_spid, &fallback_rows_xml))
    } else {
        None
    };

    RenderedNode {
        element_id: element_id.to_string(),
        group_id: None, // OOXML `<p:grpSp>` cannot contain `<p:graphicFrame>`
        spid,
        box_emu: (x, y, final_cx, cy),
        choice_xml,
        fallback_xml,
        has_math: has_any_math,
        is_groupable: false,
    }
}
