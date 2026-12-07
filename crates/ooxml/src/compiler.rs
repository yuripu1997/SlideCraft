use std::collections::{HashMap, HashSet};
use std::io::{Cursor, Write};
use slidecraft_ir::{
    DeckIR, LogicalGroupIR, SlideBackground, SlideElementIR, SlideIR, SlideScaleContext,
};
use slidecraft_omml::compiler::escape_xml;
use thiserror::Error;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use crate::chart::{build_chart_part_and_node, CompiledChartPart};
use crate::drawing::{
    build_display_math_node, build_grad_fill_xml, build_pic_node, build_shape_nodes,
    build_solid_fill_xml, build_text_node, RenderedNode,
};
use crate::media::MediaStore;
use crate::package_skeleton::*;
use crate::table::build_table_node;
use crate::timing::{
    build_slide_timing_xml, build_slide_transition_xml, ResolvedAnimationTarget,
};

#[derive(Debug, Error)]
pub enum OoxmlError {
    #[error("ZIP packaging error: {0}")]
    Zip(#[from] zip::result::ZipError),
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("XML parse error: {0}")]
    Xml(String),
}

#[derive(Debug, Clone)]
pub struct CompileOptions {
    pub enable_animations: bool,
    pub enable_morph: bool,
    pub enable_groups: bool,
}

impl Default for CompileOptions {
    fn default() -> Self {
        Self {
            enable_animations: true,
            enable_morph: true,
            enable_groups: true,
        }
    }
}

struct SlideRelRegistry {
    rels: Vec<(String, String, String)>, // (rId, relType, target)
    media_to_rid: HashMap<String, String>,
    next_id: u32,
}

impl SlideRelRegistry {
    fn new() -> Self {
        let mut s = Self {
            rels: Vec::new(),
            media_to_rid: HashMap::new(),
            next_id: 1,
        };
        // rId1 is always slideLayout1.xml
        s.add(
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout",
            "../slideLayouts/slideLayout1.xml",
        );
        s
    }

    fn add(&mut self, rel_type: &str, target: &str) -> String {
        let rid = format!("rId{}", self.next_id);
        self.next_id += 1;
        self.rels
            .push((rid.clone(), rel_type.to_string(), target.to_string()));
        rid
    }

    fn add_image(&mut self, media_file_name: &str) -> String {
        if let Some(existing) = self.media_to_rid.get(media_file_name) {
            return existing.clone();
        }
        let target = format!("../media/{media_file_name}");
        let rid = self.add(
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/image",
            &target,
        );
        self.media_to_rid
            .insert(media_file_name.to_string(), rid.clone());
        rid
    }

    fn add_chart(&mut self, chart_index: usize) -> String {
        let target = format!("../charts/chart{chart_index}.xml");
        self.add(
            "http://schemas.openxmlformats.org/officeDocument/2006/relationships/chart",
            &target,
        )
    }

