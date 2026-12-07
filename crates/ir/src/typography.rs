use crate::types::{BoundingBox, TextAlign};

/// Standard 16:9 PowerPoint LAYOUT_WIDE width in inches (33.867 cm x 19.05 cm).
/// At 1920x1080 this yields an exact 144 px/in (2.0 px/pt) mapping.
pub const DEFAULT_SLIDE_WIDTH_IN: f64 = 13.333_333;
pub const EMU_PER_INCH: f64 = 914_400.0;
pub const PT_PER_INCH: f64 = 72.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SlideScaleContext {
    pub slide_width_px: f64,
    pub slide_height_px: f64,
    pub slide_width_in: f64,
    pub slide_height_in: f64,
}

impl SlideScaleContext {
    pub fn new(width_px: f64, height_px: f64) -> Self {
        let w = if width_px > 0.0 { width_px } else { 1920.0 };
        let h = if height_px > 0.0 { height_px } else { 1080.0 };
        let aspect = h / w;
        let slide_height_in = (DEFAULT_SLIDE_WIDTH_IN * aspect * 1_000_000.0).round() / 1_000_000.0;
        Self {
            slide_width_px: w,
            slide_height_px: h,
            slide_width_in: DEFAULT_SLIDE_WIDTH_IN,
            slide_height_in,
        }
    }

    pub fn px_to_in(&self, px: f64) -> f64 {
        (px / self.slide_width_px) * self.slide_width_in
    }

    pub fn px_to_pt(&self, px: f64) -> f64 {
        (px / self.slide_width_px) * self.slide_width_in * PT_PER_INCH
    }

    pub fn px_to_emu(&self, px: f64) -> i64 {
        ((px / self.slide_width_px) * self.slide_width_in * EMU_PER_INCH).round() as i64
    }

    pub fn pt_to_emu(pt: f64) -> i64 {
        (pt * (EMU_PER_INCH / PT_PER_INCH)).round() as i64
    }

    pub fn slide_width_emu(&self) -> i64 {
        (self.slide_width_in * EMU_PER_INCH).round() as i64
    }

    pub fn slide_height_emu(&self) -> i64 {
        (self.slide_height_in * EMU_PER_INCH).round() as i64
    }
}

/// Anchor-preserving anti-reflow text box calibrator matching our verified TS heuristics.
pub fn calibrate_text_bounding_box(
    raw_rect: &BoundingBox,
    align: TextAlign,
    measured_line_count: u32,
    slide_width_px: f64,
    is_code_block: bool,
) -> BoundingBox {
    if is_code_block {
        return BoundingBox {
            x: raw_rect.x,
            y: raw_rect.y,
            width: (slide_width_px - raw_rect.x).min(raw_rect.width * 1.03 + 8.0),
            height: raw_rect.height * 1.04 + 6.0,
        };
    }

    let is_single_line = measured_line_count <= 1;
    let ratio_buffer = if is_single_line { 0.07 } else { 0.03 };
    let const_buffer = if is_single_line { 8.0 } else { 5.0 };
    let width_buffer = raw_rect.width * ratio_buffer + const_buffer;

    let calibrated_x = match align {
        TextAlign::Center => raw_rect.x - width_buffer / 2.0,
        TextAlign::Right => raw_rect.x - width_buffer,
        _ => raw_rect.x,
    };

    let height_buffer = if is_single_line {
        (raw_rect.height * 0.08).max(4.0)
    } else {
        (raw_rect.height * 0.08).max(6.0)
    };
    let calibrated_y = if is_single_line {
        raw_rect.y - height_buffer * 0.25
    } else {
        raw_rect.y
    };

    BoundingBox {
        x: calibrated_x.max(0.0),
        y: calibrated_y.max(0.0),
        width: slide_width_px.min(raw_rect.width + width_buffer),
        height: raw_rect.height + height_buffer,
    }
}

pub fn has_cjk(text: &str) -> bool {
    text.chars().any(|c| {
        matches!(
            c as u32,
            0x4E00..=0x9FFF | 0x3000..=0x303F | 0xFF00..=0xFFEF | 0x3400..=0x4DBF
        )
    })
}

