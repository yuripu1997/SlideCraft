use slidecraft_ir::{parse_css_color, RgbaColor, TextAlign};

use crate::parser::{parse_mathml_to_ast, MmlNode};
use crate::unicode_math::{accent_char, map_math_alphabet_unicode, mathml_to_readable_unicode};

pub const CAMBRIA_MATH_LATIN_TAG: &str =
    r#"<a:latin typeface="Cambria Math" panose="02040503050406030204" pitchFamily="18" charset="0"/>"#;

#[derive(Debug, Clone)]
pub struct MathOmmlOptions {
    pub font_size_pt: f64,
    pub color: RgbaColor,
    pub align: TextAlign,
}

#[derive(Debug, Clone)]
pub struct CompiledInlineOmml {
    /// Direct `<a14:m><m:oMathPara><m:oMath>...</m:oMath></m:oMathPara></a14:m>` for `<a:p>`
    pub omml_xml: String,
    /// Clean Cambria Math Unicode `<a:r>` for shape-level `<mc:Fallback>`
    pub fallback_run_xml: String,
    pub fallback_text: String,
}

#[derive(Debug, Clone)]
pub struct CompiledDisplayOmml {
    /// Direct `<a:p>...<a14:m><m:oMathPara>...</m:oMathPara></a14:m><a:endParaRPr .../></a:p>`
    pub omml_paragraph_xml: String,
    /// Clean Cambria Math Unicode `<a:p>` for shape-level `<mc:Fallback>`
    pub fallback_paragraph_xml: String,
    pub fallback_text: String,
}

pub fn escape_xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

fn is_nary_operator(s: &str) -> bool {
    matches!(
        s,
        "∑" | "∫" | "∬" | "∭" | "∮" | "∏" | "∐" | "⋃" | "⋂" | "⋁" | "⋀" | "⨁" | "⨂"
    )
}

fn matching_close_delim(open: &str) -> Option<&'static str> {
    Some(match open {
        "(" => ")",
        "[" => "]",
        "{" => "}",
        "⟨" => "⟩",
        "|" => "|",
        "‖" => "‖",
        "⌊" => "⌋",
        "⌈" => "⌉",
        _ => return None,
    })
}

fn is_invisible_op(s: &str) -> bool {
    matches!(s, "" | "\u{2061}" | "\u{2062}" | "\u{2063}" | "\u{2064}")
}

struct InnerCompiled {
    inner_math_xml: String,
    fallback_text: String,
    sz_hundredths: i64,
    color_hex: String,
}

