import PptxGenJSModule from 'pptxgenjs';
import {
  createSlideScale,
  pxToIn,
  pxToPt,
  SlideScaleContext,
} from '../ir/typography.js';
import {
  ChartElementIR,
  DeckIR,
  HybridShellElementIR,
  ImageElementIR,
  LinearGradientFill,
  MathElementIR,
  RgbaColor,
  ShadowStyle,
  ShapeElementIR,
  SlideIR,
  SvgElementIR,
  TableElementIR,
  TextElementIR,
  TextRunIR,
} from '../ir/types.js';

// Handle ESM/CJS default export interop cleanly in NodeNext
type PptxConstructor = typeof PptxGenJSModule.default;
type PptxInstance = InstanceType<PptxConstructor>;
type PptxSlide = ReturnType<PptxInstance['addSlide']>;

const PptxGenJS: PptxConstructor =
  (PptxGenJSModule as unknown as { default?: PptxConstructor }).default ??
  (PptxGenJSModule as unknown as PptxConstructor);

export const H2P_OBJECT_PREFIX = '__h2p__';

export interface InlineMathTokenSpec {
  token: string;
  mathml: string;
  fontSizePt: number;
  color: RgbaColor;
}

export interface PostProcessSlideManifest {
  slideNumber: number; // 1-based slide1.xml
  slideIR: SlideIR;
  scale: SlideScaleContext;
  /** Maps `objectName` (`__h2p__...`) -> linear gradient fill to inject onto `<p:sp>` */
  shapeGradients: Map<string, LinearGradientFill>;
  /** Maps `objectName` (`__h2p__...`) -> per-run gradient / text glow effects */
  textRunEnhancements: Map<string, TextRunIR[]>;
  /** Maps `objectName` (`__h2p__...`) -> MathElementIR for native display `<mc:AlternateContent><a14:m><m:oMathPara>` */
  mathPlaceholders: Map<string, MathElementIR>;
  /** Maps unique inline math sentinel token -> inline OMML replacement spec (works in textboxes AND table cells!) */
  inlineMathTokens: Map<string, InlineMathTokenSpec>;
  /** Maps `objectName` (`__h2p__...`) -> raw clean SVG XML markup for `<asvg:svgBlip>` injection */
  svgVectorBlips: Map<string, string>;
  /** Maps `objectName` (`__h2p__...`) -> clean display name or `!!morphId` */
  finalObjectNames: Map<string, string>;
}

export interface BaseCompilationOutput {
  basePptxBuffer: Buffer;
  slideManifests: PostProcessSlideManifest[];
}

function toTransparencyPct(alpha: number): number {
  return Math.max(0, Math.min(100, Math.round((1 - alpha) * 100)));
}

function convertShadowToPptx(
  shadow: ShadowStyle | undefined,
  scale: SlideScaleContext
): Record<string, unknown> | undefined {
  if (!shadow || shadow.color.alpha <= 0.01) return undefined;
  const distPx = Math.hypot(shadow.offsetXPx, shadow.offsetYPx);
  const angleRad = Math.atan2(shadow.offsetYPx, shadow.offsetXPx);
  const angleDeg = ((angleRad * 180) / Math.PI + 360) % 360;

  return {
    type: 'outer',
    color: shadow.color.hex,
    opacity: Math.max(0.05, Math.min(1, shadow.color.alpha)),
    blur: Math.max(1, Math.round(pxToPt(shadow.blurPx * 0.65, scale))),
    offset: Math.max(0, Math.round(pxToPt(distPx, scale))),
    angle: Math.round(angleDeg),
  };
}

/**
 * Splits TextRunIR entries on explicit `\n` newlines so every line in `<pre><code>`, `<br>`,
 * or multi-line table cells translates cleanly to `options.breakLine = true` in PptxGenJS while
 * preserving exact run ordering for Stage 3B OOXML gradient/glow & inline OMML math injection!
 */
