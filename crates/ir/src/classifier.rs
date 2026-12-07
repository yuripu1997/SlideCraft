use serde::{Deserialize, Serialize};

use crate::color::{
    parse_css_color, parse_css_shadows, parse_simple_linear_gradient, split_css_top_level_commas,
};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RawVisualStyleSummary {
    #[serde(default)]
    pub background_color: String,
    #[serde(default)]
    pub background_image: String,
    #[serde(default)]
    pub backdrop_filter: String,
    #[serde(default)]
    pub webkit_backdrop_filter: String,
    #[serde(default)]
    pub box_shadow: String,
    #[serde(default)]
    pub clip_path: String,
    #[serde(default)]
    pub mask_image: String,
    #[serde(default)]
    pub filter: String,
    #[serde(default)]
    pub border_image_source: String,
    #[serde(default)]
    pub border_radius: String,
    #[serde(default)]
    pub border_top_width: String,
    #[serde(default)]
    pub border_right_width: String,
    #[serde(default)]
    pub border_bottom_width: String,
    #[serde(default)]
    pub border_left_width: String,
    #[serde(default)]
    pub border_top_color: String,
    #[serde(default)]
    pub border_right_color: String,
    #[serde(default)]
    pub border_bottom_color: String,
    #[serde(default)]
    pub border_left_color: String,
    #[serde(default)]
    pub border_top_style: String,
    #[serde(default)]
    pub opacity: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ContainerRenderDecision {
    SkipEmpty,
    NativeShape,
    HybridShell { reasons: Vec<String> },
}

fn parse_px_f64(raw: &str) -> f64 {
    raw.trim()
        .trim_end_matches("px")
        .trim()
        .parse::<f64>()
        .unwrap_or(0.0)
}

/// Capability Grading Engine: decides whether a container can be rendered 100% natively
/// as a DrawingML `<p:sp>` or requires Selective Hybrid Shell Rasterization.
pub fn classify_container_visuals(style: &RawVisualStyleSummary) -> ContainerRenderDecision {
    let mut reasons = Vec::new();

    let backdrop = if !style.backdrop_filter.is_empty() && style.backdrop_filter != "none" {
        style.backdrop_filter.as_str()
    } else if !style.webkit_backdrop_filter.is_empty() && style.webkit_backdrop_filter != "none" {
        style.webkit_backdrop_filter.as_str()
    } else {
        ""
    };
    if !backdrop.is_empty() {
        reasons.push(format!("backdrop-filter ({backdrop})"));
    }

    if !style.clip_path.is_empty() && style.clip_path != "none" {
        reasons.push(format!("clip-path ({})", style.clip_path));
    }

    if !style.mask_image.is_empty() && style.mask_image != "none" {
        reasons.push("mask-image".to_string());
    }

    if !style.filter.is_empty() && style.filter != "none" {
        reasons.push(format!("CSS filter ({})", style.filter));
    }

    if !style.border_image_source.is_empty() && style.border_image_source != "none" {
        reasons.push("border-image".to_string());
    }

    let bg_img = if style.background_image.is_empty() {
        "none"
    } else {
        style.background_image.as_str()
    };
    if bg_img != "none" {
        let low = bg_img.to_ascii_lowercase();
        if low.contains("radial-gradient")
            || low.contains("conic-gradient")
            || low.contains("repeating-")
        {
            reasons.push("non-linear or mesh gradient".to_string());
        } else if split_css_top_level_commas(bg_img).len() > 1 {
            reasons.push("multi-layer background-image".to_string());
        } else if parse_simple_linear_gradient(bg_img).is_none() && !low.starts_with("url(") {
            reasons.push("complex background-image".to_string());
        }
    }

    let shadows = parse_css_shadows(&style.box_shadow);
    if shadows.iter().any(|s| s.inset.unwrap_or(false)) {
        reasons.push("inset highlight/inner-shadow".to_string());
    } else if shadows.len() > 1 {
        reasons.push("multi-layer box-shadow".to_string());
    }

    if !reasons.is_empty() {
        return ContainerRenderDecision::HybridShell { reasons };
    }

    let has_visible_bg = parse_css_color(&style.background_color)
        .map(|c| c.alpha > 0.005)
        .unwrap_or(false)
        || bg_img != "none";
    let has_border = parse_px_f64(&style.border_top_width) > 0.0
        || parse_px_f64(&style.border_right_width) > 0.0
        || parse_px_f64(&style.border_bottom_width) > 0.0
        || parse_px_f64(&style.border_left_width) > 0.0;
    let has_shadow = !shadows.is_empty();

    if !has_visible_bg && !has_border && !has_shadow {
        return ContainerRenderDecision::SkipEmpty;
    }

    ContainerRenderDecision::NativeShape
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_glassmorphism_as_hybrid_shell() {
        let s = RawVisualStyleSummary {
            background_color: "rgba(255, 255, 255, 0.08)".into(),
            backdrop_filter: "blur(20px)".into(),
            ..Default::default()
        };
        assert!(matches!(
            classify_container_visuals(&s),
            ContainerRenderDecision::HybridShell { .. }
        ));
    }

    #[test]
    fn classifies_clean_card_as_native_shape() {
        let s = RawVisualStyleSummary {
            background_color: "#ffffff".into(),
            border_top_width: "1px".into(),
            border_top_color: "#e2e8f0".into(),
            ..Default::default()
        };
        assert_eq!(
            classify_container_visuals(&s),
            ContainerRenderDecision::NativeShape
        );
    }
}
