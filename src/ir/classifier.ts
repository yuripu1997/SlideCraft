import {
  FillStyle,
  GradientStop,
  LinearGradientFill,
  RgbaColor,
  ShadowStyle,
} from './types.js';

export interface RawVisualStyleSummary {
  backgroundColor: string;
  backgroundImage: string;
  backdropFilter: string;
  webkitBackdropFilter: string;
  boxShadow: string;
  clipPath: string;
  maskImage: string;
  filter: string;
  borderImageSource: string;
  borderRadius: string;
  borderTopWidth: string;
  borderRightWidth: string;
  borderBottomWidth: string;
  borderLeftWidth: string;
  borderTopColor: string;
  borderRightColor: string;
  borderBottomColor: string;
  borderLeftColor: string;
  borderTopStyle: string;
  opacity: string;
}

export type ContainerRenderDecision =
  | { mode: 'skip-empty' }
  | { mode: 'native-shape' }
  | { mode: 'hybrid-shell'; reasons: string[] };

const CSS_NAMED_COLORS: Record<string, string> = {
  white: 'FFFFFF',
  black: '000000',
  red: 'FF0000',
  green: '008000',
  blue: '0000FF',
  yellow: 'FFFF00',
  cyan: '00FFFF',
  magenta: 'FF00FF',
  orange: 'FFA500',
  purple: '800080',
  pink: 'FFC0CB',
  gray: '808080',
  grey: '808080',
  silver: 'C0C0C0',
  navy: '000080',
  teal: '008080',
  gold: 'FFD700',
  indigo: '4B0082',
  violet: 'EE82EE',
  coral: 'FF7F50',
  tomato: 'FF6347',
  crimson: 'DC143C',
  lime: '00FF00',
  aqua: '00FFFF',
  maroon: '800000',
  olive: '808000',
  steelblue: '4682B4',
  slategray: '708090',
  slategrey: '708090',
  darkgray: 'A9A9A9',
  lightgray: 'D3D3D3',
  whitesmoke: 'F5F5F5',
  ivory: 'FFFFF0',
  beige: 'F5F5DC',
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function rgbToHex(r: number, g: number, b: number): string {
  return [r, g, b]
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, '0')
    )
    .join('')
    .toUpperCase();
}

function parseAlphaToken(raw: string | undefined): number {
  if (!raw) return 1;
  const t = raw.trim();
  const v = t.endsWith('%') ? parseFloat(t) / 100 : parseFloat(t);
  return Number.isNaN(v) ? 1 : clamp01(Math.round(v * 1000) / 1000);
}

function linearToSrgbByte(c: number): number {
  const clamped = clamp01(c);
  const srgb =
    clamped <= 0.0031308
      ? 12.92 * clamped
      : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return Math.round(clamp01(srgb) * 255);
}

function oklabToRgb(L: number, a: number, b: number): [number, number, number] {
  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const linR = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const linG = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const linB = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;

  return [linearToSrgbByte(linR), linearToSrgbByte(linG), linearToSrgbByte(linB)];
}

function hslToRgb(hDeg: number, sPct: number, lPct: number): [number, number, number] {
  const h = (((hDeg % 360) + 360) % 360) / 360;
  const s = clamp01(sPct / 100);
  const l = clamp01(lPct / 100);

  if (s === 0) {
    const v = Math.round(l * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t: number) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(h + 1 / 3) * 255),
    Math.round(hue2rgb(h) * 255),
    Math.round(hue2rgb(h - 1 / 3) * 255),
  ];
}

/**
 * Converts CSS gradient angle (0deg = Up, 90deg = Right, 180deg = Down)
 * to OOXML DrawingML clockwise angle (0deg = Right, 90deg = Down, 270deg = Up).
 */
export function cssGradientAngleToOoxml(cssDeg: number): number {
  const normalized = (((cssDeg - 90) % 360) + 360) % 360;
  return Math.round(normalized * 100) / 100;
}

/**
 * Parses ALL CSS Color Level 3 & Level 4 formats into normalized `{ hex, alpha }`:
 * `#hex`, `rgb()`/`rgba()`, `hsl()`/`hsla()`, `color(srgb ...)`, `oklch()`, `oklab()`, and CSS named colors.
 */