function expandRunsForPptx(
  runs: TextRunIR[],
  scale: SlideScaleContext,
  lineHeightPx: number,
  isSingleLine = false,
  manifest?: PostProcessSlideManifest
): { pptxRuns: Array<{ text: string; options: Record<string, unknown> }>; flatRuns: TextRunIR[] } {
  const pptxRuns: Array<{ text: string; options: Record<string, unknown> }> = [];
  const flatRuns: TextRunIR[] = [];

  const maxFontPt = runs.reduce(
    (m, r) => Math.max(m, Math.max(6, Math.round(pxToPt(r.fontSizePx, scale) * 10) / 10)),
    8
  );
  const rawLineSpacingPt = Math.max(8, Math.round(pxToPt(lineHeightPx, scale) * 10) / 10);
  // Avoid clipping tall glyphs on tight CSS `line-height: 0.9` single-line hero headings
  const lineSpacingPt = isSingleLine
    ? Math.max(rawLineSpacingPt, Math.round(maxFontPt * 1.08 * 10) / 10)
    : rawLineSpacingPt;

  for (const run of runs) {
    const fontSizePt = Math.max(6, Math.round(pxToPt(run.fontSizePx, scale) * 10) / 10);

    // Inline KaTeX / MathJax formula run -> emit sentinel token replaced by native inline `<a14:m><m:oMath>` in Stage 3B!
    if (run.inlineMath && manifest) {
      const token = `⟪H2P_IMATH_${manifest.inlineMathTokens.size + 1}⟫`;
      manifest.inlineMathTokens.set(token, {
        token,
        mathml: run.inlineMath.mathml,
        fontSizePt,
        color: run.color,
      });

      pptxRuns.push({
        text: token,
        options: {
          fontFace: 'Cambria Math',
          fontSize: fontSizePt,
          color: run.color.hex,
          lineSpacing: lineSpacingPt,
          breakLine: Boolean(run.breakLineAfter),
        },
      });
      flatRuns.push({ ...run, text: token });
      continue;
    }

    const segments = run.text.split('\n');
    segments.forEach((seg, idx) => {
      const isLastSeg = idx === segments.length - 1;
      const hasBreakAfter = !isLastSeg || Boolean(run.breakLineAfter);
      const effectiveText = seg.length > 0 ? seg : hasBreakAfter ? ' ' : '';
      if (!effectiveText) return;

      const charSpacingPt = run.letterSpacingPx
        ? Math.round(pxToPt(run.letterSpacingPx, scale) * 10) / 10
        : undefined;
      const hasCjk = /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(effectiveText);

      pptxRuns.push({
        text: effectiveText,
        options: {
          fontFace: run.fontFamily,
          fontSize: fontSizePt,
          bold: run.bold,
          italic: run.italic,
          underline: run.underline ? { style: 'sng' } : undefined,
          strike: run.strike ? 'sngStrike' : undefined,
          superscript: run.superscript || undefined,
          subscript: run.subscript || undefined,
          color: run.color.hex,
          transparency: toTransparencyPct(run.color.alpha),
          charSpacing: charSpacingPt,
          lineSpacing: lineSpacingPt,
          lang: hasCjk ? 'zh-CN' : 'en-US',
          breakLine: hasBreakAfter,
        },
      });

      flatRuns.push({
        ...run,
        text: effectiveText,
        breakLineAfter: hasBreakAfter,
      });
    });
  }

  return { pptxRuns, flatRuns };
}

/**
 * Stage 3A: Builds the base `.pptx` archive in memory using PptxGenJS with zero-inset calibrated
 * coordinates, native tables, native charts, and deterministic `__h2p__` object markers for Stage 3B.
 */
