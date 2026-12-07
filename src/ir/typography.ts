import { BoundingBox, TextAlign } from './types.js';

/**
 * Standard 16:9 PowerPoint LAYOUT_WIDE dimensions in inches (33.867 cm x 19.05 cm).
 * Using 13.333333" x 7.5" gives an exact 144 px/in (2.0 px/pt) mapping at 1920x1080!
 */
export const DEFAULT_SLIDE_WIDTH_IN = 13.333333;
export const EMU_PER_INCH = 914400;
export const PT_PER_INCH = 72;

export interface SlideScaleContext {
  slideWidthPx: number;
  slideHeightPx: number;
  slideWidthIn: number;
  slideHeightIn: number;
}

export function createSlideScale(widthPx: number, heightPx: number): SlideScaleContext {
  const slideWidthIn = DEFAULT_SLIDE_WIDTH_IN;
  const aspect = heightPx / widthPx;
  const slideHeightIn = Math.round(slideWidthIn * aspect * 1000000) / 1000000;
  return {
    slideWidthPx: widthPx,
    slideHeightPx: heightPx,
    slideWidthIn,
    slideHeightIn,
  };
}

export function pxToIn(px: number, scale: SlideScaleContext): number {
  return (px / scale.slideWidthPx) * scale.slideWidthIn;
}

export function pxToPt(px: number, scale: SlideScaleContext): number {
  return (px / scale.slideWidthPx) * scale.slideWidthIn * PT_PER_INCH;
}

export function pxToEmu(px: number, scale: SlideScaleContext): number {
  return Math.round((px / scale.slideWidthPx) * scale.slideWidthIn * EMU_PER_INCH);
}

/**
 * Anchor-Preserving Anti-Reflow Text Box Calibrator:
 *
 * Browser HarfBuzz text shaping vs PowerPoint DirectWrite/CoreText shaping often differs by 1~4%
 * in glyph advance width. Without calibration, single-line titles, badges, and KPI numbers wrap
 * unexpectedly onto a second line in PowerPoint.
 *
 * Crucially:
 * - Single-line text: generous horizontal anti-wrap buffer (+7% + 8px), centered vertically.
 * - Multi-line text: subtle horizontal tolerance (+2.5% + 4px) and TOP-LOCKED Y (`calibratedY = rawRect.y`)
 *   paired with `valign: 'top'` so paragraphs NEVER drift upward into headings above them!
 */
export function calibrateTextBoundingBox(
  rawRect: BoundingBox,
  align: TextAlign,
  measuredLineCount: number,
  slideWidthPx: number,
  isCodeBlock = false
): BoundingBox {
  if (isCodeBlock) {
    return {
      x: rawRect.x,
      y: rawRect.y,
      width: Math.min(slideWidthPx - rawRect.x, rawRect.width * 1.03 + 8),
      height: rawRect.height * 1.04 + 6,
    };
  }

  const isSingleLine = measuredLineCount <= 1;
  const ratioBuffer = isSingleLine ? 0.07 : 0.03;
  const constBuffer = isSingleLine ? 8 : 5;
  const widthBuffer = rawRect.width * ratioBuffer + constBuffer;

  let calibratedX = rawRect.x;
  const calibratedWidth = rawRect.width + widthBuffer;

  if (align === 'center') {
    calibratedX = rawRect.x - widthBuffer / 2;
  } else if (align === 'right') {
    calibratedX = rawRect.x - widthBuffer;
  }

  // Single-line text expands slightly symmetrically vertically; multi-line locks its top edge strictly!
  const heightBuffer = isSingleLine
    ? Math.max(4, rawRect.height * 0.08)
    : Math.max(6, rawRect.height * 0.08);
  const calibratedY = isSingleLine ? rawRect.y - heightBuffer * 0.25 : rawRect.y;
  const calibratedHeight = rawRect.height + heightBuffer;

  return {
    x: Math.max(0, calibratedX),
    y: Math.max(0, calibratedY),
    width: Math.min(slideWidthPx, calibratedWidth),
    height: calibratedHeight,
  };
}

const DEFAULT_CJK_SANS = process.platform === 'darwin' ? 'PingFang SC' : 'Microsoft YaHei';

