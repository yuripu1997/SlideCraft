export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface RgbaColor {
  /** 6-character uppercase hex without '#', e.g. '38BDF8' */
  hex: string;
  /** Opacity from 0 to 1 */
  alpha: number;
}

export interface GradientStop {
  position: number; // 0..100
  color: RgbaColor;
}

export interface LinearGradientFill {
  type: 'linear-gradient';
  /** CSS angle in degrees (0deg = bottom-to-top, 90deg = left-to-right, 180deg = top-to-bottom) */
  cssAngleDeg: number;
  /** OOXML DrawingML clockwise angle in degrees (0deg = left-to-right, 90deg = top-to-bottom) */
  ooxmlAngleDeg: number;
  stops: GradientStop[];
}

export interface SolidFill {
  type: 'solid';
  color: RgbaColor;
}

export type FillStyle = SolidFill | LinearGradientFill;

export interface BorderStyle {
  widthPx: number;
  color: RgbaColor;
  style: 'solid' | 'dashed' | 'dotted';
}

export interface ShadowStyle {
  offsetXPx: number;
  offsetYPx: number;
  blurPx: number;
  color: RgbaColor;
  inset?: boolean;
}

export type TextAlign = 'left' | 'center' | 'right' | 'justify';
export type VerticalAlign = 'top' | 'middle' | 'bottom';

export interface InlineMathIR {
  mathml: string;
  latex?: string;
  fallbackText: string;
}

export interface TextRunIR {
  text: string;
  fontFamily: string;
  fontSizePx: number;
  fontWeight: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  superscript?: boolean;
  subscript?: boolean;
  color: RgbaColor;
  letterSpacingPx?: number;
  /** Present when CSS -webkit-background-clip: text with linear-gradient is detected */
  gradientFill?: LinearGradientFill;
  /** Present when CSS text-shadow or filter: drop-shadow() is applied to text */
  glowOrShadow?: ShadowStyle;
  /** Present when an inline KaTeX / MathJax formula sits inside a prose paragraph or table cell */
  inlineMath?: InlineMathIR;
  isCode?: boolean;
  breakLineAfter?: boolean;
}

export interface AnimationStepIR {
  targetElementId: string;
  effect: 'fade' | 'fly' | 'zoom' | 'wipe';
  /** Direction for 'fly' or 'wipe' (e.g., CSS translateY(+40px)->0 is 'fromBottom') */
  direction?: 'fromBottom' | 'fromTop' | 'fromLeft' | 'fromRight';
  durationMs: number;
  delayMs: number;
  trigger: 'onClick' | 'withPrev' | 'afterPrev';
}

export interface BaseElementIR {
  id: string;
  kind:
    | 'shape'
    | 'hybrid-shell'
    | 'text'
    | 'table'
    | 'chart'
    | 'svg'
    | 'math'
    | 'image';
  rect: BoundingBox;
  zIndex: number;
  groupId?: string;
  /** Optional Morph anchor ID (mapped to PowerPoint !!morphId object name) */
  morphId?: string;
  animation?: AnimationStepIR;
  sourceTag?: string;
  debugLabel?: string;
}

export interface ShapeElementIR extends BaseElementIR {
  kind: 'shape';
  shapeType: 'rect' | 'roundRect' | 'ellipse' | 'line';
  borderRadiusPx: number;
  fill?: FillStyle;
  border?: BorderStyle;
  /** Per-side border fallback when only one border side (e.g., border-bottom / border-left) is set */
  accentSideBorder?: {
    side: 'top' | 'right' | 'bottom' | 'left';
    widthPx: number;
    color: RgbaColor;
  };
  shadow?: ShadowStyle;
  rotationDeg?: number;
}

export interface HybridShellElementIR extends BaseElementIR {
  kind: 'hybrid-shell';
  /** 3x high-DPI transparent PNG data URL of the isolated container background shell */
  pngDataUrl: string;
  reasons: string[];
}