export async function compileBasePptx(deck: DeckIR): Promise<BaseCompilationOutput> {
  const pptx = new PptxGenJS();
  const rootScale = createSlideScale(deck.widthPx, deck.heightPx);

  pptx.defineLayout({
    name: 'H2P_CUSTOM_WIDE',
    width: rootScale.slideWidthIn,
    height: rootScale.slideHeightIn,
  });
  pptx.layout = 'H2P_CUSTOM_WIDE';
  pptx.author = 'SlideCraft Hybrid OOXML Compiler';
  pptx.title = deck.slides[0]?.title || 'Converted HTML Presentation';

  const slideManifests: PostProcessSlideManifest[] = [];

  for (let sIdx = 0; sIdx < deck.slides.length; sIdx++) {
    const slideIR = deck.slides[sIdx];
    const scale = createSlideScale(slideIR.widthPx, slideIR.heightPx);
    const slide = pptx.addSlide();

    const manifest: PostProcessSlideManifest = {
      slideNumber: sIdx + 1,
      slideIR,
      scale,
      shapeGradients: new Map(),
      textRunEnhancements: new Map(),
      mathPlaceholders: new Map(),
      inlineMathTokens: new Map(),
      svgVectorBlips: new Map(),
      finalObjectNames: new Map(),
    };

    // 1. Slide Background
    if (slideIR.background.mode === 'solid') {
      slide.background = {
        color: slideIR.background.color.hex,
        transparency: toTransparencyPct(slideIR.background.color.alpha),
      };
    } else if (slideIR.background.mode === 'raster-backdrop') {
      slide.background = {
        data: slideIR.background.pngDataUrl,
      };
    } else if (slideIR.background.mode === 'linear-gradient') {
      slide.background = {
        color: slideIR.background.gradient.stops[0]?.color.hex ?? '0F172A',
      };
    }

    // Sort elements strictly by zIndex (paint order)
    const sortedElements = [...slideIR.elements].sort((a, b) => a.zIndex - b.zIndex);

    for (const el of sortedElements) {
      const objName = `${H2P_OBJECT_PREFIX}${el.id}`;
      const cleanName = el.morphId
        ? `!!${el.morphId}`
        : `${el.kind}_${el.sourceTag || 'node'}_${el.id}`;
      manifest.finalObjectNames.set(objName, cleanName);

      if (el.kind === 'shape') {
        emitShapeElement(pptx, slide, el, scale, objName, manifest);
      } else if (el.kind === 'hybrid-shell') {
        emitHybridShellElement(slide, el, scale, objName);
      } else if (el.kind === 'text') {
        emitTextElement(slide, el, scale, objName, manifest);
      } else if (el.kind === 'svg') {
        emitSvgElement(slide, el, scale, objName, manifest);
      } else if (el.kind === 'math') {
        emitMathPlaceholder(slide, el, scale, objName, manifest);
      } else if (el.kind === 'table') {
        emitTableElement(slide, el, scale, objName, manifest);
      } else if (el.kind === 'chart') {
        emitChartElement(pptx, slide, el, scale, objName);
      } else if (el.kind === 'image') {
        emitImageElement(slide, el, scale, objName);
      }
    }

    slideManifests.push(manifest);
  }

  const arrayBuf = (await pptx.write({ outputType: 'nodebuffer' })) as Buffer;
  return {
    basePptxBuffer: Buffer.isBuffer(arrayBuf) ? arrayBuf : Buffer.from(arrayBuf),
    slideManifests,
  };
}

