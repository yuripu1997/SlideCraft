use std::io::{Cursor, Write};
use slidecraft_ir::{BoundingBox, ChartKind, ChartSeriesIR, ChartSeriesType, SlideScaleContext};
use slidecraft_omml::compiler::escape_xml;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::drawing::{rect_to_emu, RenderedNode};

const DEFAULT_PALETTE: [&str; 6] = ["38BDF8", "8B5CF6", "10B981", "F59E0B", "EC4899", "06B6D4"];

pub struct CompiledChartPart {
    pub chart_index: usize,
    pub chart_xml: String,
    pub chart_rels_xml: String,
    pub xlsx_bytes: Vec<u8>,
}

fn excel_col_letter(mut col_1based: usize) -> String {
    let mut s = String::new();
    while col_1based > 0 {
        let rem = (col_1based - 1) % 26;
        s.insert(0, (b'A' + rem as u8) as char);
        col_1based = (col_1based - 1) / 26;
    }
    s
}

/// Builds a minimal, 100% ECMA-376 valid `.xlsx` workbook in memory so double-clicking
/// any native chart in Microsoft PowerPoint or WPS opens Excel data editing seamlessly!
fn build_embedded_xlsx(categories: &[String], series: &[ChartSeriesIR]) -> Vec<u8> {
    let mut sheet_rows = String::new();

    // Header row (row 1): A1 empty, B1.. = series names
    sheet_rows.push_str(r#"<row r="1"><c r="A1" t="inlineStr"><is><t> </t></is></c>"#);
    for (s_idx, ser) in series.iter().enumerate() {
        let col = excel_col_letter(s_idx + 2);
        sheet_rows.push_str(&format!(
            r#"<c r="{col}1" t="inlineStr"><is><t>{}</t></is></c>"#,
            escape_xml(&ser.name)
        ));
    }
    sheet_rows.push_str("</row>");

    // Data rows (row 2..)
    for (r_idx, cat) in categories.iter().enumerate() {
        let row_num = r_idx + 2;
        sheet_rows.push_str(&format!(
            r#"<row r="{row_num}"><c r="A{row_num}" t="inlineStr"><is><t>{}</t></is></c>"#,
            escape_xml(cat)
        ));
        for (s_idx, ser) in series.iter().enumerate() {
            let col = excel_col_letter(s_idx + 2);
            let val = ser.data.get(r_idx).copied().unwrap_or(0.0);
            sheet_rows.push_str(&format!(r#"<c r="{col}{row_num}"><v>{val}</v></c>"#));
        }
        sheet_rows.push_str("</row>");
    }

    let sheet_xml = format!(
        concat!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
            "\n",
            r#"<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>{}</sheetData></worksheet>"#
        ),
        sheet_rows
    );

    let ct_xml = concat!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
        "\n",
        r#"<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">"#,
        r#"<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>"#,
        r#"<Default Extension="xml" ContentType="application/xml"/>"#,
        r#"<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>"#,
        r#"<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#,
        r#"</Types>"#
    );

    let root_rels = concat!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
        "\n",
        r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
        r#"<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>"#,
        r#"</Relationships>"#
    );

    let wb_xml = concat!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
        "\n",
        r#"<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">"#,
        r#"<sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets>"#,
        r#"</workbook>"#
    );

    let wb_rels = concat!(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
        "\n",
        r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
        r#"<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>"#,
        r#"</Relationships>"#
    );

    let mut buf = Cursor::new(Vec::new());
    {
        let mut zw = ZipWriter::new(&mut buf);
        let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        let entries: [(&str, &str); 5] = [
            ("[Content_Types].xml", ct_xml),
            ("_rels/.rels", root_rels),
            ("xl/workbook.xml", wb_xml),
            ("xl/_rels/workbook.xml.rels", wb_rels),
            ("xl/worksheets/sheet1.xml", &sheet_xml),
        ];
        for (path, content) in entries {
            let _ = zw.start_file(path, opts);
            let _ = zw.write_all(content.as_bytes());
        }
        let _ = zw.finish();
    }
    buf.into_inner()
}