export function parseCssColor(input: string | undefined | null): RgbaColor | null {
  if (!input) return null;
  const s = input.trim().toLowerCase();
  if (!s || s === 'transparent' || s === 'none') {
    return { hex: '000000', alpha: 0 };
  }

  if (s in CSS_NAMED_COLORS) {
    return { hex: CSS_NAMED_COLORS[s], alpha: 1 };
  }

  if (s.startsWith('#')) {
    const raw = s.slice(1);
    if (raw.length === 3) {
      const hex = raw
        .split('')
        .map((c) => c + c)
        .join('')
        .toUpperCase();
      return { hex, alpha: 1 };
    }
    if (raw.length === 4) {
      const hex = raw
        .slice(0, 3)
        .split('')
        .map((c) => c + c)
        .join('')
        .toUpperCase();
      const alpha = parseInt(raw[3] + raw[3], 16) / 255;
      return { hex, alpha: Math.round(alpha * 1000) / 1000 };
    }
    if (raw.length === 6) {
      return { hex: raw.toUpperCase(), alpha: 1 };
    }
    if (raw.length === 8) {
      const hex = raw.slice(0, 6).toUpperCase();
      const alpha = parseInt(raw.slice(6, 8), 16) / 255;
      return { hex, alpha: Math.round(alpha * 1000) / 1000 };
    }
  }

  // rgb() / rgba() (supports comma or space + slash, and percentage channels)
  const rgbaMatch = s.match(
    /^rgba?\(\s*([\d.%]+)\s*[,\s]\s*([\d.%]+)\s*[,\s]\s*([\d.%]+)(?:\s*[,/]\s*([\d.%]+))?\s*\)$/
  );
  if (rgbaMatch) {
    const parseCh = (tok: string) =>
      tok.endsWith('%') ? (parseFloat(tok) / 100) * 255 : parseFloat(tok);
    const r = parseCh(rgbaMatch[1]);
    const g = parseCh(rgbaMatch[2]);
    const b = parseCh(rgbaMatch[3]);
    return { hex: rgbToHex(r, g, b), alpha: parseAlphaToken(rgbaMatch[4]) };
  }

  // color(srgb r g b / a) & color(display-p3 r g b / a)
  const colorFnMatch = s.match(
    /^color\(\s*(?:srgb|srgb-linear|display-p3)\s+([-.\d%]+)\s+([-.\d%]+)\s+([-.\d%]+)(?:\s*\/\s*([\d.%]+))?\s*\)$/
  );
  if (colorFnMatch) {
    const isLinear = s.includes('srgb-linear');
    const parseF = (tok: string) =>
      tok.endsWith('%') ? parseFloat(tok) / 100 : parseFloat(tok);
    const rF = parseF(colorFnMatch[1]);
    const gF = parseF(colorFnMatch[2]);
    const bF = parseF(colorFnMatch[3]);
    const r = isLinear ? linearToSrgbByte(rF) : Math.round(clamp01(rF) * 255);
    const g = isLinear ? linearToSrgbByte(gF) : Math.round(clamp01(gF) * 255);
    const b = isLinear ? linearToSrgbByte(bF) : Math.round(clamp01(bF) * 255);
    return { hex: rgbToHex(r, g, b), alpha: parseAlphaToken(colorFnMatch[4]) };
  }

  // hsl() / hsla()
  const hslMatch = s.match(
    /^hsla?\(\s*([-.\d]+)(deg|rad|turn|grad)?\s*[,\s]\s*([\d.]+)%\s*[,\s]\s*([\d.]+)%(?:\s*[,/]\s*([\d.%]+))?\s*\)$/
  );
  if (hslMatch) {
    let h = parseFloat(hslMatch[1]);
    const unit = hslMatch[2];
    if (unit === 'rad') h = (h * 180) / Math.PI;
    else if (unit === 'turn') h *= 360;
    else if (unit === 'grad') h *= 0.9;
    const [r, g, b] = hslToRgb(h, parseFloat(hslMatch[3]), parseFloat(hslMatch[4]));
    return { hex: rgbToHex(r, g, b), alpha: parseAlphaToken(hslMatch[5]) };
  }

  // oklch(L C H / a) — widely used by Tailwind CSS v4!
  const oklchMatch = s.match(
    /^oklch\(\s*([\d.%]+)\s+([\d.%]+)\s+([-.\d]+|none)(deg|rad|turn|grad)?(?:\s*\/\s*([\d.%]+))?\s*\)$/
  );
  if (oklchMatch) {
    const L = oklchMatch[1].endsWith('%')
      ? parseFloat(oklchMatch[1]) / 100
      : parseFloat(oklchMatch[1]);
    const C = oklchMatch[2].endsWith('%')
      ? (parseFloat(oklchMatch[2]) / 100) * 0.4
      : parseFloat(oklchMatch[2]);
    let H = oklchMatch[3] === 'none' ? 0 : parseFloat(oklchMatch[3]);
    const unit = oklchMatch[4];
    if (unit === 'rad') H = (H * 180) / Math.PI;
    else if (unit === 'turn') H *= 360;
    else if (unit === 'grad') H *= 0.9;
    const hRad = (H * Math.PI) / 180;
    const [r, g, b] = oklabToRgb(L, C * Math.cos(hRad), C * Math.sin(hRad));
    return { hex: rgbToHex(r, g, b), alpha: parseAlphaToken(oklchMatch[5]) };
  }

  // oklab(L a b / a)
  const oklabMatch = s.match(
    /^oklab\(\s*([\d.%]+)\s+([-.\d%]+)\s+([-.\d%]+)(?:\s*\/\s*([\d.%]+))?\s*\)$/
  );
  if (oklabMatch) {
    const L = oklabMatch[1].endsWith('%')
      ? parseFloat(oklabMatch[1]) / 100
      : parseFloat(oklabMatch[1]);
    const a = oklabMatch[2].endsWith('%')
      ? (parseFloat(oklabMatch[2]) / 100) * 0.4
      : parseFloat(oklabMatch[2]);
    const b = oklabMatch[3].endsWith('%')
      ? (parseFloat(oklabMatch[3]) / 100) * 0.4
      : parseFloat(oklabMatch[3]);
    const [r, g, bl] = oklabToRgb(L, a, b);
    return { hex: rgbToHex(r, g, bl), alpha: parseAlphaToken(oklabMatch[4]) };
  }

  return null;
}

