use crate::types::{FillStyle, GradientStop, LinearGradientFill, RgbaColor, ShadowStyle};

fn clamp01(v: f64) -> f64 {
    v.clamp(0.0, 1.0)
}

pub fn rgb_to_hex(r: f64, g: f64, b: f64) -> String {
    let clamp_byte = |v: f64| -> u8 { v.round().clamp(0.0, 255.0) as u8 };
    format!(
        "{:02X}{:02X}{:02X}",
        clamp_byte(r),
        clamp_byte(g),
        clamp_byte(b)
    )
}

fn parse_alpha_token(raw: Option<&str>) -> f64 {
    let Some(t) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return 1.0;
    };
    let val = if let Some(pct) = t.strip_suffix('%') {
        pct.trim().parse::<f64>().ok().map(|v| v / 100.0)
    } else {
        t.parse::<f64>().ok()
    };
    match val {
        Some(v) if v.is_finite() => clamp01((v * 1000.0).round() / 1000.0),
        _ => 1.0,
    }
}

fn linear_to_srgb_byte(c: f64) -> f64 {
    let clamped = clamp01(c);
    let srgb = if clamped <= 0.003_130_8 {
        12.92 * clamped
    } else {
        1.055 * clamped.powf(1.0 / 2.4) - 0.055
    };
    (clamp01(srgb) * 255.0).round()
}

fn oklab_to_rgb(l_in: f64, a: f64, b: f64) -> (f64, f64, f64) {
    let l_ = l_in + 0.396_337_777_4 * a + 0.215_803_757_3 * b;
    let m_ = l_in - 0.105_561_345_8 * a - 0.063_854_172_8 * b;
    let s_ = l_in - 0.089_484_177_5 * a - 1.291_485_548 * b;

    let l = l_ * l_ * l_;
    let m = m_ * m_ * m_;
    let s = s_ * s_ * s_;

    let lin_r = 4.076_741_662_1 * l - 3.307_711_591_3 * m + 0.230_969_929_2 * s;
    let lin_g = -1.268_438_004_6 * l + 2.609_757_401_1 * m - 0.341_319_396_5 * s;
    let lin_b = -0.004_196_086_3 * l - 0.703_418_614_7 * m + 1.707_614_701 * s;

    (
        linear_to_srgb_byte(lin_r),
        linear_to_srgb_byte(lin_g),
        linear_to_srgb_byte(lin_b),
    )
}

fn hsl_to_rgb(h_deg: f64, s_pct: f64, l_pct: f64) -> (f64, f64, f64) {
    let h = ((h_deg % 360.0) + 360.0) % 360.0 / 360.0;
    let s = clamp01(s_pct / 100.0);
    let l = clamp01(l_pct / 100.0);

    if s == 0.0 {
        let v = (l * 255.0).round();
        return (v, v, v);
    }
    let q = if l < 0.5 {
        l * (1.0 + s)
    } else {
        l + s - l * s
    };
    let p = 2.0 * l - q;
    let hue2rgb = |mut t: f64| -> f64 {
        if t < 0.0 {
            t += 1.0;
        }
        if t > 1.0 {
            t -= 1.0;
        }
        if t < 1.0 / 6.0 {
            return p + (q - p) * 6.0 * t;
        }
        if t < 0.5 {
            return q;
        }
        if t < 2.0 / 3.0 {
            return p + (q - p) * (2.0 / 3.0 - t) * 6.0;
        }
        p
    };
    (
        (hue2rgb(h + 1.0 / 3.0) * 255.0).round(),
        (hue2rgb(h) * 255.0).round(),
        (hue2rgb(h - 1.0 / 3.0) * 255.0).round(),
    )
}

