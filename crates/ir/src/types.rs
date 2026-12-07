use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BoundingBox {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RgbaColor {
    /// 6-character uppercase hex without '#', e.g. "38BDF8"
    pub hex: String,
    /// Opacity from 0.0 to 1.0
    pub alpha: f64,
}

impl RgbaColor {
    pub fn new(hex: impl Into<String>, alpha: f64) -> Self {
        Self {
            hex: hex.into().to_uppercase(),
            alpha: alpha.clamp(0.0, 1.0),
        }
    }

    pub fn opaque(hex: impl Into<String>) -> Self {
        Self::new(hex, 1.0)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GradientStop {
    /// Position percentage 0.0..=100.0
    pub position: f64,
    pub color: RgbaColor,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinearGradientFill {
    pub css_angle_deg: f64,
    pub ooxml_angle_deg: f64,
    pub stops: Vec<GradientStop>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SolidFill {
    pub color: RgbaColor,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum FillStyle {
    #[serde(rename = "solid")]
    Solid { color: RgbaColor },
    #[serde(rename = "linear-gradient", rename_all = "camelCase")]
    LinearGradient {
        css_angle_deg: f64,
        ooxml_angle_deg: f64,
        stops: Vec<GradientStop>,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BorderLineStyle {
    Solid,
    Dashed,
    Dotted,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BorderStyle {
    pub width_px: f64,
    pub color: RgbaColor,
    pub style: BorderLineStyle,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShadowStyle {
    #[serde(rename = "offsetXPx")]
    pub offset_x_px: f64,
    #[serde(rename = "offsetYPx")]
    pub offset_y_px: f64,
    pub blur_px: f64,
    pub color: RgbaColor,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inset: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum TextAlign {
    #[default]
    Left,
    Center,
    Right,
    Justify,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum VerticalAlign {
    Top,
    #[default]
    Middle,
    Bottom,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InlineMathIR {
    pub mathml: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub latex: Option<String>,
    pub fallback_text: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TextRunIR {
    pub text: String,
    pub font_family: String,
    pub font_size_px: f64,
    pub font_weight: u32,
    pub bold: bool,
    pub italic: bool,
    pub underline: bool,
    pub strike: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub superscript: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subscript: Option<bool>,
    pub color: RgbaColor,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub letter_spacing_px: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub gradient_fill: Option<LinearGradientFill>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glow_or_shadow: Option<ShadowStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inline_math: Option<InlineMathIR>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_code: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub break_line_after: Option<bool>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AnimationEffect {
    Fade,
    Fly,
    Zoom,
    Wipe,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AnimationDirection {
    FromBottom,
    FromTop,
    FromLeft,
    FromRight,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum AnimationTrigger {
    OnClick,
    WithPrev,
    AfterPrev,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnimationStepIR {
    pub target_element_id: String,
    pub effect: AnimationEffect,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direction: Option<AnimationDirection>,
    pub duration_ms: u32,
    pub delay_ms: u32,
    pub trigger: AnimationTrigger,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ShapeType {
    Rect,
    RoundRect,
    Ellipse,
    Line,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BorderSide {
    Top,
    Right,
    Bottom,
    Left,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccentSideBorder {
    pub side: BorderSide,
    pub width_px: f64,
    pub color: RgbaColor,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CellPaddingPx {
    pub top: f64,
    pub right: f64,
    pub bottom: f64,
    pub left: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TableCellIR {
    pub runs: Vec<TextRunIR>,
    pub align: TextAlign,
    pub valign: VerticalAlign,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fill: Option<SolidFill>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border_top: Option<BorderStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border_bottom: Option<BorderStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border_left: Option<BorderStyle>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub border_right: Option<BorderStyle>,
    pub padding_px: CellPaddingPx,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub col_span: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub row_span: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChartSeriesType {
    Bar,
    Line,
    Pie,
    Doughnut,
    Area,
    Radar,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ChartKind {
    Bar,
    Line,
    Pie,
    Doughnut,
    Area,
    Radar,
    Combo,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChartSeriesIR {
    pub name: String,
    pub series_type: ChartSeriesType,
    pub data: Vec<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color_hex: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ObjectFit {
    Fill,
    Contain,
    Cover,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ElementBase {
    pub id: String,
    pub rect: BoundingBox,
    pub z_index: i32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub morph_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub animation: Option<AnimationStepIR>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_tag: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub debug_label: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "kind")]
pub enum SlideElementIR {
    #[serde(rename = "shape", rename_all = "camelCase")]
    Shape {
        #[serde(flatten)]
        base: ElementBase,
        shape_type: ShapeType,
        border_radius_px: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fill: Option<FillStyle>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        border: Option<BorderStyle>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        accent_side_border: Option<AccentSideBorder>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        shadow: Option<ShadowStyle>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rotation_deg: Option<f64>,
    },
    #[serde(rename = "hybrid-shell", rename_all = "camelCase")]
    HybridShell {
        #[serde(flatten)]
        base: ElementBase,
        png_data_url: String,
        #[serde(default)]
        reasons: Vec<String>,
    },
    #[serde(rename = "text", rename_all = "camelCase")]
    Text {
        #[serde(flatten)]
        base: ElementBase,
        raw_rect: BoundingBox,
        runs: Vec<TextRunIR>,
        align: TextAlign,
        valign: VerticalAlign,
        line_height_px: f64,
        measured_line_count: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        is_code_block: Option<bool>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        preserve_indent: Option<bool>,
    },
    #[serde(rename = "table", rename_all = "camelCase")]
    Table {
        #[serde(flatten)]
        base: ElementBase,
        col_widths_px: Vec<f64>,
        row_heights_px: Vec<f64>,
        rows: Vec<Vec<TableCellIR>>,
    },
    #[serde(rename = "chart", rename_all = "camelCase")]
    Chart {
        #[serde(flatten)]
        base: ElementBase,
        chart_type: ChartKind,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        title: Option<String>,
        categories: Vec<String>,
        series: Vec<ChartSeriesIR>,
        show_legend: bool,
        #[serde(default)]
        palette_hex: Vec<String>,
    },
    #[serde(rename = "svg", rename_all = "camelCase")]
    Svg {
        #[serde(flatten)]
        base: ElementBase,
        svg_markup: String,
        png_fallback_data_url: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        opacity: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rotation_deg: Option<f64>,
    },
    #[serde(rename = "math", rename_all = "camelCase")]
    Math {
        #[serde(flatten)]
        base: ElementBase,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        latex: Option<String>,
        mathml: String,
        font_size_px: f64,
        color: RgbaColor,
        align: TextAlign,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        fallback_png_data_url: Option<String>,
    },
    #[serde(rename = "image", rename_all = "camelCase")]
    Image {
        #[serde(flatten)]
        base: ElementBase,
        data_url: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        border_radius_px: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        object_fit: Option<ObjectFit>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        opacity: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        rotation_deg: Option<f64>,
    },
}

impl SlideElementIR {
    pub fn base(&self) -> &ElementBase {
        match self {
            SlideElementIR::Shape { base, .. }
            | SlideElementIR::HybridShell { base, .. }
            | SlideElementIR::Text { base, .. }
            | SlideElementIR::Table { base, .. }
            | SlideElementIR::Chart { base, .. }
            | SlideElementIR::Svg { base, .. }
            | SlideElementIR::Math { base, .. }
            | SlideElementIR::Image { base, .. } => base,
        }
    }

    pub fn base_mut(&mut self) -> &mut ElementBase {
        match self {
            SlideElementIR::Shape { base, .. }
            | SlideElementIR::HybridShell { base, .. }
            | SlideElementIR::Text { base, .. }
            | SlideElementIR::Table { base, .. }
            | SlideElementIR::Chart { base, .. }
            | SlideElementIR::Svg { base, .. }
            | SlideElementIR::Math { base, .. }
            | SlideElementIR::Image { base, .. } => base,
        }
    }

    pub fn kind_name(&self) -> &'static str {
        match self {
            SlideElementIR::Shape { .. } => "shape",
            SlideElementIR::HybridShell { .. } => "hybrid-shell",
            SlideElementIR::Text { .. } => "text",
            SlideElementIR::Table { .. } => "table",
            SlideElementIR::Chart { .. } => "chart",
            SlideElementIR::Svg { .. } => "svg",
            SlideElementIR::Math { .. } => "math",
            SlideElementIR::Image { .. } => "image",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogicalGroupIR {
    pub group_id: String,
    pub rect: BoundingBox,
    pub element_ids: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub morph_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub animation: Option<AnimationStepIR>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum SlideTransitionType {
    #[default]
    None,
    Morph,
    Fade,
    Push,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "mode")]
pub enum SlideBackground {
    #[serde(rename = "solid")]
    Solid { color: RgbaColor },
    #[serde(rename = "linear-gradient")]
    LinearGradient { gradient: LinearGradientFill },
    #[serde(rename = "raster-backdrop", rename_all = "camelCase")]
    RasterBackdrop { png_data_url: String },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SlideIR {
    pub index: usize,
    pub title: String,
    pub width_px: f64,
    pub height_px: f64,
    pub background: SlideBackground,
    pub elements: Vec<SlideElementIR>,
    #[serde(default)]
    pub groups: Vec<LogicalGroupIR>,
    #[serde(default)]
    pub animations: Vec<AnimationStepIR>,
    #[serde(default)]
    pub transition: SlideTransitionType,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reference_screenshot_data_url: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckIR {
    pub source_path: String,
    pub width_px: f64,
    pub height_px: f64,
    pub slides: Vec<SlideIR>,
}