/**
 * Splits top-level comma-separated CSS arguments without splitting inside parentheses.
 */
export function splitCssTopLevelCommas(str: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);

    if (ch === ',' && depth === 0) {
      parts.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

const DIRECTION_TO_CSS_DEG: Record<string, number> = {
  'to top': 0,
  'to top right': 45,
  'to right top': 45,
  'to right': 90,
  'to bottom right': 135,
  'to right bottom': 135,
  'to bottom': 180,
  'to bottom left': 225,
  'to left bottom': 225,
  'to left': 270,
  'to top left': 315,
  'to left top': 315,
};

/**
 * Parses a single-layer standard CSS linear-gradient(...) into LinearGradientFill.
 * Supports CSS Color Level 4 stops, `in oklab`/`in oklch` interpolation hints, and
 * smoothly matches `transparent` stop RGB to neighboring stops so PowerPoint never renders dark bands!
 */
export function parseSimpleLinearGradient(bgImage: string): LinearGradientFill | null {
  if (!bgImage || bgImage === 'none') return null;
  const layers = splitCssTopLevelCommas(bgImage);
  if (layers.length !== 1) return null;

  const trimmed = layers[0].trim();
  if (!trimmed.toLowerCase().startsWith('linear-gradient(') || !trimmed.endsWith(')')) {
    return null;
  }

  const inner = trimmed.slice('linear-gradient('.length, -1).trim();
  const tokens = splitCssTopLevelCommas(inner);
  if (tokens.length < 2) return null;

  let cssAngleDeg = 180; // CSS default is 'to bottom' = 180deg
  let stopStartIndex = 0;

  // Strip optional CSS Color 4 interpolation clause like `90deg in oklab` or `to right in srgb`
  const firstRaw = tokens[0].toLowerCase().trim();
  const firstClean = firstRaw.replace(/\s+in\s+[a-z0-9-]+(?:\s+(?:shorter|longer|increasing|decreasing)\s+hue)?$/i, '').trim();

  if (firstClean.endsWith('deg')) {
    cssAngleDeg = parseFloat(firstClean);
    stopStartIndex = 1;
  } else if (firstClean.endsWith('turn')) {
    cssAngleDeg = parseFloat(firstClean) * 360;
    stopStartIndex = 1;
  } else if (firstClean.endsWith('rad')) {
    cssAngleDeg = (parseFloat(firstClean) * 180) / Math.PI;
    stopStartIndex = 1;
  } else if (firstClean in DIRECTION_TO_CSS_DEG) {
    cssAngleDeg = DIRECTION_TO_CSS_DEG[firstClean];
    stopStartIndex = 1;
  } else if (firstRaw.startsWith('in ')) {
    stopStartIndex = 1;
  }

  const rawStops = tokens.slice(stopStartIndex);
  if (rawStops.length < 2) return null;

  const parsedEntries: Array<{ color: RgbaColor; pos?: number }> = [];
  for (const itemRaw of rawStops) {
    const item = itemRaw.trim();
    // Skip standalone color-hint midpoint tokens (e.g. `35%`)
    if (/^[\d.]+%$/.test(item)) continue;

    // Match trailing percentage stop(s), e.g. `rgba(0,0,0,0.5) 40%` or `#fff 10% 30%`
    const multiPos = item.match(/^(.*?)\s+([\d.]+)%\s+([\d.]+)%$/);
    if (multiPos) {
      const c = parseCssColor(multiPos[1].trim());
      if (!c) return null;
      parsedEntries.push({ color: c, pos: parseFloat(multiPos[2]) });
      parsedEntries.push({ color: c, pos: parseFloat(multiPos[3]) });
      continue;
    }

    const singlePos = item.match(/^(.*?)\s+([\d.]+)%$/);
    const colorPart = singlePos ? singlePos[1].trim() : item;
    const explicitPos = singlePos ? parseFloat(singlePos[2]) : undefined;
    const c = parseCssColor(colorPart);
    if (!c) return null;
    parsedEntries.push({ color: c, pos: explicitPos });
  }

  if (parsedEntries.length < 2) return null;

  // Match `transparent` (000000 alpha=0) RGB hex to nearest opaque stop so PowerPoint interpolates cleanly!
  for (let i = 0; i < parsedEntries.length; i++) {
    if (parsedEntries[i].color.alpha === 0 && parsedEntries[i].color.hex === '000000') {
      const neighbor =
        parsedEntries[i - 1]?.color.alpha > 0
          ? parsedEntries[i - 1].color
          : parsedEntries[i + 1]?.color.alpha > 0
          ? parsedEntries[i + 1].color
          : null;
      if (neighbor) {
        parsedEntries[i].color = { hex: neighbor.hex, alpha: 0 };
      }
    }
  }

  const stops: GradientStop[] = parsedEntries.map((entry, i) => {
    const fallbackPos = (i / (parsedEntries.length - 1)) * 100;
    return {
      position: entry.pos !== undefined ? entry.pos : Math.round(fallbackPos * 100) / 100,
      color: entry.color,
    };
  });

  return {
    type: 'linear-gradient',
    cssAngleDeg,
    ooxmlAngleDeg: cssGradientAngleToOoxml(cssAngleDeg),
    stops,
  };
}

/**
 * Parses CSS box-shadow / text-shadow layers (including modern rgb/rgba/color/oklch/hsl colors).
 */
export function parseCssShadows(shadowStr: string): ShadowStyle[] {
  if (!shadowStr || shadowStr === 'none') return [];
  const layers = splitCssTopLevelCommas(shadowStr);
  const result: ShadowStyle[] = [];

  for (const layer of layers) {
    const isInset = /\binset\b/i.test(layer);
    const withoutInset = layer.replace(/\binset\b/gi, '').trim();

    let color: RgbaColor = { hex: '000000', alpha: 0.35 };
    let numericPart = withoutInset;

    const fnColorMatch = withoutInset.match(/(?:rgba?|hsla?|oklch|oklab|color)\([^)]+\)/i);
    if (fnColorMatch) {
      const c = parseCssColor(fnColorMatch[0]);
      if (c) color = c;
      numericPart = withoutInset.replace(fnColorMatch[0], '').trim();
    } else {
      const hexMatch = withoutInset.match(/#[0-9a-f]{3,8}\b/i);
      if (hexMatch) {
        const c = parseCssColor(hexMatch[0]);
        if (c) color = c;
        numericPart = withoutInset.replace(hexMatch[0], '').trim();
      }
    }

    const nums = numericPart
      .split(/\s+/)
      .filter(Boolean)
      .map((n) => parseFloat(n))
      .filter((n) => !Number.isNaN(n));

    if (nums.length >= 2) {
      result.push({
        offsetXPx: nums[0],
        offsetYPx: nums[1],
        blurPx: nums[2] ?? 0,
        color,
        inset: isInset,
      });
    }
  }

  return result;
}

/**
 * Capability Grading Engine:
 * Decides whether a container DOM node can be compiled 100% natively into a DrawingML `<p:sp>`
 * or requires Selective Shell Rasterization (preserving 100% native editable children on top!).
 */
export function classifyContainerVisuals(style: RawVisualStyleSummary): ContainerRenderDecision {
  const reasons: string[] = [];

  const backdrop =
    (style.backdropFilter && style.backdropFilter !== 'none' ? style.backdropFilter : '') ||
    (style.webkitBackdropFilter && style.webkitBackdropFilter !== 'none'
      ? style.webkitBackdropFilter
      : '');
  if (backdrop) {
    reasons.push(`backdrop-filter (${backdrop})`);
  }

  if (style.clipPath && style.clipPath !== 'none') {
    reasons.push(`clip-path (${style.clipPath})`);
  }

  if (style.maskImage && style.maskImage !== 'none') {
    reasons.push('mask-image');
  }

  if (style.filter && style.filter !== 'none') {
    reasons.push(`CSS filter (${style.filter})`);
  }

  if (style.borderImageSource && style.borderImageSource !== 'none') {
    reasons.push('border-image');
  }

  const bgImg = style.backgroundImage || 'none';
  if (bgImg !== 'none') {
    if (/radial-gradient|conic-gradient|repeating-/i.test(bgImg)) {
      reasons.push('non-linear or mesh gradient');
    } else if (splitCssTopLevelCommas(bgImg).length > 1) {
      reasons.push('multi-layer background-image');
    } else if (!parseSimpleLinearGradient(bgImg) && !bgImg.startsWith('url(')) {
      reasons.push('complex background-image');
    }
  }

  const shadows = parseCssShadows(style.boxShadow);
  if (shadows.some((s) => s.inset)) {
    reasons.push('inset highlight/inner-shadow');
  } else if (shadows.length > 1) {
    reasons.push('multi-layer box-shadow');
  }

  if (reasons.length > 0) {
    return { mode: 'hybrid-shell', reasons };
  }

  const bgColor = parseCssColor(style.backgroundColor);
  const hasVisibleBg = (bgColor && bgColor.alpha > 0.005) || bgImg !== 'none';
  const hasBorder =
    parseFloat(style.borderTopWidth || '0') > 0 ||
    parseFloat(style.borderRightWidth || '0') > 0 ||
    parseFloat(style.borderBottomWidth || '0') > 0 ||
    parseFloat(style.borderLeftWidth || '0') > 0;
  const hasShadow = shadows.length > 0;

  if (!hasVisibleBg && !hasBorder && !hasShadow) {
    return { mode: 'skip-empty' };
  }

  return { mode: 'native-shape' };
}

export function extractNativeFill(
  bgColorStr: string,
  bgImageStr: string
): FillStyle | undefined {
  if (bgImageStr && bgImageStr !== 'none') {
    const grad = parseSimpleLinearGradient(bgImageStr);
    if (grad) return grad;
  }
  const color = parseCssColor(bgColorStr);
  if (color && color.alpha > 0.005) {
    return { type: 'solid', color };
  }
  return undefined;
}