fn named_css_color(name: &str) -> Option<&'static str> {
    Some(match name {
        "white" => "FFFFFF",
        "black" => "000000",
        "red" => "FF0000",
        "green" => "008000",
        "blue" => "0000FF",
        "yellow" => "FFFF00",
        "cyan" | "aqua" => "00FFFF",
        "magenta" | "fuchsia" => "FF00FF",
        "orange" => "FFA500",
        "purple" => "800080",
        "pink" => "FFC0CB",
        "gray" | "grey" => "808080",
        "silver" => "C0C0C0",
        "navy" => "000080",
        "teal" => "008080",
        "gold" => "FFD700",
        "indigo" => "4B0082",
        "violet" => "EE82EE",
        "coral" => "FF7F50",
        "tomato" => "FF6347",
        "crimson" => "DC143C",
        "lime" => "00FF00",
        "maroon" => "800000",
        "olive" => "808000",
        "steelblue" => "4682B4",
        "slategray" | "slategrey" => "708090",
        "darkgray" | "darkgrey" => "A9A9A9",
        "lightgray" | "lightgrey" => "D3D3D3",
        "whitesmoke" => "F5F5F5",
        "ivory" => "FFFFF0",
        "beige" => "F5F5DC",
        _ => return None,
    })
}

fn parse_angle_deg(tok: &str) -> Option<f64> {
    let t = tok.trim();
    if t == "none" {
        return Some(0.0);
    }
    if let Some(v) = t.strip_suffix("deg") {
        return v.trim().parse::<f64>().ok();
    }
    if let Some(v) = t.strip_suffix("turn") {
        return v.trim().parse::<f64>().ok().map(|n| n * 360.0);
    }
    if let Some(v) = t.strip_suffix("rad") {
        return v.trim().parse::<f64>().ok().map(|n| n.to_degrees());
    }
    if let Some(v) = t.strip_suffix("grad") {
        return v.trim().parse::<f64>().ok().map(|n| n * 0.9);
    }
    t.parse::<f64>().ok()
}

/// Converts CSS gradient angle (0deg = Up, 90deg = Right, 180deg = Down)
/// to OOXML DrawingML clockwise angle (0deg = Right, 90deg = Down, 270deg = Up).
pub fn css_gradient_angle_to_ooxml(css_deg: f64) -> f64 {
    let normalized = ((css_deg - 90.0) % 360.0 + 360.0) % 360.0;
    (normalized * 100.0).round() / 100.0
}

fn split_channels_and_alpha(inner: &str) -> (Vec<&str>, Option<&str>) {
    let (main_part, alpha_part) = match inner.split_once('/') {
        Some((l, r)) => (l.trim(), Some(r.trim())),
        None => (inner.trim(), None),
    };
    let tokens: Vec<&str> = if main_part.contains(',') {
        main_part
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect()
    } else {
        main_part.split_whitespace().collect()
    };
    (tokens, alpha_part)
}