const GENERIC_FONT_MAP: Record<string, string> = {
  '-apple-system': DEFAULT_CJK_SANS,
  blinkmacsystemfont: DEFAULT_CJK_SANS,
  'system-ui': DEFAULT_CJK_SANS,
  'ui-sans-serif': DEFAULT_CJK_SANS,
  'ui-rounded': DEFAULT_CJK_SANS,
  'sans-serif': DEFAULT_CJK_SANS,
  'pingfang sc': 'PingFang SC',
  'hiragino sans gb': 'PingFang SC',
  'noto sans sc': DEFAULT_CJK_SANS,
  'source han sans sc': DEFAULT_CJK_SANS,
  'microsoft yahei': 'Microsoft YaHei',
  simhei: 'SimHei',
  kaiti: 'KaiTi',
  'kaiti sc': 'KaiTi',
  inter: process.platform === 'darwin' ? 'Helvetica Neue' : 'Segoe UI',
  'segoe ui': process.platform === 'darwin' ? 'Helvetica Neue' : 'Segoe UI',
  'sf pro display': process.platform === 'darwin' ? 'Helvetica Neue' : 'Arial',
  'sf pro text': process.platform === 'darwin' ? 'Helvetica Neue' : 'Arial',
  'avenir next': 'Avenir Next',
  roboto: 'Arial',
  'helvetica neue': 'Helvetica Neue',
  helvetica: 'Helvetica',
  arial: 'Arial',
  serif: 'Georgia',
  'ui-serif': 'Georgia',
  'times new roman': 'Times New Roman',
  'songti sc': 'Songti SC',
  simsun: 'SimSun',
  monospace: process.platform === 'darwin' ? 'Menlo' : 'Consolas',
  'ui-monospace': process.platform === 'darwin' ? 'Menlo' : 'Consolas',
  'sf mono': process.platform === 'darwin' ? 'Menlo' : 'Consolas',
  'sfmono-regular': process.platform === 'darwin' ? 'Menlo' : 'Consolas',
  'jetbrains mono': process.platform === 'darwin' ? 'Menlo' : 'Consolas',
  'fira code': process.platform === 'darwin' ? 'Menlo' : 'Consolas',
  menlo: 'Menlo',
  monaco: 'Menlo',
  consolas: 'Consolas',
  'courier new': 'Courier New',
};

const PURE_LATIN_FONTS = new Set([
  'Segoe UI',
  'Arial',
  'Avenir Next',
  'Helvetica',
  'Helvetica Neue',
  'Georgia',
  'Times New Roman',
]);

/**
 * Normalizes a CSS font-family stack + CJK content hint to a clean, installed system font family
 * (respecting explicit author font choices like PingFang SC / Microsoft YaHei / SimSun / Menlo / Consolas
 * while stripping unresolvable CSS generic tokens like `ui-monospace` or `-apple-system`).
 */
export function resolveCrossPlatformFont(
  cssFontStack: string,
  sampleText: string,
  preserveOriginalWebFont = false
): string {
  const candidates = cssFontStack
    .split(',')
    .map((f) => f.trim().replace(/^['"]+|['"]+$/g, ''))
    .filter(Boolean);

  const hasCjk = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(sampleText);

  if (preserveOriginalWebFont && candidates.length > 0) {
    const first = candidates[0].toLowerCase();
    if (!(first in GENERIC_FONT_MAP) && !first.startsWith('ui-')) {
      return candidates[0];
    }
  }

  for (const candidate of candidates) {
    const key = candidate.toLowerCase();
    if (key in GENERIC_FONT_MAP) {
      const mapped = GENERIC_FONT_MAP[key];
      // If text contains Chinese characters and this candidate is pure Latin, continue down the
      // author's CSS stack so we pick their declared CJK font (e.g. PingFang SC / Microsoft YaHei / SimSun)!
      if (hasCjk && PURE_LATIN_FONTS.has(mapped)) {
        continue;
      }
      return mapped;
    }
    if (!hasCjk && !key.startsWith('ui-')) {
      return candidate;
    }
  }

  return hasCjk ? DEFAULT_CJK_SANS : 'Arial';
}
