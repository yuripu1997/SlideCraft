import { pxToEmu, SlideScaleContext } from '../../ir/typography.js';
import { LinearGradientFill, ShadowStyle, TextRunIR } from '../../ir/types.js';
import { findAllDescendants, XmlElementNode, XmlNode } from './xml-ast.js';

const FILL_TAGS = new Set([
  'a:noFill',
  'a:solidFill',
  'a:gradFill',
  'a:blipFill',
  'a:pattFill',
  'a:grpFill',
]);

/**
 * Generates schema-valid DrawingML `<a:gradFill>` XML string.
 */
export function buildGradFillXml(grad: LinearGradientFill): string {
  const stopsXml = grad.stops
    .map((stop) => {
      const pos = Math.max(0, Math.min(100000, Math.round(stop.position * 1000)));
      const alphaVal = Math.max(0, Math.min(100000, Math.round(stop.color.alpha * 100000)));
      const alphaXml = alphaVal < 100000 ? `<a:alpha val="${alphaVal}"/>` : '';
      return `<a:gs pos="${pos}"><a:srgbClr val="${stop.color.hex}">${alphaXml}</a:srgbClr></a:gs>`;
    })
    .join('');

  const ang = Math.max(0, Math.min(21599999, Math.round(grad.ooxmlAngleDeg * 60000)));
  return `<a:gradFill flip="none" rotWithShape="1"><a:gsLst>${stopsXml}</a:gsLst><a:lin ang="${ang}" scaled="1"/></a:gradFill>`;
}

/**
 * Generates schema-valid DrawingML `<a:effectLst>` for text drop-shadow / glow.
 */
export function buildOuterShadowEffectXml(
  shadow: ShadowStyle,
  scale: SlideScaleContext
): string {
  const blurRad = Math.max(0, pxToEmu(shadow.blurPx, scale));
  const dist = Math.max(0, pxToEmu(Math.hypot(shadow.offsetXPx, shadow.offsetYPx), scale));
  const angleDeg =
    ((Math.atan2(shadow.offsetYPx, shadow.offsetXPx) * 180) / Math.PI + 360) % 360;
  const dir = Math.round(angleDeg * 60000) % 21600000;
  const alphaVal = Math.max(5000, Math.min(100000, Math.round(shadow.color.alpha * 100000)));
  const algn = dist === 0 ? 'ctr' : 'tl';

  return (
    `<a:effectLst>` +
    `<a:outerShdw blurRad="${blurRad}" dist="${dist}" dir="${dir}" algn="${algn}" rotWithShape="0">` +
    `<a:srgbClr val="${shadow.color.hex}"><a:alpha val="${alphaVal}"/></a:srgbClr>` +
    `</a:outerShdw>` +
    `</a:effectLst>`
  );
}

/**
 * Replaces the fill slot inside `<p:spPr>` or `<p:bgPr>` with `<a:gradFill>` while strictly
 * respecting ECMA-376 CT_ShapeProperties element ordering (after geom, before `<a:ln>` / `<a:effectLst>`).
 */
export function injectShapeLinearGradient(
  spPrNode: XmlElementNode,
  grad: LinearGradientFill
): void {
  const gradRaw: XmlNode = { type: 'raw', xml: buildGradFillXml(grad) };
  const existingFillIdx = spPrNode.children.findIndex(
    (c) => c.type === 'element' && FILL_TAGS.has(c.tag)
  );

  if (existingFillIdx >= 0) {
    spPrNode.children.splice(existingFillIdx, 1, gradRaw);
    return;
  }

  // Otherwise insert right before a:ln / a:effectLst, or at end of spPr
  const beforeIdx = spPrNode.children.findIndex(
    (c) =>
      c.type === 'element' &&
      (c.tag === 'a:ln' || c.tag === 'a:effectLst' || c.tag === 'a:scene3d' || c.tag === 'a:sp3d')
  );
  if (beforeIdx >= 0) {
    spPrNode.children.splice(beforeIdx, 0, gradRaw);
  } else {
    spPrNode.children.push(gradRaw);
  }
}

/**
 * Injects native `<a:gradFill>` (for CSS `-webkit-background-clip: text`) and `<a:effectLst>`
 * (for CSS `text-shadow` / `drop-shadow`) directly into `<a:rPr>` nodes of a `<p:sp>` textbox!
 *
 * Strictly obeys ECMA-376 CT_TextCharacterProperties child sequence:
 * `a:ln` -> Fill (`a:gradFill`) -> Effect (`a:effectLst`) -> `a:highlight` -> `a:uLn` -> `a:latin`/`a:ea`/`a:cs`!
 */
export function injectTextRunEffects(
  spNode: XmlElementNode,
  runs: TextRunIR[],
  scale: SlideScaleContext
): void {
  const xmlRuns = findAllDescendants(spNode, (n) => n.tag === 'a:r');

  for (let i = 0; i < Math.min(xmlRuns.length, runs.length); i++) {
    const runIR = runs[i];
    if (!runIR.gradientFill && !runIR.glowOrShadow) continue;

    const rNode = xmlRuns[i];
    let rPr = rNode.children.find(
      (c): c is XmlElementNode => c.type === 'element' && c.tag === 'a:rPr'
    );
    if (!rPr) {
      rPr = { type: 'element', tag: 'a:rPr', attrs: { lang: 'zh-CN' }, children: [] };
      rNode.children.unshift(rPr);
    }

    // 1. Inject <a:gradFill> in place of <a:solidFill> (before <a:latin>)
    if (runIR.gradientFill) {
      const gradRaw: XmlNode = { type: 'raw', xml: buildGradFillXml(runIR.gradientFill) };
      const fillIdx = rPr.children.findIndex(
        (c) => c.type === 'element' && FILL_TAGS.has(c.tag)
      );
      if (fillIdx >= 0) {
        rPr.children.splice(fillIdx, 1, gradRaw);
      } else {
        const fontIdx = rPr.children.findIndex(
          (c) =>
            c.type === 'element' &&
            (c.tag === 'a:latin' || c.tag === 'a:ea' || c.tag === 'a:cs')
        );
        if (fontIdx >= 0) rPr.children.splice(fontIdx, 0, gradRaw);
        else rPr.children.push(gradRaw);
      }
    }

    // 2. Inject <a:effectLst> immediately after the Fill slot (still strictly before <a:latin>!)
    if (runIR.glowOrShadow) {
      rPr.children = rPr.children.filter(
        (c) => !(c.type === 'element' && c.tag === 'a:effectLst')
      );
      const effectRaw: XmlNode = {
        type: 'raw',
        xml: buildOuterShadowEffectXml(runIR.glowOrShadow, scale),
      };
      const fontOrHighlightIdx = rPr.children.findIndex(
        (c) =>
          c.type === 'element' &&
          (c.tag === 'a:highlight' ||
            c.tag === 'a:uLnTx' ||
            c.tag === 'a:uLn' ||
            c.tag === 'a:latin' ||
            c.tag === 'a:ea' ||
            c.tag === 'a:cs')
      );
      if (fontOrHighlightIdx >= 0) {
        rPr.children.splice(fontOrHighlightIdx, 0, effectRaw);
      } else {
        rPr.children.push(effectRaw);
      }
    }
  }
}