export interface TextElementIR extends BaseElementIR {
  kind: 'text';
  rawRect: BoundingBox;
  runs: TextRunIR[];
  align: TextAlign;
  valign: VerticalAlign;
  lineHeightPx: number;
  measuredLineCount: number;
  isCodeBlock?: boolean;
  preserveIndent?: boolean;
}

export interface TableCellIR {
  runs: TextRunIR[];
  align: TextAlign;
  valign: VerticalAlign;
  fill?: SolidFill;
  borderTop?: BorderStyle;
  borderBottom?: BorderStyle;
  borderLeft?: BorderStyle;
  borderRight?: BorderStyle;
  paddingPx: { top: number; right: number; bottom: number; left: number };
  colSpan?: number;
  rowSpan?: number;
}

export interface TableElementIR extends BaseElementIR {
  kind: 'table';
  colWidthsPx: number[];
  rowHeightsPx: number[];
  rows: TableCellIR[][];
}

export interface ChartSeriesIR {
  name: string;
  seriesType: 'bar' | 'line' | 'pie' | 'doughnut' | 'area' | 'radar';
  data: number[];
  colorHex?: string;
}

export interface ChartElementIR extends BaseElementIR {
  kind: 'chart';
  chartType: 'bar' | 'line' | 'pie' | 'doughnut' | 'area' | 'radar' | 'combo';
  title?: string;
  categories: string[];
  series: ChartSeriesIR[];
  showLegend: boolean;
  paletteHex: string[];
}

export interface SvgElementIR extends BaseElementIR {
  kind: 'svg';
  /** Clean SVG XML string (with extracted <text> nodes stripped if decomposed) */
  svgMarkup: string;
  /** High-DPI PNG fallback data URL paired with <asvg:svgBlip> for universal compatibility */
  pngFallbackDataUrl: string;
  opacity?: number;
  rotationDeg?: number;
}

export interface MathElementIR extends BaseElementIR {
  kind: 'math';
  latex?: string;
  mathml: string;
  fontSizePx: number;
  color: RgbaColor;
  align: TextAlign;
  /** Fallback SVG/PNG if OMML translation encounters custom macros */
  fallbackPngDataUrl?: string;
}

export interface ImageElementIR extends BaseElementIR {
  kind: 'image';
  dataUrl: string;
  borderRadiusPx?: number;
  objectFit?: 'fill' | 'contain' | 'cover';
  opacity?: number;
  rotationDeg?: number;
}

export type SlideElementIR =
  | ShapeElementIR
  | HybridShellElementIR
  | TextElementIR
  | TableElementIR
  | ChartElementIR
  | SvgElementIR
  | MathElementIR
  | ImageElementIR;

export interface LogicalGroupIR {
  groupId: string;
  rect: BoundingBox;
  elementIds: string[];
  morphId?: string;
  animation?: AnimationStepIR;
  label?: string;
}

export type SlideTransitionType = 'none' | 'morph' | 'fade' | 'push';

export interface SlideIR {
  index: number;
  title: string;
  widthPx: number;
  heightPx: number;
  background:
    | { mode: 'solid'; color: RgbaColor }
    | { mode: 'linear-gradient'; gradient: LinearGradientFill }
    | { mode: 'raster-backdrop'; pngDataUrl: string };
  elements: SlideElementIR[];
  groups: LogicalGroupIR[];
  animations: AnimationStepIR[];
  transition: SlideTransitionType;
  /** Full-slide reference screenshot from Chromium for visual diff benchmarking */
  referenceScreenshotDataUrl?: string;
}

export interface DeckFontAsset {
  family: string;
  ttfBuffer: Buffer;
}

export interface DeckIR {
  sourcePath: string;
  widthPx: number;
  heightPx: number;
  slides: SlideIR[];
  embeddedFonts?: DeckFontAsset[];
}