fn default_cjk_sans() -> &'static str {
    if cfg!(target_os = "macos") {
        "PingFang SC"
    } else {
        "Microsoft YaHei"
    }
}

fn map_generic_font(key: &str) -> Option<&'static str> {
    let cjk = default_cjk_sans();
    let is_mac = cfg!(target_os = "macos");
    Some(match key {
        "-apple-system" | "blinkmacsystemfont" | "system-ui" | "ui-sans-serif"
        | "ui-rounded" | "sans-serif" | "noto sans sc" | "source han sans sc" => cjk,
        "pingfang sc" | "hiragino sans gb" => "PingFang SC",
        "microsoft yahei" => "Microsoft YaHei",
        "simhei" => "SimHei",
        "kaiti" | "kaiti sc" => "KaiTi",
        "inter" | "segoe ui" => if is_mac { "Helvetica Neue" } else { "Segoe UI" },
        "sf pro display" | "sf pro text" => if is_mac { "Helvetica Neue" } else { "Arial" },
        "avenir next" => "Avenir Next",
        "roboto" => "Arial",
        "helvetica neue" => "Helvetica Neue",
        "helvetica" => "Helvetica",
        "arial" => "Arial",
        "serif" | "ui-serif" => "Georgia",
        "times new roman" => "Times New Roman",
        "songti sc" => "Songti SC",
        "simsun" => "SimSun",
        "monospace" | "ui-monospace" | "sf mono" | "sfmono-regular" | "jetbrains mono"
        | "fira code" => if is_mac { "Menlo" } else { "Consolas" },
        "menlo" | "monaco" => "Menlo",
        "consolas" => "Consolas",
        "courier new" => "Courier New",
        _ => return None,
    })
}

fn is_pure_latin_font(name: &str) -> bool {
    matches!(
        name,
        "Segoe UI"
            | "Arial"
            | "Avenir Next"
            | "Helvetica"
            | "Helvetica Neue"
            | "Georgia"
            | "Times New Roman"
    )
}

pub fn resolve_cross_platform_font(
    css_font_stack: &str,
    sample_text: &str,
    preserve_original_web_font: bool,
) -> String {
    let candidates: Vec<&str> = css_font_stack
        .split(',')
        .map(|f| f.trim().trim_matches(|c| c == '\'' || c == '"'))
        .filter(|f| !f.is_empty())
        .collect();

    let cjk = has_cjk(sample_text);

    if preserve_original_web_font {
        if let Some(&first) = candidates.first() {
            let low = first.to_ascii_lowercase();
            if map_generic_font(&low).is_none() && !low.starts_with("ui-") {
                return first.to_string();
            }
        }
    }

    for candidate in &candidates {
        let key = candidate.to_ascii_lowercase();
        if let Some(mapped) = map_generic_font(&key) {
            if cjk && is_pure_latin_font(mapped) {
                continue;
            }
            return mapped.to_string();
        }
        if !cjk && !key.starts_with("ui-") {
            return (*candidate).to_string();
        }
    }

    if cjk {
        default_cjk_sans().to_string()
    } else {
        "Arial".to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_cjk_and_strips_ui_generics() {
        let f1 = resolve_cross_platform_font("ui-sans-serif, Inter, \"PingFang SC\", sans-serif", "中文标题", false);
        assert_eq!(f1, default_cjk_sans());

        let f2 = resolve_cross_platform_font("ui-monospace, \"JetBrains Mono\", monospace", "const x = 1", false);
        assert!(f2 == "Menlo" || f2 == "Consolas");
    }

    #[test]
    fn multi_line_text_box_locks_top_edge() {
        let raw = BoundingBox {
            x: 100.0,
            y: 200.0,
            width: 400.0,
            height: 80.0,
        };
        let cal = calibrate_text_bounding_box(&raw, TextAlign::Left, 3, 1920.0, false);
        assert_eq!(cal.y, 200.0);
        assert!(cal.width > 400.0);
    }
}