    fn to_xml(&self) -> String {
        let mut xml = String::with_capacity(512);
        xml.push_str(r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#);
        xml.push('\n');
        xml.push_str(
            r#"<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">"#,
        );
        for (id, rtype, target) in &self.rels {
            xml.push_str(&format!(
                r#"<Relationship Id="{id}" Type="{rtype}" Target="{target}"/>"#
            ));
        }
        xml.push_str("</Relationships>");
        xml
    }
}

fn clean_object_name(el: &SlideElementIR) -> String {
    let base = el.base();
    if let Some(morph_id) = &base.morph_id {
        format!("!!{morph_id}")
    } else {
        format!(
            "{}_{}_{}",
            el.kind_name(),
            base.source_tag.as_deref().unwrap_or("node"),
            base.id
        )
    }
}

fn wrap_alternate_content(choice: &str, fallback: &str) -> String {
    format!(
        r#"<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"><mc:Choice xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" Requires="a14">{choice}</mc:Choice><mc:Fallback>{fallback}</mc:Fallback></mc:AlternateContent>"#
    )
}

fn compile_single_slide(
    slide: &SlideIR,
    slide_number: usize,
    media: &mut MediaStore,
    chart_parts: &mut Vec<CompiledChartPart>,
    opts: &CompileOptions,
) -> (String, String) {
    let scale = SlideScaleContext::new(slide.width_px, slide.height_px);
    let mut rels = SlideRelRegistry::new();

    let mut next_spid: u32 = 1; // 1 = root p:spTree nvGrpSpPr
    let mut alloc_id = || {
        next_spid += 1;
        next_spid
    };

    // 1. Background XML
    let bg_xml = match &slide.background {
        SlideBackground::Solid { color } => {
            format!("<p:bg><p:bgPr>{}<a:effectLst/></p:bgPr></p:bg>", build_solid_fill_xml(color))
        }
        SlideBackground::LinearGradient { gradient } => {
            format!("<p:bg><p:bgPr>{}<a:effectLst/></p:bgPr></p:bg>", build_grad_fill_xml(gradient))
        }
        SlideBackground::RasterBackdrop { png_data_url } => {
            if let Some(fname) = media.add_data_url(png_data_url) {
                let rid = rels.add_image(&fname);
                format!(
                    r#"<p:bg><p:bgPr><a:blipFill dpi="0" rotWithShape="1"><a:blip r:embed="{rid}"/><a:stretch><a:fillRect/></a:stretch></a:blipFill><a:effectLst/></p:bgPr></p:bg>"#
                )
            } else {
                r#"<p:bg><p:bgPr><a:solidFill><a:srgbClr val="0F172A"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>"#.to_string()
            }
        }
    };

    // 2. Sort elements strictly by zIndex (preserving paint order)
    let mut sorted: Vec<&SlideElementIR> = slide.elements.iter().collect();
    sorted.sort_by_key(|el| el.base().z_index);

    let mut rendered_nodes: Vec<RenderedNode> = Vec::new();
    let mut element_id_to_spid: HashMap<String, u32> = HashMap::new();

    for el in sorted {
        let base = el.base();
        let name = clean_object_name(el);

        match el {
            SlideElementIR::Shape {
                shape_type,
                border_radius_px,
                fill,
                border,
                accent_side_border,
                shadow,
                rotation_deg,
                ..
            } => {
                let spid = alloc_id();
                let extra_id = accent_side_border.as_ref().map(|_| alloc_id());
                let nodes = build_shape_nodes(
                    spid,
                    extra_id,
                    &base.id,
                    base.group_id.as_deref(),
                    &name,
                    &base.rect,
                    *shape_type,
                    *border_radius_px,
                    fill.as_ref(),
                    border.as_ref(),
                    accent_side_border.as_ref(),
                    shadow.as_ref(),
                    *rotation_deg,
                    &scale,
                );
                if let Some(first) = nodes.first() {
                    element_id_to_spid.insert(base.id.clone(), first.spid);
                }
                rendered_nodes.extend(nodes);
            }
            SlideElementIR::HybridShell { png_data_url, .. } => {
                if let Some(fname) = media.add_data_url(png_data_url) {
                    let rid = rels.add_image(&fname);
                    let spid = alloc_id();
                    element_id_to_spid.insert(base.id.clone(), spid);
                    rendered_nodes.push(build_pic_node(
                        spid,
                        &base.id,
                        base.group_id.as_deref(),
                        &name,
                        &base.rect,
                        &rid,
                        None,
                        None,
                        &scale,
                    ));
                }
            }
            SlideElementIR::Text {
                runs,
                align,
                valign,
                line_height_px,
                measured_line_count,
                is_code_block,
                ..
            } => {
                let spid = alloc_id();
                let fb_spid = alloc_id();
                let node = build_text_node(
                    spid,
                    fb_spid,
                    &base.id,
                    base.group_id.as_deref(),
                    &name,
                    &base.rect,
                    runs,
                    *align,
                    *valign,
                    *line_height_px,
                    *measured_line_count <= 1 && !is_code_block.unwrap_or(false),
                    &scale,
                );
                element_id_to_spid.insert(base.id.clone(), node.spid);
                rendered_nodes.push(node);
            }
            SlideElementIR::Table {
                col_widths_px,
                row_heights_px,
                rows,
                ..
            } => {
                let spid = alloc_id();
                let fb_spid = alloc_id();
                let node = build_table_node(
                    spid,
                    fb_spid,
                    &base.id,
                    &name,
                    &base.rect,
                    col_widths_px,
                    row_heights_px,
                    rows,
                    &scale,
                );
                element_id_to_spid.insert(base.id.clone(), node.spid);
                rendered_nodes.push(node);
            }
            SlideElementIR::Chart {
                chart_type,
                title,
                categories,
                series,
                show_legend,
                palette_hex,
                ..
            } => {
                let chart_index = chart_parts.len() + 1;
                let chart_rid = rels.add_chart(chart_index);
                let spid = alloc_id();
                let (part, node) = build_chart_part_and_node(
                    chart_index,
                    &chart_rid,
                    spid,
                    &base.id,
                    &name,
                    &base.rect,
                    *chart_type,
                    title.as_deref(),
                    categories,
                    series,
                    *show_legend,
                    palette_hex,
                    &scale,
                );
                chart_parts.push(part);
                element_id_to_spid.insert(base.id.clone(), node.spid);
                rendered_nodes.push(node);
            }
            SlideElementIR::Svg {
                svg_markup,
                png_fallback_data_url,
                rotation_deg,
                ..
            } => {
                if let Some(png_fname) = media.add_data_url(png_fallback_data_url) {
                    let png_rid = rels.add_image(&png_fname);
                    let svg_fname = media.add_svg_markup(svg_markup);
                    let svg_rid = rels.add_image(&svg_fname);
                    let spid = alloc_id();
                    element_id_to_spid.insert(base.id.clone(), spid);
                    rendered_nodes.push(build_pic_node(
                        spid,
                        &base.id,
                        base.group_id.as_deref(),
                        &name,
                        &base.rect,
                        &png_rid,
                        Some(&svg_rid),
                        *rotation_deg,
                        &scale,
                    ));
                }
            }
            SlideElementIR::Math {
                latex,
                mathml,
                font_size_px,
                color,
                align,
                ..
            } => {
                let spid = alloc_id();
                let fb_spid = alloc_id();
                let node = build_display_math_node(
                    spid,
                    fb_spid,
                    &base.id,
                    base.group_id.as_deref(),
                    &name,
                    &base.rect,
                    mathml,
                    latex.as_deref(),
                    *font_size_px,
                    color,
                    *align,
                    &scale,
                );
                element_id_to_spid.insert(base.id.clone(), node.spid);
                rendered_nodes.push(node);
            }
            SlideElementIR::Image {
                data_url,
                rotation_deg,
                ..
            } => {
                if let Some(fname) = media.add_data_url(data_url) {
                    let rid = rels.add_image(&fname);
                    let spid = alloc_id();
                    element_id_to_spid.insert(base.id.clone(), spid);
                    rendered_nodes.push(build_pic_node(
                        spid,
                        &base.id,
                        base.group_id.as_deref(),
                        &name,
                        &base.rect,
                        &rid,
                        None,
                        *rotation_deg,
                        &scale,
                    ));
                }
            }
        }
    }

    // 3. Reconstruct native `<p:grpSp>` composite card groups while preserving paint Z-order
    //    AND wrapping any top-level math-bearing `<p:sp>` / `<p:graphicFrame>` / `<p:grpSp>` in
    //    official `[MS-ODRAWXML]` `<mc:AlternateContent><mc:Choice Requires="a14">...<mc:Fallback>...</mc:AlternateContent>`!
    let mut group_meta_by_id: HashMap<&str, &LogicalGroupIR> = HashMap::new();
    for g in &slide.groups {
        group_meta_by_id.insert(g.group_id.as_str(), g);
    }

    let mut group_members: HashMap<String, Vec<usize>> = HashMap::new();
    if opts.enable_groups {
        for (idx, node) in rendered_nodes.iter().enumerate() {
            if node.is_groupable {
                if let Some(gid) = &node.group_id {
                    if group_meta_by_id.contains_key(gid.as_str()) {
                        group_members.entry(gid.clone()).or_default().push(idx);
                    }
                }
            }
        }
    }

    // Only emit `<p:grpSp>` when a group actually contains >= 2 groupable shapes/pics
    let valid_groups: HashSet<String> = group_members
        .iter()
        .filter(|(_, idxs)| idxs.len() >= 2)
        .map(|(gid, _)| gid.clone())
        .collect();

    let mut emitted_groups: HashSet<String> = HashSet::new();
    let mut group_id_to_spid: HashMap<String, u32> = HashMap::new();
    let mut slide_has_any_math = false;
    let mut sp_tree_body = String::new();

    for (idx, node) in rendered_nodes.iter().enumerate() {
        if node.is_groupable {
            if let Some(gid) = &node.group_id {
                if valid_groups.contains(gid) {
                    if !emitted_groups.insert(gid.clone()) {
                        continue; // already emitted at first member's Z-order slot
                    }
                    let member_indices = &group_members[gid];
                    let meta = group_meta_by_id[gid.as_str()];

                    let mut min_x = i64::MAX;
                    let mut min_y = i64::MAX;
                    let mut max_x = i64::MIN;
                    let mut max_y = i64::MIN;
                    let mut group_has_math = false;

                    for &m_idx in member_indices {
                        let m = &rendered_nodes[m_idx];
                        min_x = min_x.min(m.box_emu.0);
                        min_y = min_y.min(m.box_emu.1);
                        max_x = max_x.max(m.box_emu.0 + m.box_emu.2);
                        max_y = max_y.max(m.box_emu.1 + m.box_emu.3);
                        if m.has_math {
                            group_has_math = true;
                        }
                    }
                    let gx = min_x.max(0);
                    let gy = min_y.max(0);
                    let gcx = (max_x - gx).max(12_700);
                    let gcy = (max_y - gy).max(12_700);

                    let grp_spid = alloc_id();
                    group_id_to_spid.insert(gid.clone(), grp_spid);

                    let grp_name = match &meta.morph_id {
                        Some(mid) => format!("!!{mid}"),
                        None => format!("Group_{}", meta.label.as_deref().unwrap_or(gid)),
                    };
                    let escaped_gname = escape_xml(&grp_name);

                    let choice_children: String = member_indices
                        .iter()
                        .map(|&m_idx| rendered_nodes[m_idx].choice_xml.as_str())
                        .collect();
                    let choice_grp = format!(
                        r#"<p:grpSp><p:nvGrpSpPr><p:cNvPr id="{grp_spid}" name="{escaped_gname}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="{gx}" y="{gy}"/><a:ext cx="{gcx}" cy="{gcy}"/><a:chOff x="{gx}" y="{gy}"/><a:chExt cx="{gcx}" cy="{gcy}"/></a:xfrm></p:grpSpPr>{choice_children}</p:grpSp>"#
                    );

                    if group_has_math {
                        slide_has_any_math = true;
                        let fb_grp_spid = alloc_id();
                        // Re-allocate fresh non-colliding IDs for non-math sibling shapes inside Fallback group clone
                        let mut fb_children = String::new();
                        for &m_idx in member_indices {
                            let m = &rendered_nodes[m_idx];
                            if let Some(fb) = &m.fallback_xml {
                                fb_children.push_str(fb);
                            } else {
                                let fresh_id = alloc_id();
                                fb_children.push_str(&rewrite_first_cnvpr_id(&m.choice_xml, fresh_id));
                            }
                        }
                        let fb_grp = format!(
                            r#"<p:grpSp><p:nvGrpSpPr><p:cNvPr id="{fb_grp_spid}" name="{escaped_gname}"/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="{gx}" y="{gy}"/><a:ext cx="{gcx}" cy="{gcy}"/><a:chOff x="{gx}" y="{gy}"/><a:chExt cx="{gcx}" cy="{gcy}"/></a:xfrm></p:grpSpPr>{fb_children}</p:grpSp>"#
                        );
                        sp_tree_body.push_str(&wrap_alternate_content(&choice_grp, &fb_grp));
                    } else {
                        sp_tree_body.push_str(&choice_grp);
                    }
                    continue;
                }
            }
        }

        // Top-level ungrouped node
        let _ = idx;
        if node.has_math {
            slide_has_any_math = true;
            if let Some(fb) = &node.fallback_xml {
                sp_tree_body.push_str(&wrap_alternate_content(&node.choice_xml, fb));
            } else {
                sp_tree_body.push_str(&node.choice_xml);
            }
        } else {
            sp_tree_body.push_str(&node.choice_xml);
        }
    }

    // 4. Transition & Auto-Play Timing Animations
    let transition_xml = if opts.enable_morph {
        build_slide_transition_xml(slide.transition).unwrap_or_default()
    } else {
        String::new()
    };

    let timing_xml = if opts.enable_animations && !slide.animations.is_empty() {
        let mut resolved = Vec::new();
        for step in &slide.animations {
            if let Some(&spid) = group_id_to_spid
                .get(&step.target_element_id)
                .or_else(|| element_id_to_spid.get(&step.target_element_id))
            {
                resolved.push(ResolvedAnimationTarget { spid, step });
            }
        }
        build_slide_timing_xml(&resolved).unwrap_or_default()
    } else {
        String::new()
    };

    let extra_ns = if slide_has_any_math {
        r#" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main" xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math""#
    } else {
        ""
    };

    let slide_xml = format!(
        concat!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>"#,
            "\n",
            r#"<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"{extra_ns}>"#,
            r#"<p:cSld name="Slide {slide_number}">{bg}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>{body}</p:spTree></p:cSld>"#,
            r#"<p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>{trans}{timing}</p:sld>"#
        ),
        extra_ns = extra_ns,
        slide_number = slide_number,
        bg = bg_xml,
        body = sp_tree_body,
        trans = transition_xml,
        timing = timing_xml
    );

