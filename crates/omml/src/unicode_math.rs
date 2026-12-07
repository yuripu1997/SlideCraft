use crate::parser::{parse_mathml_to_ast, MmlNode};

/// Maps ASCII Latin letters to Unicode Mathematical Alphanumeric Symbols for `script`,
/// `double-struck`, and `fraktur` variants so BOTH Microsoft Office AND WPS Office render
/// calligraphic / blackboard-bold glyphs (e.g. ℝ, ℒ, ℳ, 𝒫, 𝒯) cleanly and identically!
pub fn map_math_alphabet_unicode(text: &str, variant: &str) -> Option<String> {
    let mut out = String::with_capacity(text.len() * 4);
    let mut mapped_any = false;

    for ch in text.chars() {
        let mapped = match variant {
            "double-struck" => map_double_struck(ch),
            "script" | "bold-script" => map_script(ch),
            "fraktur" | "bold-fraktur" => map_fraktur(ch),
            _ => None,
        };
        if let Some(m) = mapped {
            out.push(m);
            mapped_any = true;
        } else {
            out.push(ch);
        }
    }

    if mapped_any {
        Some(out)
    } else {
        None
    }
}

fn map_double_struck(ch: char) -> Option<char> {
    Some(match ch {
        'C' => '\u{2102}', // ℂ
        'H' => '\u{210D}', // ℍ
        'N' => '\u{2115}', // ℕ
        'P' => '\u{2119}', // ℙ
        'Q' => '\u{211A}', // ℚ
        'R' => '\u{211D}', // ℝ
        'Z' => '\u{2124}', // ℤ
        'A'..='Z' => char::from_u32(0x1D538 + (ch as u32 - 'A' as u32))?,
        'a'..='z' => char::from_u32(0x1D552 + (ch as u32 - 'a' as u32))?,
        '0'..='9' => char::from_u32(0x1D7D8 + (ch as u32 - '0' as u32))?,
        _ => return None,
    })
}

fn map_script(ch: char) -> Option<char> {
    Some(match ch {
        'B' => '\u{212C}', // ℬ
        'E' => '\u{2130}', // ℰ
        'F' => '\u{2131}', // ℱ
        'H' => '\u{210B}', // ℋ
        'I' => '\u{2110}', // ℐ
        'L' => '\u{2112}', // ℒ
        'M' => '\u{2133}', // ℳ
        'R' => '\u{211B}', // ℛ
        'e' => '\u{212F}', // ℯ
        'g' => '\u{210A}', // ℊ
        'o' => '\u{2134}', // ℴ
        'A'..='Z' => char::from_u32(0x1D49C + (ch as u32 - 'A' as u32))?,
        'a'..='z' => char::from_u32(0x1D4B6 + (ch as u32 - 'a' as u32))?,
        _ => return None,
    })
}

fn map_fraktur(ch: char) -> Option<char> {
    Some(match ch {
        'C' => '\u{212D}', // ℭ
        'H' => '\u{210C}', // ℌ
        'I' => '\u{2111}', // ℑ
        'R' => '\u{211C}', // ℜ
        'Z' => '\u{2128}', // ℨ
        'A'..='Z' => char::from_u32(0x1D504 + (ch as u32 - 'A' as u32))?,
        'a'..='z' => char::from_u32(0x1D51E + (ch as u32 - 'a' as u32))?,
        _ => return None,
    })
}

fn sup_char(c: char) -> Option<char> {
    Some(match c {
        '0' => '⁰',
        '1' => '¹',
        '2' => '²',
        '3' => '³',
        '4' => '⁴',
        '5' => '⁵',
        '6' => '⁶',
        '7' => '⁷',
        '8' => '⁸',
        '9' => '⁹',
        '+' => '⁺',
        '-' | '−' => '⁻',
        '=' => '⁼',
        '(' => '⁽',
        ')' => '⁾',
        'n' => 'ⁿ',
        'i' => 'ⁱ',
        'k' => 'ᵏ',
        't' => 'ᵗ',
        'T' => 'ᵀ',
        'd' => 'ᵈ',
        '*' | '∗' => '*',
        _ => return None,
    })
}

fn sub_char(c: char) -> Option<char> {
    Some(match c {
        '0' => '₀',
        '1' => '₁',
        '2' => '₂',
        '3' => '₃',
        '4' => '₄',
        '5' => '₅',
        '6' => '₆',
        '7' => '₇',
        '8' => '₈',
        '9' => '₉',
        '+' => '₊',
        '-' | '−' => '₋',
        '=' => '₌',
        '(' => '₍',
        ')' => '₎',
        'a' => 'ₐ',
        'e' => 'ₑ',
        'i' => 'ᵢ',
        'j' => 'ⱼ',
        'k' => 'ₖ',
        'm' => 'ₘ',
        'n' => 'ₙ',
        'o' => 'ₒ',
        'p' => 'ₚ',
        'r' => 'ᵣ',
        's' => 'ₛ',
        't' => 'ₜ',
        'u' => 'ᵤ',
        'v' => 'ᵥ',
        'x' => 'ₓ',
        _ => return None,
    })
}

fn to_script_unicode(text: &str, is_sup: bool) -> String {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let mut converted = String::new();
    for ch in trimmed.chars() {
        let mapped = if is_sup { sup_char(ch) } else { sub_char(ch) };
        match mapped {
            Some(m) => converted.push(m),
            None => {
                let prefix = if is_sup { '^' } else { '_' };
                return if trimmed.chars().count() == 1 {
                    format!("{prefix}{trimmed}")
                } else {
                    format!("{prefix}({trimmed})")
                };
            }
        }
    }
    converted
}