function emitShapeElement(
  pptx: PptxInstance,
  slide: PptxSlide,
  el: ShapeElementIR,
  scale: SlideScaleContext,
  objName: string,
  manifest: PostProcessSlideManifest
): void {
  const x = pxToIn(el.rect.x, scale);
  const y = pxToIn(el.rect.y, scale);
  const w = Math.max(0.02, pxToIn(el.rect.width, scale));
  const h = Math.max(0.02, pxToIn(el.rect.height, scale));

  let shapeGeom = pptx.ShapeType.rect;
  let rectRadius: number | undefined;

  if (el.shapeType === 'ellipse') {
    shapeGeom = pptx.ShapeType.ellipse;
  } else if (el.shapeType === 'roundRect') {
    shapeGeom = pptx.ShapeType.roundRect;
    const minSidePx = Math.max(1, Math.min(el.rect.width, el.rect.height));
    rectRadius = Math.min(0.5, Math.max(0.02, el.borderRadiusPx / minSidePx));
  }

  let fillOpt: Record<string, unknown> | undefined;
  if (el.fill?.type === 'solid') {
    fillOpt = {
      color: el.fill.color.hex,
      transparency: toTransparencyPct(el.fill.color.alpha),
    };
  } else if (el.fill?.type === 'linear-gradient') {
    const firstStop = el.fill.stops[0]?.color ?? { hex: '2563EB', alpha: 1 };
    fillOpt = {
      color: firstStop.hex,
      transparency: toTransparencyPct(firstStop.alpha),
    };
    manifest.shapeGradients.set(objName, el.fill);
  }

  let lineOpt: Record<string, unknown> | undefined;
  if (el.border && el.border.widthPx > 0) {
    lineOpt = {
      color: el.border.color.hex,
      transparency: toTransparencyPct(el.border.color.alpha),
      width: Math.max(0.5, Math.round(pxToPt(el.border.widthPx, scale) * 10) / 10),
      dashType:
        el.border.style === 'dashed'
          ? 'dash'
          : el.border.style === 'dotted'
          ? 'sysDot'
          : 'solid',
    };
  }

  if (fillOpt || lineOpt || el.shadow) {
    slide.addShape(shapeGeom, {
      objectName: objName,
      x,
      y,
      w,
      h,
      rectRadius,
      rotate: el.rotationDeg && Math.abs(el.rotationDeg) >= 0.5 ? Math.round(el.rotationDeg) : undefined,
      fill: fillOpt as any,
      line: lineOpt as any,
      shadow: convertShadowToPptx(el.shadow, scale) as any,
    });
  }

  if (el.accentSideBorder) {
    const side = el.accentSideBorder;
    const stripObjName = `${H2P_OBJECT_PREFIX}${el.id}_side`;
    manifest.finalObjectNames.set(stripObjName, `Accent_${side.side}_${el.id}`);
    if (el.groupId) {
      const grp = manifest.slideIR.groups.find((g) => g.groupId === el.groupId);
      if (grp && !grp.elementIds.includes(`${el.id}_side`)) {
        grp.elementIds.push(`${el.id}_side`);
      }
    }

    const thickIn = Math.max(0.015, pxToIn(side.widthPx, scale));
    let sx = x;
    let sy = y;
    let sw = w;
    let sh = h;
    if (side.side === 'bottom') {
      sy = y + h - thickIn;
      sh = thickIn;
    } else if (side.side === 'top') {
      sh = thickIn;
    } else if (side.side === 'left') {
      sw = thickIn;
    } else if (side.side === 'right') {
      sx = x + w - thickIn;
      sw = thickIn;
    }

    slide.addShape(pptx.ShapeType.rect, {
      objectName: stripObjName,
      x: sx,
      y: sy,
      w: sw,
      h: sh,
      fill: {
        color: side.color.hex,
        transparency: toTransparencyPct(side.color.alpha),
      },
    });
  }
}

function emitHybridShellElement(
  slide: PptxSlide,
  el: HybridShellElementIR,
  scale: SlideScaleContext,
  objName: string
): void {
  slide.addImage({
    objectName: objName,
    data: el.pngDataUrl,
    x: pxToIn(el.rect.x, scale),
    y: pxToIn(el.rect.y, scale),
    w: Math.max(0.02, pxToIn(el.rect.width, scale)),
    h: Math.max(0.02, pxToIn(el.rect.height, scale)),
  } as any);
}

function emitTextElement(
  slide: PptxSlide,
  el: TextElementIR,
  scale: SlideScaleContext,
  objName: string,
  manifest: PostProcessSlideManifest
): void {
  const { pptxRuns, flatRuns } = expandRunsForPptx(
    el.runs,
    scale,
    el.lineHeightPx,
    el.measuredLineCount <= 1 && !el.isCodeBlock,
    manifest
  );
  if (pptxRuns.length === 0) return;

  if (flatRuns.some((r) => r.gradientFill || r.glowOrShadow)) {
    manifest.textRunEnhancements.set(objName, flatRuns);
  }

  slide.addText(pptxRuns as any, {
    objectName: objName,
    x: pxToIn(el.rect.x, scale),
    y: pxToIn(el.rect.y, scale),
    w: Math.max(0.1, pxToIn(el.rect.width, scale)),
    h: Math.max(0.08, pxToIn(el.rect.height, scale)),
    margin: 0,
    align: el.align,
    valign: el.valign,
    wrap: true,
    isTextBox: true,
  });
}