    (slide_xml, rels.to_xml())
}

fn rewrite_first_cnvpr_id(xml: &str, new_id: u32) -> String {
    let needle = r#"<p:cNvPr id=""#;
    if let Some(pos) = xml.find(needle) {
        let after_start = pos + needle.len();
        if let Some(end_quote) = xml[after_start..].find('"') {
            let mut out = String::with_capacity(xml.len() + 4);
            out.push_str(&xml[..after_start]);
            out.push_str(&new_id.to_string());
            out.push_str(&xml[after_start + end_quote..]);
            return out;
        }
    }
    xml.to_string()
}

/// Compiles a complete `DeckIR` directly into a standards-compliant `.pptx` archive in pure Rust
/// (single-pass XML generation, SHA-256 media deduplication, zero PptxGenJS dependency!).
pub fn compile_deck_to_pptx(deck: &DeckIR, opts: &CompileOptions) -> Result<Vec<u8>, OoxmlError> {
    let root_scale = SlideScaleContext::new(deck.width_px, deck.height_px);
    let mut media = MediaStore::new();
    let mut chart_parts: Vec<CompiledChartPart> = Vec::new();
    let mut compiled_slides: Vec<(String, String)> = Vec::with_capacity(deck.slides.len());

    for (idx, slide) in deck.slides.iter().enumerate() {
        compiled_slides.push(compile_single_slide(
            slide,
            idx + 1,
            &mut media,
            &mut chart_parts,
            opts,
        ));
    }

    let slide_count = compiled_slides.len();
    let chart_count = chart_parts.len();
    let title = deck
        .slides
        .first()
        .map(|s| s.title.as_str())
        .filter(|t| !t.is_empty())
        .unwrap_or("Converted HTML Presentation");

    let mut cursor = Cursor::new(Vec::new());
    {
        let mut zw = ZipWriter::new(&mut cursor);
        let deflate = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);

        let write_str = |zw: &mut ZipWriter<&mut Cursor<Vec<u8>>>, path: &str, data: &str| -> Result<(), OoxmlError> {
            zw.start_file(path, deflate)?;
            zw.write_all(data.as_bytes())?;
            Ok(())
        };

        write_str(
            &mut zw,
            "[Content_Types].xml",
            &build_content_types_xml(
                slide_count,
                chart_count,
                media.has_png,
                media.has_jpeg,
                media.has_svg,
            ),
        )?;
        write_str(&mut zw, "_rels/.rels", build_root_rels_xml())?;
        write_str(&mut zw, "docProps/core.xml", &build_core_props_xml(title))?;
        write_str(&mut zw, "docProps/app.xml", &build_app_props_xml(slide_count))?;

        write_str(
            &mut zw,
            "ppt/presentation.xml",
            &build_presentation_xml(
                slide_count,
                root_scale.slide_width_emu(),
                root_scale.slide_height_emu(),
            ),
        )?;
        write_str(
            &mut zw,
            "ppt/_rels/presentation.xml.rels",
            &build_presentation_rels_xml(slide_count),
        )?;
        write_str(&mut zw, "ppt/presProps.xml", build_pres_props_xml())?;
        write_str(&mut zw, "ppt/viewProps.xml", build_view_props_xml())?;
        write_str(&mut zw, "ppt/tableStyles.xml", build_table_styles_xml())?;
        write_str(&mut zw, "ppt/theme/theme1.xml", build_theme_xml())?;
        write_str(
            &mut zw,
            "ppt/slideMasters/slideMaster1.xml",
            build_slide_master_xml(),
        )?;
        write_str(
            &mut zw,
            "ppt/slideMasters/_rels/slideMaster1.xml.rels",
            build_slide_master_rels_xml(),
        )?;
        write_str(
            &mut zw,
            "ppt/slideLayouts/slideLayout1.xml",
            build_slide_layout_xml(),
        )?;
        write_str(
            &mut zw,
            "ppt/slideLayouts/_rels/slideLayout1.xml.rels",
            build_slide_layout_rels_xml(),
        )?;

        for (i, (sld_xml, rels_xml)) in compiled_slides.iter().enumerate() {
            let n = i + 1;
            write_str(&mut zw, &format!("ppt/slides/slide{n}.xml"), sld_xml)?;
            write_str(
                &mut zw,
                &format!("ppt/slides/_rels/slide{n}.xml.rels"),
                rels_xml,
            )?;
        }

        for part in &chart_parts {
            let n = part.chart_index;
            write_str(&mut zw, &format!("ppt/charts/chart{n}.xml"), &part.chart_xml)?;
            write_str(
                &mut zw,
                &format!("ppt/charts/_rels/chart{n}.xml.rels"),
                &part.chart_rels_xml,
            )?;
            zw.start_file(
                format!("ppt/embeddings/Microsoft_Excel_Worksheet{n}.xlsx"),
                stored,
            )?;
            zw.write_all(&part.xlsx_bytes)?;
        }

        for m in media.entries() {
            let file_opts = if m.ext == "svg" { deflate } else { stored };
            zw.start_file(format!("ppt/media/{}", m.file_name), file_opts)?;
            zw.write_all(&m.bytes)?;
        }

        zw.finish()?;
    }

    Ok(cursor.into_inner())
}