fn build_cat_xml(categories: &[String]) -> String {
    let last_row = categories.len() + 1;
    let mut pts = String::new();
    for (i, c) in categories.iter().enumerate() {
        pts.push_str(&format!(r#"<c:pt idx="{i}"><c:v>{}</c:v></c:pt>"#, escape_xml(c)));
    }
    format!(
        r#"<c:cat><c:strRef><c:f>Sheet1!$A$2:$A${last_row}</c:f><c:strCache><c:ptCount val="{}"/>{pts}</c:strCache></c:strRef></c:cat>"#,
        categories.len()
    )
}

fn build_val_xml(series_col_1based: usize, data: &[f64], count: usize) -> String {
    let col = excel_col_letter(series_col_1based);
    let last_row = count + 1;
    let mut pts = String::new();
    for i in 0..count {
        let v = data.get(i).copied().unwrap_or(0.0);
        pts.push_str(&format!(r#"<c:pt idx="{i}"><c:v>{v}</c:v></c:pt>"#));
    }
    format!(
        r#"<c:val><c:numRef><c:f>Sheet1!${col}$2:${col}${last_row}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="{count}"/>{pts}</c:numCache></c:numRef></c:val>"#
    )
}

fn build_series_xml(
    idx: usize,
    ser: &ChartSeriesIR,
    categories: &[String],
    color_hex: &str,
    is_line_or_radar: bool,
) -> String {
    let col_1based = idx + 2;
    let col = excel_col_letter(col_1based);
    let sp_pr = if is_line_or_radar {
        format!(
            r#"<c:spPr><a:ln w="28575"><a:solidFill><a:srgbClr val="{color_hex}"/></a:solidFill></a:ln></c:spPr>"#
        )
    } else {
        format!(
            r#"<c:spPr><a:solidFill><a:srgbClr val="{color_hex}"/></a:solidFill><a:ln><a:noFill/></a:ln></c:spPr>"#
        )
    };
    let marker = if is_line_or_radar {
        r#"<c:marker><c:symbol val="circle"/><c:size val="6"/></c:marker>"#
    } else {
        ""
    };
    format!(
        r#"<c:ser><c:idx val="{idx}"/><c:order val="{idx}"/><c:tx><c:strRef><c:f>Sheet1!${col}$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>{}</c:v></c:pt></c:strCache></c:strRef></c:tx>{sp_pr}{marker}{}{}</c:ser>"#,
        escape_xml(&ser.name),
        build_cat_xml(categories),
        build_val_xml(col_1based, &ser.data, categories.len())
    )
}

/// Compiles a `ChartElementIR` into a native OOXML DrawingML chart part + embedded Excel workbook
/// + slide `<p:graphicFrame>` node.
pub fn build_chart_part_and_node(
    chart_index: usize,
    chart_rel_id: &str,
    spid: u32,
    element_id: &str,
    name: &str,
    rect: &BoundingBox,
    chart_type: ChartKind,
    title: Option<&str>,
    categories: &[String],
    series: &[ChartSeriesIR],
    show_legend: bool,
    palette_hex: &[String],
    scale: &SlideScaleContext,
) -> (CompiledChartPart, RenderedNode) {
    let effective_cats: Vec<String> = if !categories.is_empty() {
        categories.to_vec()
    } else {
        let n = series.first().map(|s| s.data.len()).unwrap_or(1).max(1);
        (1..=n).map(|i| format!("Cat {i}")).collect()
    };

    let pick_color = |i: usize, ser: &ChartSeriesIR| -> String {
        ser.color_hex
            .clone()
            .or_else(|| palette_hex.get(i).cloned())
            .unwrap_or_else(|| DEFAULT_PALETTE[i % DEFAULT_PALETTE.len()].to_string())
    };

    let cat_ax_id = "1001";
    let val_ax_id = "1002";

    let mut plot_inner = String::new();
    let needs_axes = !matches!(chart_type, ChartKind::Pie | ChartKind::Doughnut);

    match chart_type {
        ChartKind::Pie | ChartKind::Doughnut => {
            let tag = if chart_type == ChartKind::Doughnut {
                "c:doughnutChart"
            } else {
                "c:pieChart"
            };
            let hole = if chart_type == ChartKind::Doughnut {
                r#"<c:holeSize val="50"/>"#
            } else {
                ""
            };
            let mut sers = String::new();
            if let Some(first) = series.first() {
                let mut dpts = String::new();
                for i in 0..effective_cats.len() {
                    let c = palette_hex
                        .get(i)
                        .map(String::as_str)
                        .unwrap_or(DEFAULT_PALETTE[i % DEFAULT_PALETTE.len()]);
                    dpts.push_str(&format!(
                        r#"<c:dPt><c:idx val="{i}"/><c:spPr><a:solidFill><a:srgbClr val="{c}"/></a:solidFill></c:spPr></c:dPt>"#
                    ));
                }
                sers.push_str(&format!(
                    r#"<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:strRef><c:f>Sheet1!$B$1</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>{}</c:v></c:pt></c:strCache></c:strRef></c:tx>{dpts}{}{}</c:ser>"#,
                    escape_xml(&first.name),
                    build_cat_xml(&effective_cats),
                    build_val_xml(2, &first.data, effective_cats.len())
                ));
            }
            plot_inner.push_str(&format!(r#"<{tag}><c:varyColors val="1"/>{sers}{hole}</{tag}>"#));
        }
        ChartKind::Combo => {
            let mut bar_sers = String::new();
            let mut line_sers = String::new();
            for (i, ser) in series.iter().enumerate() {
                let col = pick_color(i, ser);
                if matches!(ser.series_type, ChartSeriesType::Line) {
                    line_sers.push_str(&build_series_xml(i, ser, &effective_cats, &col, true));
                } else {
                    bar_sers.push_str(&build_series_xml(i, ser, &effective_cats, &col, false));
                }
            }
            if !bar_sers.is_empty() {
                plot_inner.push_str(&format!(
                    r#"<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>{bar_sers}<c:axId val="{cat_ax_id}"/><c:axId val="{val_ax_id}"/></c:barChart>"#
                ));
            }
            if !line_sers.is_empty() {
                plot_inner.push_str(&format!(
                    r#"<c:lineChart><c:grouping val="standard"/>{line_sers}<c:axId val="{cat_ax_id}"/><c:axId val="{val_ax_id}"/></c:lineChart>"#
                ));
            }
        }
        ChartKind::Line => {
            let mut sers = String::new();
            for (i, ser) in series.iter().enumerate() {
                let col = pick_color(i, ser);
                sers.push_str(&build_series_xml(i, ser, &effective_cats, &col, true));
            }
            plot_inner.push_str(&format!(
                r#"<c:lineChart><c:grouping val="standard"/>{sers}<c:axId val="{cat_ax_id}"/><c:axId val="{val_ax_id}"/></c:lineChart>"#
            ));
        }
        ChartKind::Area => {
            let mut sers = String::new();
            for (i, ser) in series.iter().enumerate() {
                let col = pick_color(i, ser);
                sers.push_str(&build_series_xml(i, ser, &effective_cats, &col, false));
            }
            plot_inner.push_str(&format!(
                r#"<c:areaChart><c:grouping val="standard"/>{sers}<c:axId val="{cat_ax_id}"/><c:axId val="{val_ax_id}"/></c:areaChart>"#
            ));
        }
        ChartKind::Radar => {
            let mut sers = String::new();
            for (i, ser) in series.iter().enumerate() {
                let col = pick_color(i, ser);
                sers.push_str(&build_series_xml(i, ser, &effective_cats, &col, true));
            }
            plot_inner.push_str(&format!(
                r#"<c:radarChart><c:radarStyle val="marker"/>{sers}<c:axId val="{cat_ax_id}"/><c:axId val="{val_ax_id}"/></c:radarChart>"#
            ));
        }
        ChartKind::Bar => {
            let mut sers = String::new();
            for (i, ser) in series.iter().enumerate() {
                let col = pick_color(i, ser);
                sers.push_str(&build_series_xml(i, ser, &effective_cats, &col, false));
            }
            plot_inner.push_str(&format!(
                r#"<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/>{sers}<c:axId val="{cat_ax_id}"/><c:axId val="{val_ax_id}"/></c:barChart>"#
            ));
        }
    }

    if needs_axes {
        plot_inner.push_str(&format!(
            concat!(
                r#"<c:catAx><c:axId val="{cat}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="b"/><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1000"><a:solidFill><a:srgbClr val="94A3B8"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="zh-CN"/></a:p></c:txPr><c:crossAx val="{val}"/></c:catAx>"#,
                r#"<c:valAx><c:axId val="{val}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:majorGridlines><c:spPr><a:ln w="6350"><a:solidFill><a:srgbClr val="334155"><a:alpha val="45000"/></a:srgbClr></a:solidFill></a:ln></c:spPr></c:majorGridlines><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1000"><a:solidFill><a:srgbClr val="94A3B8"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="zh-CN"/></a:p></c:txPr><c:crossAx val="{cat}"/></c:valAx>"#
            ),
            cat = cat_ax_id,
            val = val_ax_id
        ));
    }

    let title_xml = match title.filter(|t| !t.trim().is_empty()) {
        Some(t) => format!(
            r#"<c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr lang="zh-CN" sz="1200" b="1"><a:solidFill><a:srgbClr val="E2E8F0"/></a:solidFill></a:rPr><a:t>{}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>"#,
            escape_xml(t)
        ),
        None => r#"<c:autoTitleDeleted val="1"/>"#.to_string(),
    };

    let legend_xml = if show_legend {
        r#"<c:legend><c:legendPos val="t"/><c:overlay val="0"/><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="1000"><a:solidFill><a:srgbClr val="CBD5E1"/></a:solidFill></a:defRPr></a:pPr><a:endParaRPr lang="zh-CN"/></a:p></c:txPr></c:legend>"#
    } else {
        ""
    };

    let chart_xml = format!(
        concat!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
            "\n",
            r#"<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">"#,
            r#"<c:roundedCorners val="0"/>"#,
            r#"<c:chart>{title}<c:plotArea><c:layout/>{plot}</c:plotArea>{legend}<c:plotVisOnly val="1"/></c:chart>"#,
            r#"<c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>"#,
            r#"<c:externalData r:id="rId1"><c:autoUpdate val="0"/></c:externalData>"#,
            r#"</c:chartSpace>"#
        ),
        title = title_xml,
        plot = plot_inner,
        legend = legend_xml
    );

    let chart_rels_xml = format!(
        concat!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
            "\n",
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
            r#"<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/package" Target="../embeddings/Microsoft_Excel_Worksheet{chart_index}.xlsx"/>"#,
            r#"</Relationships>"#
        ),
        chart_index = chart_index
    );

    let xlsx_bytes = build_embedded_xlsx(&effective_cats, series);

    let (x, y, cx, cy) = rect_to_emu(rect, scale);
    let frame_xml = format!(
        r#"<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="{spid}" name="{}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="{x}" y="{y}"/><a:ext cx="{cx}" cy="{cy}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" r:id="{chart_rel_id}"/></a:graphicData></a:graphic></p:graphicFrame>"#,
        escape_xml(name)
    );

    (
        CompiledChartPart {
            chart_index,
            chart_xml,
            chart_rels_xml,
            xlsx_bytes,
        },
        RenderedNode {
            element_id: element_id.to_string(),
            group_id: None,
            spid,
            box_emu: (x, y, cx, cy),
            choice_xml: frame_xml,
            fallback_xml: None,
            has_math: false,
            is_groupable: false,
        },
    )
}