function emitSvgElement(
  slide: PptxSlide,
  el: SvgElementIR,
  scale: SlideScaleContext,
  objName: string,
  manifest: PostProcessSlideManifest
): void {
  manifest.svgVectorBlips.set(objName, el.svgMarkup);
  slide.addImage({
    objectName: objName,
    data: el.pngFallbackDataUrl,
    x: pxToIn(el.rect.x, scale),
    y: pxToIn(el.rect.y, scale),
    w: Math.max(0.04, pxToIn(el.rect.width, scale)),
    h: Math.max(0.04, pxToIn(el.rect.height, scale)),
    rotate: el.rotationDeg && Math.abs(el.rotationDeg) >= 0.5 ? Math.round(el.rotationDeg) : undefined,
  } as any);
}

function emitMathPlaceholder(
  slide: PptxSlide,
  el: MathElementIR,
  scale: SlideScaleContext,
  objName: string,
  manifest: PostProcessSlideManifest
): void {
  manifest.mathPlaceholders.set(objName, el);
  slide.addText(el.latex || 'Equation', {
    objectName: objName,
    x: pxToIn(el.rect.x, scale),
    y: pxToIn(el.rect.y, scale),
    w: Math.max(0.2, pxToIn(el.rect.width, scale)),
    h: Math.max(0.15, pxToIn(el.rect.height, scale)),
    margin: 0,
    align: el.align,
    valign: 'middle',
    color: el.color.hex,
    fontSize: Math.max(9, Math.round(pxToPt(el.fontSizePx, scale) * 10) / 10),
    isTextBox: true,
  });
}

function emitTableElement(
  slide: PptxSlide,
  el: TableElementIR,
  scale: SlideScaleContext,
  objName: string,
  manifest: PostProcessSlideManifest
): void {
  const targetTableW = Math.max(0.5, pxToIn(el.rect.width, scale));
  let colW = el.colWidthsPx.map((w) => Math.max(0.12, pxToIn(w, scale)));
  const sumColW = colW.reduce((s, v) => s + v, 0);
  if (sumColW > targetTableW * 1.015 && sumColW > 0) {
    const ratio = targetTableW / sumColW;
    colW = colW.map((w) => Math.max(0.1, Math.round(w * ratio * 10000) / 10000));
  }
  const finalW = colW.reduce((s, v) => s + v, 0);
  const rowH = el.rowHeightsPx.map((h) => Math.max(0.16, pxToIn(h, scale)));

  const convertBorder = (
    b: { widthPx: number; color: RgbaColor; style: string } | undefined
  ) => {
    if (!b || b.widthPx <= 0 || b.color.alpha <= 0.01) return { type: 'none' as const };
    return {
      pt: Math.max(0.5, Math.round(pxToPt(b.widthPx, scale) * 10) / 10),
      color: b.color.hex,
      type:
        b.style === 'dashed'
          ? ('dash' as const)
          : b.style === 'dotted'
          ? ('dot' as const)
          : ('solid' as const),
    };
  };

  const pptxRows = el.rows.map((row) =>
    row.map((cell) => {
      const cellFontPx = cell.runs[0]?.fontSizePx ?? 14;
      const { pptxRuns } = expandRunsForPptx(
        cell.runs,
        scale,
        cellFontPx * 1.2,
        false,
        manifest
      );

      // PptxGenJS table cell `margin` is in POINTS (`pt`), NOT inches!
      // Slightly trim horizontal padding (0.72x) to prevent PowerPoint font-metric wrapping in dense numeric columns.
      const padTopPt = Math.max(0, Math.round(pxToPt(cell.paddingPx.top, scale) * 0.8 * 10) / 10);
      const padBottomPt = Math.max(0, Math.round(pxToPt(cell.paddingPx.bottom, scale) * 0.8 * 10) / 10);
      const padLeftPt = Math.max(0, Math.round(pxToPt(cell.paddingPx.left, scale) * 0.72 * 10) / 10);
      const padRightPt = Math.max(0, Math.round(pxToPt(cell.paddingPx.right, scale) * 0.72 * 10) / 10);

      return {
        text: (pptxRuns.length > 0 ? pptxRuns : '') as any,
        options: {
          align: cell.align,
          valign: cell.valign,
          fill: cell.fill
            ? {
                color: cell.fill.color.hex,
                transparency: toTransparencyPct(cell.fill.color.alpha),
              }
            : undefined,
          border: [
            convertBorder(cell.borderTop),
            convertBorder(cell.borderRight),
            convertBorder(cell.borderBottom),
            convertBorder(cell.borderLeft),
          ] as any,
          margin: [padTopPt, padRightPt, padBottomPt, padLeftPt] as [
            number,
            number,
            number,
            number,
          ],
          colspan: cell.colSpan && cell.colSpan > 1 ? cell.colSpan : undefined,
          rowspan: cell.rowSpan && cell.rowSpan > 1 ? cell.rowSpan : undefined,
        },
      };
    })
  );

  slide.addTable(pptxRows as any, {
    objectName: objName,
    x: pxToIn(el.rect.x, scale),
    y: pxToIn(el.rect.y, scale),
    w: finalW,
    colW,
    rowH,
    autoPage: false,
  } as any);
}