/// Parses CSS Color Level 3 & Level 4 formats into normalized `RgbaColor`:
/// `#hex`, `rgb()`/`rgba()`, `hsl()`/`hsla()`, `color(srgb ...)`, `color(display-p3 ...)`,
/// `oklch()`, `oklab()`, and CSS named colors.
pub fn parse_css_color(input: &str) -> Option<RgbaColor> {
    let s = input.trim().to_ascii_lowercase();
    if s.is_empty() || s == "transparent" || s == "none" {
        return Some(RgbaColor::new("000000", 0.0));
    }

    if let Some(hex) = named_css_color(&s) {
        return Some(RgbaColor::opaque(hex));
    }

    if let Some(raw) = s.strip_prefix('#') {
        if raw.chars().all(|c| c.is_ascii_hexdigit()) {
            let bytes = raw.as_bytes();
            match bytes.len() {
                3 => {
                    let mut hex = String::with_capacity(6);
                    for &b in bytes {
                        let ch = (b as char).to_ascii_uppercase();
                        hex.push(ch);
                        hex.push(ch);
                    }
                    return Some(RgbaColor::opaque(hex));
                }
                4 => {
                    let mut hex = String::with_capacity(6);
                    for &b in &bytes[..3] {
                        let ch = (b as char).to_ascii_uppercase();
                        hex.push(ch);
                        hex.push(ch);
                    }
                    let a_hex = format!("{}{}", bytes[3] as char, bytes[3] as char);
                    let a = u8::from_str_radix(&a_hex, 16).ok()? as f64 / 255.0;
                    return Some(RgbaColor::new(hex, (a * 1000.0).round() / 1000.0));
                }
                6 => return Some(RgbaColor::opaque(raw.to_ascii_uppercase())),
                8 => {
                    let hex = raw[..6].to_ascii_uppercase();
                    let a = u8::from_str_radix(&raw[6..8], 16).ok()? as f64 / 255.0;
                    return Some(RgbaColor::new(hex, (a * 1000.0).round() / 1000.0));
                }
                _ => {}
            }
        }
        return None;
    }

    // Functional colors: `fn(...)`
    let open = s.find('(')?;
    if !s.ends_with(')') {
        return None;
    }
    let fn_name = s[..open].trim();
    let inner = s[open + 1..s.len() - 1].trim();

    match fn_name {
        "rgb" | "rgba" => {
            let (tokens, slash_alpha) = split_channels_and_alpha(inner);
            if tokens.len() < 3 {
                return None;
            }
            let parse_ch = |tok: &str| -> Option<f64> {
                if let Some(p) = tok.strip_suffix('%') {
                    p.parse::<f64>().ok().map(|v| (v / 100.0) * 255.0)
                } else {
                    tok.parse::<f64>().ok()
                }
            };
            let r = parse_ch(tokens[0])?;
            let g = parse_ch(tokens[1])?;
            let b = parse_ch(tokens[2])?;
            let alpha_tok = slash_alpha.or_else(|| tokens.get(3).copied());
            Some(RgbaColor::new(
                rgb_to_hex(r, g, b),
                parse_alpha_token(alpha_tok),
            ))
        }
        "color" => {
            let (tokens, slash_alpha) = split_channels_and_alpha(inner);
            if tokens.len() < 4 {
                return None;
            }
            let space = tokens[0];
            if !matches!(space, "srgb" | "srgb-linear" | "display-p3") {
                return None;
            }
            let is_linear = space == "srgb-linear";
            let parse_f = |tok: &str| -> Option<f64> {
                if let Some(p) = tok.strip_suffix('%') {
                    p.parse::<f64>().ok().map(|v| v / 100.0)
                } else {
                    tok.parse::<f64>().ok()
                }
            };
            let rf = parse_f(tokens[1])?;
            let gf = parse_f(tokens[2])?;
            let bf = parse_f(tokens[3])?;
            let (r, g, b) = if is_linear {
                (
                    linear_to_srgb_byte(rf),
                    linear_to_srgb_byte(gf),
                    linear_to_srgb_byte(bf),
                )
            } else {
                (
                    (clamp01(rf) * 255.0).round(),
                    (clamp01(gf) * 255.0).round(),
                    (clamp01(bf) * 255.0).round(),
                )
            };
            Some(RgbaColor::new(
                rgb_to_hex(r, g, b),
                parse_alpha_token(slash_alpha),
            ))
        }
        "hsl" | "hsla" => {
            let (tokens, slash_alpha) = split_channels_and_alpha(inner);
            if tokens.len() < 3 {
                return None;
            }
            let h = parse_angle_deg(tokens[0])?;
            let s_pct = tokens[1].strip_suffix('%')?.parse::<f64>().ok()?;
            let l_pct = tokens[2].strip_suffix('%')?.parse::<f64>().ok()?;
            let (r, g, b) = hsl_to_rgb(h, s_pct, l_pct);
            let alpha_tok = slash_alpha.or_else(|| tokens.get(3).copied());
            Some(RgbaColor::new(
                rgb_to_hex(r, g, b),
                parse_alpha_token(alpha_tok),
            ))
        }
        "oklch" => {
            let (tokens, slash_alpha) = split_channels_and_alpha(inner);
            if tokens.len() < 3 {
                return None;
            }
            let l_val = if let Some(p) = tokens[0].strip_suffix('%') {
                p.parse::<f64>().ok()? / 100.0
            } else {
                tokens[0].parse::<f64>().ok()?
            };
            let c_val = if let Some(p) = tokens[1].strip_suffix('%') {
                (p.parse::<f64>().ok()? / 100.0) * 0.4
            } else {
                tokens[1].parse::<f64>().ok()?
            };
            let h_deg = parse_angle_deg(tokens[2])?;
            let h_rad = h_deg.to_radians();
            let (r, g, b) = oklab_to_rgb(l_val, c_val * h_rad.cos(), c_val * h_rad.sin());
            Some(RgbaColor::new(
                rgb_to_hex(r, g, b),
                parse_alpha_token(slash_alpha),
            ))
        }
        "oklab" => {
            let (tokens, slash_alpha) = split_channels_and_alpha(inner);
            if tokens.len() < 3 {
                return None;
            }
            let l_val = if let Some(p) = tokens[0].strip_suffix('%') {
                p.parse::<f64>().ok()? / 100.0
            } else {
                tokens[0].parse::<f64>().ok()?
            };
            let parse_ab = |tok: &str| -> Option<f64> {
                if let Some(p) = tok.strip_suffix('%') {
                    p.parse::<f64>().ok().map(|v| (v / 100.0) * 0.4)
                } else {
                    tok.parse::<f64>().ok()
                }
            };
            let a_val = parse_ab(tokens[1])?;
            let b_val = parse_ab(tokens[2])?;
            let (r, g, b) = oklab_to_rgb(l_val, a_val, b_val);
            Some(RgbaColor::new(
                rgb_to_hex(r, g, b),
                parse_alpha_token(slash_alpha),
            ))
        }
        _ => None,
    }
}