fn compile_inner_omml(mathml: &str, opts: &MathOmmlOptions) -> Option<InnerCompiled> {
    let ast = parse_mathml_to_ast(mathml)?;
    let sz_hundredths = ((opts.font_size_pt * 100.0).round() as i64).max(800);
    let root_color_hex = if opts.color.hex.is_empty() {
        "0F172A".to_string()
    } else {
        opts.color.hex.to_ascii_uppercase()
    };

    struct Ctx {
        sz_hundredths: i64,
    }

    impl Ctx {
        fn build_drawing_rpr(&self, color_hex: &str, extra_attrs: &str) -> String {
            format!(
                r#"<a:rPr lang="en-US" sz="{}"{} dirty="0"><a:solidFill><a:srgbClr val="{}"/></a:solidFill>{}<a:ea typeface="Cambria Math"/><a:cs typeface="Cambria Math"/></a:rPr>"#,
                self.sz_hundredths, extra_attrs, color_hex, CAMBRIA_MATH_LATIN_TAG
            )
        }

        fn build_ctrl_pr(&self, color_hex: &str) -> String {
            format!("<m:ctrlPr>{}</m:ctrlPr>", self.build_drawing_rpr(color_hex, ""))
        }

        fn build_math_run(
            &self,
            text: &str,
            color_hex: &str,
            variant: Option<&str>,
            default_upright: bool,
        ) -> String {
            if text.is_empty() {
                return String::new();
            }
            let v = variant.unwrap_or("").to_ascii_lowercase();
            let mut scr_xml = String::new();
            let mut sty_xml = String::new();
            let mut rpr_attrs = "";
            let mut final_text = text.to_string();

            // Emit genuine Unicode Mathematical Alphanumeric Symbols for script/double-struck/fraktur
            // so BOTH PowerPoint AND WPS render crisp calligraphic / blackboard-bold glyphs!
            if matches!(
                v.as_str(),
                "script" | "bold-script" | "double-struck" | "fraktur" | "bold-fraktur"
            ) {
                if let Some(unicode_mapped) = map_math_alphabet_unicode(text, &v) {
                    final_text = unicode_mapped;
                    if v.starts_with("bold-") {
                        sty_xml = r#"<m:sty m:val="b"/>"#.to_string();
                        rpr_attrs = r#" b="1""#;
                    } else {
                        sty_xml = r#"<m:sty m:val="p"/>"#.to_string();
                    }
                } else {
                    let scr = match v.as_str() {
                        "script" | "bold-script" => "script",
                        "double-struck" => "double-struck",
                        _ => "fraktur",
                    };
                    scr_xml = format!(r#"<m:scr m:val="{scr}"/>"#);
                    sty_xml = if v.starts_with("bold-") {
                        rpr_attrs = r#" b="1""#;
                        r#"<m:sty m:val="b"/>"#.to_string()
                    } else {
                        r#"<m:sty m:val="p"/>"#.to_string()
                    };
                }
            } else if v == "bold" {
                sty_xml = r#"<m:sty m:val="b"/>"#.to_string();
                rpr_attrs = r#" b="1" i="0""#;
            } else if v == "bold-italic" {
                sty_xml = r#"<m:sty m:val="bi"/>"#.to_string();
                rpr_attrs = r#" b="1" i="1""#;
            } else if v == "monospace" {
                scr_xml = r#"<m:scr m:val="monospace"/>"#.to_string();
                sty_xml = r#"<m:sty m:val="p"/>"#.to_string();
            } else if v == "sans-serif" || v == "bold-sans-serif" {
                scr_xml = r#"<m:scr m:val="sans-serif"/>"#.to_string();
                sty_xml = if v == "bold-sans-serif" {
                    rpr_attrs = r#" b="1""#;
                    r#"<m:sty m:val="b"/>"#.to_string()
                } else {
                    r#"<m:sty m:val="p"/>"#.to_string()
                };
            } else if v == "normal" || default_upright {
                sty_xml = r#"<m:sty m:val="p"/>"#.to_string();
                rpr_attrs = r#" i="0""#;
            }

            let m_rpr = if !scr_xml.is_empty() || !sty_xml.is_empty() {
                format!("<m:rPr>{scr_xml}{sty_xml}</m:rPr>")
            } else {
                String::new()
            };
            let preserve = if final_text.starts_with(char::is_whitespace)
                || final_text.ends_with(char::is_whitespace)
            {
                r#" xml:space="preserve""#
            } else {
                ""
            };
            format!(
                "<m:r>{}{}{}<m:t{}>{}</m:t></m:r>",
                m_rpr,
                self.build_drawing_rpr(color_hex, rpr_attrs),
                "",
                preserve,
                escape_xml(&final_text)
            )
        }

        fn ensure_non_empty(&self, xml: String, color_hex: &str) -> String {
            if xml.trim().is_empty() {
                self.build_math_run("\u{200B}", color_hex, Some("normal"), true)
            } else {
                xml
            }
        }

        fn resolve_color(&self, node: &MmlNode, inherited: &str) -> String {
            if let Some(raw) = node.attrs.get("mathcolor").or_else(|| node.attrs.get("color")) {
                if let Some(parsed) = parse_css_color(raw) {
                    if parsed.alpha > 0.05 {
                        return parsed.hex;
                    }
                }
            }
            inherited.to_string()
        }

        fn compile_sequence(&self, nodes: &[MmlNode], color_hex: &str) -> String {
            let mut out = String::new();
            let mut i = 0usize;
            while i < nodes.len() {
                let curr = &nodes[i];
                let open_txt = if curr.tag == "mo" {
                    curr.flat_text()
                } else {
                    String::new()
                };

                // Detect stretchy delimiter pairs `(` ... `)` / `[` ... `]` / `{` ... `}` / `⟨` ... `⟩`
                if let Some(expected_close) = matching_close_delim(&open_txt) {
                    if curr.attrs.get("stretchy").map(String::as_str) != Some("false") {
                        let mut depth = 1usize;
                        let mut match_idx: Option<usize> = None;
                        for (j, cand) in nodes.iter().enumerate().skip(i + 1) {
                            let t = if cand.tag == "mo" {
                                cand.flat_text()
                            } else {
                                String::new()
                            };
                            if t == open_txt && open_txt != expected_close {
                                depth += 1;
                            } else if t == expected_close {
                                depth -= 1;
                                if depth == 0 {
                                    match_idx = Some(j);
                                    break;
                                }
                            }
                        }
                        if let Some(m_idx) = match_idx {
                            if m_idx > i + 1
                                || (m_idx == i + 2 && nodes[i + 1].tag == "mtable")
                            {
                                let inner_xml =
                                    self.compile_sequence(&nodes[i + 1..m_idx], color_hex);
                                out.push_str(&format!(
                                    r#"<m:d><m:dPr><m:begChr m:val="{}"/><m:endChr m:val="{}"/>{}</m:dPr><m:e>{}</m:e></m:d>"#,
                                    escape_xml(&open_txt),
                                    escape_xml(expected_close),
                                    self.build_ctrl_pr(color_hex),
                                    self.ensure_non_empty(inner_xml, color_hex)
                                ));
                                i = m_idx + 1;
                                continue;
                            }
                        }
                    }
                }

                // Detect N-ary operators (∑, ∫, ∏, ⋃, ⋂) inside msubsup / munderover / msub / munder
                if matches!(curr.tag.as_str(), "msubsup" | "munderover" | "msub" | "munder") {
                    if let Some(op_node) = curr.children.first() {
                        let chr = op_node.flat_text();
                        if is_nary_operator(&chr) {
                            let lim_loc = if curr.tag == "msubsup" || curr.tag == "msub" {
                                "subSup"
                            } else {
                                "undOvr"
                            };
                            let sub_xml = curr
                                .children
                                .get(1)
                                .map(|n| self.compile_node(n, color_hex))
                                .unwrap_or_default();
                            let sup_xml = curr
                                .children
                                .get(2)
                                .map(|n| self.compile_node(n, color_hex))
                                .unwrap_or_default();
                            let sup_hide = if sup_xml.trim().is_empty() {
                                r#"<m:supHide m:val="1"/>"#
                            } else {
                                ""
                            };
                            let operand = nodes.get(i + 1);
                            let e_xml = operand
                                .map(|n| self.compile_node(n, color_hex))
                                .unwrap_or_default();
                            out.push_str(&format!(
                                r#"<m:nary><m:naryPr><m:chr m:val="{}"/><m:limLoc m:val="{}"/>{}{}</m:naryPr><m:sub>{}</m:sub><m:sup>{}</m:sup><m:e>{}</m:e></m:nary>"#,
                                escape_xml(&chr),
                                lim_loc,
                                sup_hide,
                                self.build_ctrl_pr(color_hex),
                                sub_xml,
                                sup_xml,
                                self.ensure_non_empty(e_xml, color_hex)
                            ));
                            i += if operand.is_some() { 2 } else { 1 };
                            continue;
                        }
                    }
                }

                out.push_str(&self.compile_node(curr, color_hex));

                // Insert thin math space between consecutive named word operators (e.g. `arg min`)
                if curr.tag == "mo" {
                    let cur_txt = curr.flat_text();
                    if cur_txt.len() >= 2 && cur_txt.chars().all(|c| c.is_ascii_alphabetic()) {
                        if let Some(next_node) = nodes.get(i + 1) {
                            if next_node.tag != "mspace" {
                                let next_txt = next_node.flat_text();
                                if next_txt
                                    .chars()
                                    .next()
                                    .map(|c| c.is_ascii_alphabetic())
                                    .unwrap_or(false)
                                {
                                    out.push_str(&self.build_math_run(
                                        "\u{2009}",
                                        color_hex,
                                        Some("normal"),
                                        true,
                                    ));
                                }
                            }
                        }
                    }
                }

                i += 1;
            }
            out
        }

        fn compile_node(&self, node: &MmlNode, inherited_color: &str) -> String {
            let color_hex = self.resolve_color(node, inherited_color);

            match node.tag.as_str() {
                "math" | "mrow" | "mstyle" | "mpadded" => {
                    self.compile_sequence(&node.children, &color_hex)
                }
                "semantics" => {
                    let pres: Vec<MmlNode> = node
                        .children
                        .iter()
                        .filter(|c| c.tag != "annotation" && c.tag != "annotation-xml")
                        .cloned()
                        .collect();
                    self.compile_sequence(&pres, &color_hex)
                }
                "annotation" | "annotation-xml" | "mphantom" => String::new(),
                "mspace" => {
                    let w = node
                        .attrs
                        .get("width")
                        .and_then(|s| s.trim_end_matches("em").trim().parse::<f64>().ok())
                        .unwrap_or(0.0);
                    if w >= 0.8 {
                        self.build_math_run("  ", &color_hex, Some("normal"), true)
                    } else if w >= 0.15 {
                        self.build_math_run(" ", &color_hex, Some("normal"), true)
                    } else {
                        String::new()
                    }
                }
                "mi" => {
                    let txt = node.flat_text();
                    let default_upright =
                        txt.chars().count() > 1 && !node.attrs.contains_key("mathvariant");
                    self.build_math_run(
                        &txt,
                        &color_hex,
                        node.attrs.get("mathvariant").map(String::as_str),
                        default_upright,
                    )
                }
                "mn" => {
                    let txt = node.flat_text();
                    self.build_math_run(
                        &txt,
                        &color_hex,
                        node.attrs.get("mathvariant").map(String::as_str),
                        true,
                    )
                }
                "mo" => {
                    let txt = node.flat_text();
                    if is_invisible_op(&txt) {
                        return String::new();
                    }
                    self.build_math_run(
                        &txt,
                        &color_hex,
                        node.attrs.get("mathvariant").map(String::as_str),
                        true,
                    )
                }
                "mtext" => {
                    let txt = node.text.as_deref().unwrap_or("");
                    let effective = if txt.is_empty() {
                        node.flat_text()
                    } else {
                        txt.to_string()
                    };
                    self.build_math_run(
                        &effective,
                        &color_hex,
                        Some(
                            node.attrs
                                .get("mathvariant")
                                .map(String::as_str)
                                .unwrap_or("normal"),
                        ),
                        true,
                    )
                }
                "mfrac" => {
                    let num = self.ensure_non_empty(
                        node.children
                            .first()
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    let den = self.ensure_non_empty(
                        node.children
                            .get(1)
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    let lt = node.attrs.get("linethickness").map(String::as_str);
                    let type_xml = if matches!(lt, Some("0") | Some("0px")) {
                        r#"<m:type m:val="noBar"/>"#
                    } else {
                        ""
                    };
                    format!(
                        "<m:f><m:fPr>{}{}</m:fPr><m:num>{}</m:num><m:den>{}</m:den></m:f>",
                        type_xml,
                        self.build_ctrl_pr(&color_hex),
                        num,
                        den
                    )
                }
                "msqrt" => {
                    let inner = self.ensure_non_empty(
                        self.compile_sequence(&node.children, &color_hex),
                        &color_hex,
                    );
                    format!(
                        r#"<m:rad><m:radPr><m:degHide m:val="1"/>{}</m:radPr><m:deg/><m:e>{}</m:e></m:rad>"#,
                        self.build_ctrl_pr(&color_hex),
                        inner
                    )
                }
                "mroot" => {
                    let base = self.ensure_non_empty(
                        node.children
                            .first()
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    let deg = self.ensure_non_empty(
                        node.children
                            .get(1)
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    format!(
                        "<m:rad><m:radPr>{}</m:radPr><m:deg>{}</m:deg><m:e>{}</m:e></m:rad>",
                        self.build_ctrl_pr(&color_hex),
                        deg,
                        base
                    )
                }
                "msup" => {
                    let base = self.ensure_non_empty(
                        node.children
                            .first()
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    let sup = self.ensure_non_empty(
                        node.children
                            .get(1)
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    format!(
                        "<m:sSup><m:sSupPr>{}</m:sSupPr><m:e>{}</m:e><m:sup>{}</m:sup></m:sSup>",
                        self.build_ctrl_pr(&color_hex),
                        base,
                        sup
                    )
                }
                "msub" => {
                    let base = self.ensure_non_empty(
                        node.children
                            .first()
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    let sub = self.ensure_non_empty(
                        node.children
                            .get(1)
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    format!(
                        "<m:sSub><m:sSubPr>{}</m:sSubPr><m:e>{}</m:e><m:sub>{}</m:sub></m:sSub>",
                        self.build_ctrl_pr(&color_hex),
                        base,
                        sub
                    )
                }
                "msubsup" => {
                    let base = self.ensure_non_empty(
                        node.children
                            .first()
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    let sub = self.ensure_non_empty(
                        node.children
                            .get(1)
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    let sup = self.ensure_non_empty(
                        node.children
                            .get(2)
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    format!(
                        "<m:sSubSup><m:sSubSupPr>{}</m:sSubSupPr><m:e>{}</m:e><m:sub>{}</m:sub><m:sup>{}</m:sup></m:sSubSup>",
                        self.build_ctrl_pr(&color_hex),
                        base,
                        sub,
                        sup
                    )
                }
                "mover" => {
                    let base = self.ensure_non_empty(
                        node.children
                            .first()
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    let over_node = node.children.get(1);
                    if let Some(acc) = over_node.and_then(|n| accent_char(&n.flat_text())) {
                        return format!(
                            r#"<m:acc><m:accPr><m:chr m:val="{}"/>{}</m:accPr><m:e>{}</m:e></m:acc>"#,
                            escape_xml(acc),
                            self.build_ctrl_pr(&color_hex),
                            base
                        );
                    }
                    let lim = self.ensure_non_empty(
                        over_node
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    format!(
                        "<m:limUpp><m:limUppPr>{}</m:limUppPr><m:e>{}</m:e><m:lim>{}</m:lim></m:limUpp>",
                        self.build_ctrl_pr(&color_hex),
                        base,
                        lim
                    )
                }
                "munder" => {
                    let base = self.ensure_non_empty(
                        node.children
                            .first()
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    let lim = self.ensure_non_empty(
                        node.children
                            .get(1)
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    format!(
                        "<m:limLow><m:limLowPr>{}</m:limLowPr><m:e>{}</m:e><m:lim>{}</m:lim></m:limLow>",
                        self.build_ctrl_pr(&color_hex),
                        base,
                        lim
                    )
                }
                "munderover" => {
                    let base = self.ensure_non_empty(
                        node.children
                            .first()
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    let sub = self.ensure_non_empty(
                        node.children
                            .get(1)
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    let sup = self.ensure_non_empty(
                        node.children
                            .get(2)
                            .map(|n| self.compile_node(n, &color_hex))
                            .unwrap_or_default(),
                        &color_hex,
                    );
                    format!(
                        "<m:limUpp><m:limUppPr>{0}</m:limUppPr><m:e><m:limLow><m:limLowPr>{0}</m:limLowPr><m:e>{1}</m:e><m:lim>{2}</m:lim></m:limLow></m:e><m:lim>{3}</m:lim></m:limUpp>",
                        self.build_ctrl_pr(&color_hex),
                        base,
                        sub,
                        sup
                    )
                }
                "mtable" => {
                    let rows_xml: String = node
                        .children
                        .iter()
                        .filter(|r| r.tag == "mtr" || r.tag == "mlabeledtr")
                        .map(|row| {
                            let cells_xml: String = row
                                .children
                                .iter()
                                .filter(|c| c.tag == "mtd")
                                .map(|cell| {
                                    format!(
                                        "<m:e>{}</m:e>",
                                        self.ensure_non_empty(
                                            self.compile_sequence(&cell.children, &color_hex),
                                            &color_hex
                                        )
                                    )
                                })
                                .collect();
                            format!("<m:mr>{cells_xml}</m:mr>")
                        })
                        .collect();
                    if rows_xml.is_empty() {
                        String::new()
                    } else {
                        format!(
                            "<m:m><m:mPr>{}</m:mPr>{}</m:m>",
                            self.build_ctrl_pr(&color_hex),
                            rows_xml
                        )
                    }
                }
                "menclose" => {
                    let inner = self.ensure_non_empty(
                        self.compile_sequence(&node.children, &color_hex),
                        &color_hex,
                    );
                    format!(
                        "<m:borderBox><m:borderBoxPr>{}</m:borderBoxPr><m:e>{}</m:e></m:borderBox>",
                        self.build_ctrl_pr(&color_hex),
                        inner
                    )
                }
                "mfenced" => {
                    let open = node.attrs.get("open").map(String::as_str).unwrap_or("(");
                    let close = node.attrs.get("close").map(String::as_str).unwrap_or(")");
                    let inner = self.ensure_non_empty(
                        self.compile_sequence(&node.children, &color_hex),
                        &color_hex,
                    );
                    format!(
                        r#"<m:d><m:dPr><m:begChr m:val="{}"/><m:endChr m:val="{}"/>{}</m:dPr><m:e>{}</m:e></m:d>"#,
                        escape_xml(open),
                        escape_xml(close),
                        self.build_ctrl_pr(&color_hex),
                        inner
                    )
                }
                _ => {
                    if !node.children.is_empty() {
                        self.compile_sequence(&node.children, &color_hex)
                    } else if let Some(t) = &node.text {
                        self.build_math_run(t.trim(), &color_hex, None, false)
                    } else {
                        String::new()
                    }
                }
            }
        }
    }

    let ctx = Ctx { sz_hundredths };
    let inner_math_xml = ctx.compile_node(&ast, &root_color_hex);
    if inner_math_xml.trim().is_empty() {
        return None;
    }

    let fb = mathml_to_readable_unicode(mathml);
    Some(InnerCompiled {
        inner_math_xml,
        fallback_text: if fb.is_empty() {
            "Formula".to_string()
        } else {
            fb
        },
        sz_hundredths,
        color_hex: root_color_hex,
    })
}

fn build_fallback_run_xml(text: &str, sz_hundredths: i64, color_hex: &str) -> String {
    let preserve = if text.starts_with(char::is_whitespace) || text.ends_with(char::is_whitespace) {
        r#" xml:space="preserve""#
    } else {
        ""
    };
    format!(
        r#"<a:r><a:rPr lang="en-US" sz="{}" i="1" dirty="0"><a:solidFill><a:srgbClr val="{}"/></a:solidFill>{}<a:ea typeface="Cambria Math"/><a:cs typeface="Cambria Math"/></a:rPr><a:t{}>{}</a:t></a:r>"#,
        sz_hundredths,
        color_hex,
        CAMBRIA_MATH_LATIN_TAG,
        preserve,
        escape_xml(text)
    )
}

fn build_end_para_rpr(sz_hundredths: i64, color_hex: &str) -> String {
    format!(
        r#"<a:endParaRPr lang="en-US" sz="{}" dirty="0"><a:solidFill><a:srgbClr val="{}"/></a:solidFill>{}</a:endParaRPr>"#,
        sz_hundredths, color_hex, CAMBRIA_MATH_LATIN_TAG
    )
}

/// Compiles Presentation MathML into a schema-valid INLINE PowerPoint `<a14:m>` equation
/// strictly conforming to `[MS-ODRAWXML]` §2.2.4.1 (`CT_TextMath` REQUIRES `<m:oMathPara>`
/// inside `<a14:m>`, placed directly under `<a:p>` while `<mc:AlternateContent>` wraps the
/// outer shape/table/group at `<p:spTree>` level!).
pub fn compile_mathml_to_inline_omml(
    mathml: &str,
    opts: &MathOmmlOptions,
) -> Option<CompiledInlineOmml> {
    let compiled = compile_inner_omml(mathml, opts)?;
    let omml_xml = format!(
        r#"<a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main"><m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMath>{}</m:oMath></m:oMathPara></a14:m>"#,
        compiled.inner_math_xml
    );
    let fallback_run_xml = build_fallback_run_xml(
        &compiled.fallback_text,
        compiled.sz_hundredths,
        &compiled.color_hex,
    );
    Some(CompiledInlineOmml {
        omml_xml,
        fallback_run_xml,
        fallback_text: compiled.fallback_text,
    })
}

/// Compiles Presentation MathML into a schema-valid DISPLAY PowerPoint equation paragraph
/// plus its clean Unicode `<mc:Fallback>` paragraph.
pub fn compile_mathml_to_display_omml(
    mathml: &str,
    opts: &MathOmmlOptions,
) -> Option<CompiledDisplayOmml> {
    let compiled = compile_inner_omml(mathml, opts)?;
    let algn = match opts.align {
        TextAlign::Left | TextAlign::Justify => "l",
        TextAlign::Center => "ctr",
        TextAlign::Right => "r",
    };
    let jc = match opts.align {
        TextAlign::Left | TextAlign::Justify => "left",
        TextAlign::Center => "centerGroup",
        TextAlign::Right => "right",
    };
    let end_para = build_end_para_rpr(compiled.sz_hundredths, &compiled.color_hex);

    let omml_paragraph_xml = format!(
        r#"<a:p><a:pPr algn="{algn}"/><a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main"><m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"><m:oMathParaPr><m:jc m:val="{jc}"/></m:oMathParaPr><m:oMath>{inner}</m:oMath></m:oMathPara></a14:m>{end_para}</a:p>"#,
        inner = compiled.inner_math_xml
    );

    let fallback_paragraph_xml = format!(
        r#"<a:p><a:pPr algn="{algn}"/>{}{end_para}</a:p>"#,
        build_fallback_run_xml(
            &compiled.fallback_text,
            compiled.sz_hundredths,
            &compiled.color_hex
        )
    );

    Some(CompiledDisplayOmml {
        omml_paragraph_xml,
        fallback_paragraph_xml,
        fallback_text: compiled.fallback_text,
    })
}

pub fn compile_mathml_to_drawing_omml_paragraph(
    mathml: &str,
    opts: &MathOmmlOptions,
) -> Option<String> {
    compile_mathml_to_display_omml(mathml, opts).map(|c| c.omml_paragraph_xml)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compiles_inline_math_with_mandatory_omathpara_and_unicode_script_symbols() {
        let mml = r#"<math xmlns="http://www.w3.org/1998/Math/MathML">
          <semantics>
            <mrow>
              <mi>x</mi><mo>∈</mo><msup><mi mathvariant="double-struck">R</mi><mi>d</mi></msup>
              <mo>,</mo>
              <mi mathvariant="script">L</mi>
              <mo>=</mo>
              <mfrac><mrow><mi>a</mi><mo>+</mo><mi>b</mi></mrow><msqrt><mi>c</mi></msqrt></mfrac>
            </mrow>
            <annotation encoding="application/x-tex">x \in \mathbb{R}^d</annotation>
          </semantics>
        </math>"#;

        let res = compile_mathml_to_inline_omml(
            mml,
            &MathOmmlOptions {
                font_size_pt: 14.0,
                color: RgbaColor::opaque("E2E8F0"),
                align: TextAlign::Left,
            },
        )
        .unwrap();

        // Mandatory [MS-ODRAWXML] nesting: <a14:m><m:oMathPara><m:oMath>
        assert!(res.omml_xml.starts_with("<a14:m "));
        assert!(res.omml_xml.contains("<m:oMathPara "));
        assert!(res.omml_xml.contains("<m:oMath>"));
        assert!(!res.omml_xml.contains("mc:AlternateContent"));
        assert!(!res.omml_xml.contains("\\mathbb"));
        // WPS & Office unified Unicode mathematical alphanumeric glyphs
        assert!(res.omml_xml.contains("ℝ"));
        assert!(res.omml_xml.contains("ℒ"));
        // Structural ctrlPr color inheritance
        assert!(res.omml_xml.contains(r#"<m:fPr><m:ctrlPr><a:rPr lang="en-US" sz="1400" dirty="0"><a:solidFill><a:srgbClr val="E2E8F0"/>"#));
        assert!(res.fallback_text.contains("ℝᵈ"));
        assert!(res.fallback_text.contains("ℒ"));
    }

    #[test]
    fn compiles_display_nary_sum_and_matrix_and_argmin_spacing() {
        let mml = r#"<math xmlns="http://www.w3.org/1998/Math/MathML" display="block">
          <mrow>
            <mo>arg</mo>
            <munder><mo>min</mo><mi>θ</mi></munder>
            <munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover>
            <mfenced open="(" close=")">
              <mtable>
                <mtr><mtd><mi>a</mi></mtd><mtd><mi>b</mi></mtd></mtr>
                <mtr><mtd><mi>c</mi></mtd><mtd><mi>d</mi></mtd></mtr>
              </mtable>
            </mfenced>
          </mrow>
        </math>"#;

        let res = compile_mathml_to_display_omml(
            mml,
            &MathOmmlOptions {
                font_size_pt: 18.0,
                color: RgbaColor::opaque("0F172A"),
                align: TextAlign::Center,
            },
        )
        .unwrap();

        assert!(res.omml_paragraph_xml.contains(r#"<m:jc m:val="centerGroup"/>"#));
        assert!(res.omml_paragraph_xml.contains("<m:nary>"));
        assert!(res.omml_paragraph_xml.contains("<m:m>"));
        assert!(res.omml_paragraph_xml.contains("\u{2009}")); // thin space between arg & min
        assert!(res.omml_paragraph_xml.contains("<a:endParaRPr"));
        assert!(!res.fallback_paragraph_xml.contains("a14:m"));
    }
}