function emitChartElement(
  pptx: PptxInstance,
  slide: PptxSlide,
  el: ChartElementIR,
  scale: SlideScaleContext,
  objName: string
): void {
  const x = pxToIn(el.rect.x, scale);
  const y = pxToIn(el.rect.y, scale);
  const w = Math.max(1, pxToIn(el.rect.width, scale));
  const h = Math.max(1, pxToIn(el.rect.height, scale));

  const mapChartType = (t: string) => {
    switch (t) {
      case 'line':
        return pptx.ChartType.line;
      case 'area':
        return pptx.ChartType.area;
      case 'pie':
        return pptx.ChartType.pie;
      case 'doughnut':
        return pptx.ChartType.doughnut;
      case 'radar':
        return pptx.ChartType.radar;
      default:
        return pptx.ChartType.bar;
    }
  };

  if (el.chartType === 'combo') {
    const byType = new Map<string, typeof el.series>();
    for (const s of el.series) {
      const list = byType.get(s.seriesType) || [];
      list.push(s);
      byType.set(s.seriesType, list);
    }
    const comboSpecs = Array.from(byType.entries()).map(([sType, sList]) => ({
      type: mapChartType(sType),
      data: sList.map((s) => ({
        name: s.name,
        labels: el.categories,
        values: s.data,
      })),
      options: {
        chartColors: sList.map((s) => s.colorHex || '2563EB'),
        barGapWidthPct: 65,
      },
    }));

    slide.addChart(comboSpecs as any, {
      objectName: objName,
      x,
      y,
      w,
      h,
      showLegend: el.showLegend,
      legendPos: 't',
      legendFontSize: 10,
      catAxisLabelFontSize: 10,
      valAxisLabelFontSize: 10,
    } as any);
    return;
  }

  const chartData = el.series.map((s) => ({
    name: s.name,
    labels: el.categories,
    values: s.data,
  }));
  const chartColors = el.series.map(
    (s, idx) => s.colorHex || el.paletteHex[idx % el.paletteHex.length] || '2563EB'
  );

  slide.addChart(mapChartType(el.chartType), chartData, {
    objectName: objName,
    x,
    y,
    w,
    h,
    chartColors,
    showLegend: el.showLegend,
    legendPos: 't',
    legendFontSize: 10,
    catAxisLabelFontSize: 10,
    valAxisLabelFontSize: 10,
    showTitle: Boolean(el.title),
    title: el.title,
  } as any);
}

function emitImageElement(
  slide: PptxSlide,
  el: ImageElementIR,
  scale: SlideScaleContext,
  objName: string
): void {
  const x = pxToIn(el.rect.x, scale);
  const y = pxToIn(el.rect.y, scale);
  const w = Math.max(0.05, pxToIn(el.rect.width, scale));
  const h = Math.max(0.05, pxToIn(el.rect.height, scale));

  // Images with `object-fit: cover|contain`, `borderRadius`, or `opacity` are already
  // pre-composited at 2x exact aspect ratio in `dom-extractor.ts`, so no lossy PptxGenJS cropping is needed!
  slide.addImage({
    objectName: objName,
    data: el.dataUrl,
    x,
    y,
    w,
    h,
    rotate: el.rotationDeg && Math.abs(el.rotationDeg) >= 0.5 ? Math.round(el.rotationDeg) : undefined,
  } as any);
}