/// Splits top-level comma-separated CSS arguments without splitting inside parentheses.
pub fn split_css_top_level_commas(input: &str) -> Vec<String> {
    let mut parts = Vec::new();
    let mut depth: usize = 0;
    let mut current = String::new();
    for ch in input.chars() {
        match ch {
            '(' => {
                depth += 1;
                current.push(ch);
            }
            ')' => {
                depth = depth.saturating_sub(1);
                current.push(ch);
            }
            ',' if depth == 0 => {
                parts.push(current.trim().to_string());
                current.clear();
            }
            _ => current.push(ch),
        }
    }
    if !current.trim().is_empty() {
        parts.push(current.trim().to_string());
    }
    parts
}

fn direction_to_css_deg(dir: &str) -> Option<f64> {
    Some(match dir {
        "to top" => 0.0,
        "to top right" | "to right top" => 45.0,
        "to right" => 90.0,
        "to bottom right" | "to right bottom" => 135.0,
        "to bottom" => 180.0,
        "to bottom left" | "to left bottom" => 225.0,
        "to left" => 270.0,
        "to top left" | "to left top" => 315.0,
        _ => return None,
    })
}

fn strip_interpolation_clause(s: &str) -> &str {
    if let Some(idx) = s.find(" in ") {
        s[..idx].trim()
    } else {
        s.trim()
    }
}