pub fn accent_char(s: &str) -> Option<&'static str> {
    Some(match s.trim() {
        "^" | "ˆ" | "\u{0302}" => "\u{0302}",
        "~" | "˜" | "\u{0303}" => "\u{0303}",
        "¯" | "‾" | "-" | "\u{0304}" => "\u{0304}",
        "→" | "\u{20D7}" => "\u{20D7}",
        "˙" | "." | "\u{0307}" => "\u{0307}",
        "¨" | ".." | "\u{0308}" => "\u{0308}",
        "ˇ" | "\u{030C}" => "\u{030C}",
        "´" | "\u{0301}" => "\u{0301}",
        _ => return None,
    })
}

fn strip_invisible_ops(s: &str) -> String {
    s.chars()
        .filter(|c| !matches!(c, '\u{2061}' | '\u{2062}' | '\u{2063}' | '\u{2064}'))
        .collect()
}

/// Converts Presentation MathML into a clean, readable Unicode fallback string
/// (stripping `<annotation>` LaTeX duplicates and invisible operators).
pub fn mathml_to_readable_unicode(mathml: &str) -> String {
    let Some(ast) = parse_mathml_to_ast(mathml) else {
        return String::new();
    };

    fn walk(node: &MmlNode) -> String {
        match node.tag.as_str() {
            "annotation" | "annotation-xml" | "mphantom" => String::new(),
            "semantics" => node
                .children
                .iter()
                .filter(|c| c.tag != "annotation" && c.tag != "annotation-xml")
                .map(walk)
                .collect::<Vec<_>>()
                .join(""),
            "mspace" => {
                let w = node
                    .attrs
                    .get("width")
                    .and_then(|s| s.trim_end_matches("em").trim().parse::<f64>().ok())
                    .unwrap_or(0.0);
                if w >= 0.15 { " ".into() } else { String::new() }
            }
            "mi" | "mn" | "mo" | "mtext" => {
                let raw = strip_invisible_ops(&node.flat_text());
                if let Some(variant) = node.attrs.get("mathvariant") {
                    if let Some(mapped) = map_math_alphabet_unicode(&raw, &variant.to_ascii_lowercase()) {
                        return mapped;
                    }
                }
                raw
            }
            "mfrac" => {
                let num = node.children.first().map(walk).unwrap_or_default().trim().to_string();
                let den = node.children.get(1).map(walk).unwrap_or_default().trim().to_string();
                let n = if num.chars().count() > 1 { format!("({num})") } else { num };
                let d = if den.chars().count() > 1 { format!("({den})") } else { den };
                format!("{n}/{d}")
            }
            "msqrt" => {
                let inner: String = node.children.iter().map(walk).collect();
                format!("√({})", inner.trim())
            }
            "mroot" => {
                let base = node.children.first().map(walk).unwrap_or_default();
                let deg = node.children.get(1).map(walk).unwrap_or_default();
                format!("{}√({})", to_script_unicode(&deg, true), base.trim())
            }
            "msup" => {
                let base = node.children.first().map(walk).unwrap_or_default();
                let sup = node.children.get(1).map(walk).unwrap_or_default();
                format!("{}{}", base.trim(), to_script_unicode(&sup, true))
            }
            "msub" => {
                let base = node.children.first().map(walk).unwrap_or_default();
                let sub = node.children.get(1).map(walk).unwrap_or_default();
                format!("{}{}", base.trim(), to_script_unicode(&sub, false))
            }
            "msubsup" => {
                let base = node.children.first().map(walk).unwrap_or_default();
                let sub = node.children.get(1).map(walk).unwrap_or_default();
                let sup = node.children.get(2).map(walk).unwrap_or_default();
                format!(
                    "{}{}{}",
                    base.trim(),
                    to_script_unicode(&sub, false),
                    to_script_unicode(&sup, true)
                )
            }
            "munder" => {
                let base = node.children.first().map(walk).unwrap_or_default();
                let sub = node.children.get(1).map(walk).unwrap_or_default();
                format!("{}{}", base.trim(), to_script_unicode(&sub, false))
            }
            "mover" => {
                let base = node.children.first().map(walk).unwrap_or_default();
                let over = node.children.get(1).map(walk).unwrap_or_default();
                if let Some(acc) = accent_char(&over) {
                    format!("{}{}", base.trim(), acc)
                } else {
                    format!("{}^({})", base.trim(), over.trim())
                }
            }
            "munderover" => {
                let base = node.children.first().map(walk).unwrap_or_default();
                let sub = node.children.get(1).map(walk).unwrap_or_default();
                let sup = node.children.get(2).map(walk).unwrap_or_default();
                format!(
                    "{}_{}^{}",
                    base.trim(),
                    sub.trim(),
                    sup.trim()
                )
            }
            "mfenced" => {
                let open = node.attrs.get("open").map(String::as_str).unwrap_or("(");
                let close = node.attrs.get("close").map(String::as_str).unwrap_or(")");
                let inner: String = node.children.iter().map(walk).collect();
                format!("{open}{inner}{close}")
            }
            "mtable" => node
                .children
                .iter()
                .filter(|r| r.tag == "mtr" || r.tag == "mlabeledtr")
                .map(|row| {
                    row.children
                        .iter()
                        .filter(|c| c.tag == "mtd")
                        .map(|c| walk(c).trim().to_string())
                        .collect::<Vec<_>>()
                        .join(", ")
                })
                .collect::<Vec<_>>()
                .join("; "),
            _ => {
                if !node.children.is_empty() {
                    node.children.iter().map(walk).collect()
                } else {
                    strip_invisible_ops(node.text.as_deref().unwrap_or(""))
                }
            }
        }
    }

    let raw = walk(&ast);
    raw.split_whitespace().collect::<Vec<_>>().join(" ")
}