/// Parses a single-layer CSS `linear-gradient(...)` into `LinearGradientFill`,
/// matching `transparent` stops to neighboring RGB to prevent gray banding in PowerPoint.
pub fn parse_simple_linear_gradient(bg_image: &str) -> Option<LinearGradientFill> {
    let trimmed_all = bg_image.trim();
    if trimmed_all.is_empty() || trimmed_all.eq_ignore_ascii_case("none") {
        return None;
    }
    let layers = split_css_top_level_commas(trimmed_all);
    if layers.len() != 1 {
        return None;
    }
    let layer = layers[0].trim();
    if !layer.to_ascii_lowercase().starts_with("linear-gradient(") || !layer.ends_with(')') {
        return None;
    }
    let inner = layer["linear-gradient(".len()..layer.len() - 1].trim();
    let tokens = split_css_top_level_commas(inner);
    if tokens.len() < 2 {
        return None;
    }

    let mut css_angle_deg = 180.0;
    let mut stop_start_index = 0usize;

    let first_raw = tokens[0].to_ascii_lowercase();
    let first_clean = strip_interpolation_clause(first_raw.trim());

    if first_clean.ends_with("deg")
        || first_clean.ends_with("turn")
        || first_clean.ends_with("rad")
        || first_clean.ends_with("grad")
    {
        if let Some(deg) = parse_angle_deg(first_clean) {
            css_angle_deg = deg;
            stop_start_index = 1;
        }
    } else if let Some(deg) = direction_to_css_deg(first_clean) {
        css_angle_deg = deg;
        stop_start_index = 1;
    } else if first_raw.trim().starts_with("in ") {
        stop_start_index = 1;
    }

    let raw_stops = &tokens[stop_start_index..];
    if raw_stops.len() < 2 {
        return None;
    }

    struct RawStop {
        color: RgbaColor,
        pos: Option<f64>,
    }

    let mut parsed_entries: Vec<RawStop> = Vec::new();
    for item_raw in raw_stops {
        let item = item_raw.trim();
        // Skip standalone midpoint color-hints like `35%`
        if let Some(p) = item.strip_suffix('%') {
            if p.trim().parse::<f64>().is_ok() {
                continue;
            }
        }

        // Peel trailing percentage position(s) outside parentheses
        let mut parts: Vec<&str> = Vec::new();
        let mut depth = 0usize;
        let mut start = 0usize;
        for (i, ch) in item.char_indices() {
            match ch {
                '(' => depth += 1,
                ')' => depth = depth.saturating_sub(1),
                c if c.is_whitespace() && depth == 0 => {
                    if i > start {
                        parts.push(&item[start..i]);
                    }
                    start = i + ch.len_utf8();
                }
                _ => {}
            }
        }
        if start < item.len() {
            parts.push(&item[start..]);
        }

        let mut trailing_pcts: Vec<f64> = Vec::new();
        while let Some(&last) = parts.last() {
            if let Some(p) = last.strip_suffix('%') {
                if let Ok(v) = p.parse::<f64>() {
                    trailing_pcts.push(v);
                    parts.pop();
                    continue;
                }
            }
            break;
        }
        trailing_pcts.reverse();

        let color_str = parts.join(" ");
        let c = parse_css_color(&color_str)?;
        if trailing_pcts.is_empty() {
            parsed_entries.push(RawStop {
                color: c,
                pos: None,
            });
        } else {
            for pos in trailing_pcts {
                parsed_entries.push(RawStop {
                    color: c.clone(),
                    pos: Some(pos),
                });
            }
        }
    }

    if parsed_entries.len() < 2 {
        return None;
    }

    // Match `transparent` (000000 alpha=0) stop RGB to neighboring opaque stop
    for i in 0..parsed_entries.len() {
        if parsed_entries[i].color.alpha == 0.0 && parsed_entries[i].color.hex == "000000" {
            let neighbor_hex = if i > 0 && parsed_entries[i - 1].color.alpha > 0.0 {
                Some(parsed_entries[i - 1].color.hex.clone())
            } else if i + 1 < parsed_entries.len() && parsed_entries[i + 1].color.alpha > 0.0 {
                Some(parsed_entries[i + 1].color.hex.clone())
            } else {
                None
            };
            if let Some(hex) = neighbor_hex {
                parsed_entries[i].color = RgbaColor::new(hex, 0.0);
            }
        }
    }

    let len = parsed_entries.len();
    let stops = parsed_entries
        .into_iter()
        .enumerate()
        .map(|(i, entry)| {
            let fallback = (i as f64 / (len - 1) as f64) * 100.0;
            GradientStop {
                position: entry.pos.unwrap_or_else(|| (fallback * 100.0).round() / 100.0),
                color: entry.color,
            }
        })
        .collect();

    Some(LinearGradientFill {
        css_angle_deg,
        ooxml_angle_deg: css_gradient_angle_to_ooxml(css_angle_deg),
        stops,
    })
}

/// Parses CSS `box-shadow` / `text-shadow` layers.
pub fn parse_css_shadows(shadow_str: &str) -> Vec<ShadowStyle> {
    let trimmed = shadow_str.trim();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("none") {
        return Vec::new();
    }
    let layers = split_css_top_level_commas(trimmed);
    let mut result = Vec::new();

    for layer in layers {
        let mut is_inset = false;
        let mut color = RgbaColor::new("000000", 0.35);
        let mut nums: Vec<f64> = Vec::new();

        // Tokenize top-level space-separated segments (keeping fn(...) intact)
        let mut tokens: Vec<&str> = Vec::new();
        let mut depth = 0usize;
        let mut start = 0usize;
        for (i, ch) in layer.char_indices() {
            match ch {
                '(' => depth += 1,
                ')' => depth = depth.saturating_sub(1),
                c if c.is_whitespace() && depth == 0 => {
                    if i > start {
                        tokens.push(&layer[start..i]);
                    }
                    start = i + ch.len_utf8();
                }
                _ => {}
            }
        }
        if start < layer.len() {
            tokens.push(&layer[start..]);
        }

        for tok in tokens {
            if tok.eq_ignore_ascii_case("inset") {
                is_inset = true;
                continue;
            }
            if let Some(num) = parse_css_px_token(tok) {
                nums.push(num);
                continue;
            }
            if let Some(c) = parse_css_color(tok) {
                color = c;
            }
        }

        if nums.len() >= 2 {
            result.push(ShadowStyle {
                offset_x_px: nums[0],
                offset_y_px: nums[1],
                blur_px: nums.get(2).copied().unwrap_or(0.0),
                color,
                inset: Some(is_inset),
            });
        }
    }

    result
}

fn parse_css_px_token(tok: &str) -> Option<f64> {
    let t = tok.trim();
    if t == "0" {
        return Some(0.0);
    }
    let num_part = t
        .strip_suffix("px")
        .or_else(|| t.strip_suffix("pt"))
        .or_else(|| t.strip_suffix("rem"))
        .or_else(|| t.strip_suffix("em"))?;
    num_part.parse::<f64>().ok()
}

pub fn extract_native_fill(bg_color_str: &str, bg_image_str: &str) -> Option<FillStyle> {
    if !bg_image_str.is_empty() && !bg_image_str.eq_ignore_ascii_case("none") {
        if let Some(grad) = parse_simple_linear_gradient(bg_image_str) {
            return Some(FillStyle::LinearGradient {
                css_angle_deg: grad.css_angle_deg,
                ooxml_angle_deg: grad.ooxml_angle_deg,
                stops: grad.stops,
            });
        }
    }
    if let Some(color) = parse_css_color(bg_color_str) {
        if color.alpha > 0.005 {
            return Some(FillStyle::Solid { color });
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_css_color_level_4_formats() {
        let oklch = parse_css_color("oklch(0.62 0.22 25)").unwrap();
        let r = u8::from_str_radix(&oklch.hex[0..2], 16).unwrap();
        let g = u8::from_str_radix(&oklch.hex[2..4], 16).unwrap();
        let b = u8::from_str_radix(&oklch.hex[4..6], 16).unwrap();
        assert!(r > 200 && g < 110 && b < 100);

        let oklab = parse_css_color("oklab(0.5 0.1 -0.1 / 0.6)").unwrap();
        assert!((oklab.alpha - 0.6).abs() < 0.01);

        let srgb = parse_css_color("color(srgb 0.2 0.5 0.8 / 80%)").unwrap();
        assert_eq!(srgb.hex, "3380CC");
        assert!((srgb.alpha - 0.8).abs() < 0.01);

        let hsl = parse_css_color("hsl(120 100% 50%)").unwrap();
        assert_eq!(hsl.hex, "00FF00");
    }

    #[test]
    fn parses_transparent_linear_gradient_without_dark_band() {
        let grad = parse_simple_linear_gradient("linear-gradient(90deg, #ff5500, transparent)").unwrap();
        assert_eq!(grad.ooxml_angle_deg, 0.0);
        assert_eq!(grad.stops.len(), 2);
        assert_eq!(grad.stops[0].color.hex, "FF5500");
        assert_eq!(grad.stops[1].color.hex, "FF5500");
        assert_eq!(grad.stops[1].color.alpha, 0.0);
    }

    #[test]
    fn parses_shadows_with_modern_colors() {
        let shadows = parse_css_shadows("0px 4px 12px rgba(15, 23, 42, 0.35), inset 0px 1px 0px #ffffff");
        assert_eq!(shadows.len(), 2);
        assert_eq!(shadows[0].blur_px, 12.0);
        assert_eq!(shadows[0].inset, Some(false));
        assert_eq!(shadows[1].inset, Some(true));
        assert_eq!(shadows[1].color.hex, "FFFFFF");
    }
}
