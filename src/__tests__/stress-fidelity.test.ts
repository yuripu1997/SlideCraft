import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { auditCompiledPptx } from '../benchmark/evaluator.js';
import {
  findAllDescendants,
  findFirstChild,
  parseXmlDocument
} from '../compiler/ooxml/xml-ast.js';
import { convertHtmlToPptx } from '../index.js';
import { parseCssColor, parseSimpleLinearGradient } from '../ir/classifier.js';

/**
 * General-purpose high-fidelity stress test covering universal web-to-PPTX pain points:
 *  1. Complex tables (rowspan + colspan, rgba transparency, inherited thead/tbody fill,
 *     7 narrow columns fitting within slide width, point-based margins, inline math inside <td>)
 *  2. Inline & display KaTeX/MathML equations (single paragraph without overlapping splits,
 *     <mc:AlternateContent> + <mc:Choice Requires="a14"> + <mc:Fallback>, <m:ctrlPr> color/size,
 *     zero duplicated .katex-html / <annotation> gibberish, nary sum + matrix)
 *  3. Modern CSS Color 4 (oklch, oklab, color(srgb ...), hsl, transparent linear-gradient),
 *     text-transform: uppercase, <sup>/<sub> baseline, CJK lang="zh-CN", zero ui-* font leaks,
 *     translucent SVG opacity, object-fit: cover + border-radius <img>, rotated shapes,
 *     multi-line top-aligned paragraphs.
 */
function buildStressHtml(): string {
  // 200x100 bright red-left / blue-right SVG data URI for testing object-fit: cover + border-radius + opacity
  const sampleImgSvg = encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200">` +
      `<rect x="0" y="0" width="200" height="200" fill="#ef4444"/>` +
      `<rect x="200" y="0" width="200" height="200" fill="#2563eb"/>` +
      `</svg>`
  );

  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { background: #0f172a; font-family: ui-sans-serif, system-ui, "PingFang SC", "Helvetica Neue", sans-serif; }
  .slide {
    width: 1280px;
    height: 720px;
    position: relative;
    overflow: hidden;
    padding: 40px 48px;
  }
  .slide-1 { background: #0b1120; color: #f8fafc; }
  .slide-2 { background: #0f172a; color: #f1f5f9; }
  .slide-3 { background: #ffffff; color: #111827; }

  /* Complex Table */
  table.stress-tbl {
    width: 1184px;
    border-collapse: collapse;
    margin-top: 24px;
    font-size: 13px;
    background: rgba(30, 41, 59, 0.85);
  }
  table.stress-tbl thead {
    background: rgba(56, 189, 248, 0.25);
  }
  table.stress-tbl th, table.stress-tbl td {
    border: 1px solid rgba(148, 163, 184, 0.35);
    padding: 8px 10px;
    text-align: center;
    color: #f8fafc;
  }
  table.stress-tbl tbody tr:nth-child(even) {
    background: rgba(255, 255, 255, 0.08);
  }
  .cell-sub { font-size: 11px; color: #94a3b8; margin-top: 2px; }

  /* KaTeX-like structure */
  .katex { display: inline-block; font-family: "Times New Roman", serif; }
  .katex-mathml { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(1px, 1px, 1px, 1px); }
  .katex-display { display: block; text-align: center; margin: 20px 0; font-size: 24px; }

  /* Modern CSS Colors & Effects */
  .oklch-card {
    position: absolute;
    left: 48px; top: 120px; width: 340px; height: 160px;
    background: oklch(0.62 0.22 25);
    color: color(srgb 1 0.98 0.96);
    border-radius: 14px;
    padding: 20px;
  }
  .oklch-card::after {
    content: "HOVER HINT";
    position: absolute;
    right: 8px; top: 8px;
    opacity: 0;
  }
  .mixed-inline-card {
    position: absolute;
    left: 420px; top: 290px; width: 420px;
    font-size: 14px;
    line-height: 1.5;
    color: #334155;
  }
  .grad-bar {
    position: absolute;
    left: 48px; top: 300px; width: 340px; height: 48px;
    background: linear-gradient(90deg, #ff5500, transparent);
    border-radius: 8px;
  }
  .upper-label {
    font-size: 13px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: hsl(215 80% 42%);
    margin-bottom: 8px;
  }
  .multiline-box {
    position: absolute;
    left: 420px; top: 120px; width: 420px;
    font-size: 16px;
    line-height: 1.55;
    color: oklab(0.32 -0.02 -0.04);
  }
  .rotated-badge {
    position: absolute;
    left: 880px; top: 130px; width: 180px; height: 54px;
    background: #141413;
    color: #faf9f7;
    border-radius: 10px;
    transform: rotate(-12deg);
    display: flex; align-items: center; justify-content: center;
    font-weight: 700;
  }
  .clipped-photo {
    position: absolute;
    left: 880px; top: 240px; width: 200px; height: 200px;
    object-fit: cover;
    border-radius: 24px;
    opacity: 0.72;
  }
  .watermark-svg {
    position: absolute;
    right: 40px; bottom: 30px; width: 180px; height: 180px;
    opacity: 0.18;
  }
</style>
</head>
<body>

  <!-- SLIDE 1: Complex Table with rowspan, colspan, rgba fill, narrow columns, multi-line cells & inline math -->
  <section class="slide slide-1">
    <h1 style="font-size:28px;font-weight:700;">复杂跨行跨列学术对比表（含透明底色与行内公式）</h1>
    <table class="stress-tbl">
      <thead>
        <tr>
          <th rowspan="2" style="width:160px;">模型类别</th>
          <th rowspan="2" style="width:180px;">目标函数</th>
          <th colspan="3">精度指标 (%)</th>
          <th colspan="2">延迟开销 (ms)</th>
        </tr>
        <tr>
          <th>Top-1</th>
          <th>Top-5</th>
          <th>F1</th>
          <th>P50</th>
          <th>P99</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td rowspan="2">Transformer</td>
          <td>
            <span class="katex">
              <span class="katex-mathml">
                <math xmlns="http://www.w3.org/1998/Math/MathML">
                  <semantics>
                    <mrow>
                      <mi>L</mi><mo>=</mo>
                      <mfrac><mrow><mi>a</mi><mo>+</mo><mi>b</mi></mrow><msqrt><mi>c</mi></msqrt></mfrac>
                    </mrow>
                    <annotation encoding="application/x-tex">L = \\frac{a+b}{\\sqrt{c}}</annotation>
                  </semantics>
                </math>
              </span>
              <span class="katex-html" aria-hidden="true">L = (a+b)/sqrt(c)</span>
            </span>
          </td>
          <td>94.2</td>
          <td>99.1</td>
          <td>93.8</td>
          <td>12.4</td>
          <td>24.1</td>
        </tr>
        <tr>
          <td>
            <div>Cross-Entropy</div>
            <div class="cell-sub">Label Smooth 0.1</div>
          </td>
          <td>95.6</td>
          <td>99.4</td>
          <td>95.1</td>
          <td>14.1</td>
          <td>27.8</td>
        </tr>
      </tbody>
    </table>
  </section>

  <!-- SLIDE 2: Inline Math inside mixed CJK/English prose + Display Matrix/Sum Equation -->
  <section class="slide slide-2">
    <h1 style="font-size:28px;font-weight:700;color:#f8fafc;">行内与块级原生公式压力测试</h1>
    <p id="inline-prose" style="margin-top:28px;font-size:20px;line-height:1.65;color:#e2e8f0;max-width:1100px;">
      给定输入向量
      <span class="katex">
        <span class="katex-mathml">
          <math xmlns="http://www.w3.org/1998/Math/MathML">
            <semantics>
              <mrow><mi>x</mi><mo>∈</mo><msup><mi mathvariant="double-struck">R</mi><mi>d</mi></msup></mrow>
              <annotation encoding="application/x-tex">x \\in \\mathbb{R}^d</annotation>
            </semantics>
          </math>
        </span>
        <span class="katex-html" aria-hidden="true">x in R^d</span>
      </span>
      与参数更新
      <span class="katex">
        <span class="katex-mathml">
          <math xmlns="http://www.w3.org/1998/Math/MathML">
            <semantics>
              <mrow><msubsup><mi>θ</mi><mo>*</mo><mrow><mo>(</mo><mi>k</mi><mo>)</mo></mrow></msubsup></mrow>
              <annotation encoding="application/x-tex">\\theta_*^{(k)}</annotation>
            </semantics>
          </math>
        </span>
        <span class="katex-html" aria-hidden="true">theta_*^(k)</span>
      </span>
      ，缩放系数满足
      <span class="katex">
        <span class="katex-mathml">
          <math xmlns="http://www.w3.org/1998/Math/MathML">
            <semantics>
              <mrow><mi>α</mi><mo>=</mo><mfrac><mrow><mi>μ</mi><mo>+</mo><mn>1</mn></mrow><msqrt><mi>d</mi></msqrt></mfrac></mrow>
              <annotation encoding="application/x-tex">\\alpha = \\frac{\\mu+1}{\\sqrt{d}}</annotation>
            </semantics>
          </math>
        </span>
        <span class="katex-html" aria-hidden="true">alpha=(mu+1)/sqrt(d)</span>
      </span>
      保持数值稳定。
    </p>

    <div class="katex-display" style="margin-top:48px;color:#38bdf8;">
      <span class="katex">
        <span class="katex-mathml">
          <math xmlns="http://www.w3.org/1998/Math/MathML" display="block">
            <semantics>
              <mrow>
                <munderover><mo>∑</mo><mrow><mi>i</mi><mo>=</mo><mn>1</mn></mrow><mi>n</mi></munderover>
                <msub><mi>w</mi><mi>i</mi></msub>
                <mo>=</mo>
                <mfenced open="(" close=")">
                  <mtable>
                    <mtr><mtd><msub><mi>a</mi><mn>11</mn></msub></mtd><mtd><msub><mi>a</mi><mn>12</mn></msub></mtd></mtr>
                    <mtr><mtd><msub><mi>a</mi><mn>21</mn></msub></mtd><mtd><msub><mi>a</mi><mn>22</mn></msub></mtd></mtr>
                  </mtable>
                </mfenced>
              </mrow>
              <annotation encoding="application/x-tex">\\sum_{i=1}^n w_i = \\begin{pmatrix} a_{11} & a_{12} \\\\ a_{21} & a_{22} \\end{pmatrix}</annotation>
            </semantics>
          </math>
        </span>
        <span class="katex-html" aria-hidden="true">sum w_i = matrix</span>
      </span>
    </div>
  </section>

  <!-- SLIDE 3: Modern CSS Color 4, text-transform, sup/sub, CJK lang, opacity SVG, object-fit img, rotation, multiline valign -->
  <section class="slide slide-3">
    <div class="upper-label">revenue growth q4</div>
    <h1 style="font-size:28px;font-weight:700;">现代色彩、上下标与视觉 1:1 校验</h1>

    <div class="oklch-card">
      <div style="font-size:18px;font-weight:700;">OKLCH 珊瑚红卡片</div>
      <div style="font-size:14px;margin-top:10px;">分子式 H<sub>2</sub>O 与面积 10<sup>6</sup> m<sup>2</sup></div>
    </div>

    <div class="grad-bar"></div>

    <p class="multiline-box">
      这是一段跨越三行的中文排版校准段落，用于验证多行文本框在 PowerPoint 中锁定顶部对齐（anchor="t"），不会因为上下居中偏移而撞击上方标题或覆盖下方卡片内容，同时确保中文字符标注 lang="zh-CN"。
    </p>

    <div class="mixed-inline-card">
      Alice Chen<sup>1</sup>, Bob Wang<sup>2</sup>, Carol Li<sup>1,2</sup>
      <div style="font-size:12px;color:#64748b;margin-top:6px;"><sup>1</sup>Research Lab · <sup>2</sup>AI Institute</div>
    </div>

    <div class="rotated-badge">ROTATED -12°</div>

    <img class="clipped-photo" src="data:image/svg+xml,${sampleImgSvg}" alt="cropped sample" />

    <svg class="watermark-svg" viewBox="0 0 100 100" xmlns="http://www.w3.org/2000/svg">
      <circle cx="50" cy="50" r="44" fill="#d94e28" />
    </svg>
  </section>

</body>
</html>`;
}

describe('General High-Fidelity Stress Test (Tables, Inline/Display OMML, Color 4, Typography, Visuals)', () => {
  it('parses CSS Color Level 4 (oklch, oklab, color(srgb), hsl) and transparent gradients accurately', () => {
    const oklch = parseCssColor('oklch(0.62 0.22 25)');
    expect(oklch).not.toBeNull();
    // Coral-red: high R, much lower G/B
    const r = parseInt(oklch!.hex.slice(0, 2), 16);
    const g = parseInt(oklch!.hex.slice(2, 4), 16);
    const b = parseInt(oklch!.hex.slice(4, 6), 16);
    expect(r).toBeGreaterThan(200);
    expect(g).toBeLessThan(110);
    expect(b).toBeLessThan(100);

    const oklab = parseCssColor('oklab(0.5 0.1 -0.1 / 0.6)');
    expect(oklab).not.toBeNull();
    expect(oklab!.alpha).toBeCloseTo(0.6, 2);

    const srgb = parseCssColor('color(srgb 0.2 0.5 0.8 / 80%)');
    expect(srgb).not.toBeNull();
    expect(srgb!.hex).toBe('3380CC');
    expect(srgb!.alpha).toBeCloseTo(0.8, 2);

    const hsl = parseCssColor('hsl(120 100% 50%)');
    expect(hsl?.hex).toBe('00FF00');

    // Transparent gradient stop should inherit adjacent color's RGB instead of black
    const grad = parseSimpleLinearGradient('linear-gradient(90deg, #ff5500, transparent)');
    expect(grad).not.toBeNull();
    expect(grad!.stops).toHaveLength(2);
    expect(grad!.stops[0].color.hex).toBe('FF5500');
    expect(grad!.stops[1].color.hex).toBe('FF5500');
    expect(grad!.stops[1].color.alpha).toBe(0);
  });

  it('compiles 3-slide general fidelity stress deck with valid OOXML tables, inline+display OMML, typography & visuals', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'h2p-stress-'));
    const htmlPath = path.join(tmpDir, 'stress.html');
    await fs.writeFile(htmlPath, buildStressHtml(), 'utf8');

    try {
      const res = await convertHtmlToPptx(htmlPath, { captureReferenceScreenshot: false });
      const audit = await auditCompiledPptx(res.deckIR, res.pptxBuffer);

      expect(audit.validOoxmlStructure).toBe(true);
      expect(audit.slideCount).toBe(3);

      const zip = await JSZip.loadAsync(res.pptxBuffer);

      // ─── SLIDE 1: Complex Table ─────────────────────────────────────────────
      const slide1Xml = await zip.file('ppt/slides/slide1.xml')!.async('string');
      expect(slide1Xml).not.toContain('⟪H2P_IMATH_'); // zero sentinel leaks
      expect(slide1Xml).not.toContain('\\frac'); // zero raw LaTeX <annotation> leaks
      expect(slide1Xml).not.toContain('sqrt(c)'); // zero .katex-html duplicate leaks

      const doc1 = parseXmlDocument(slide1Xml);
      expect(doc1.root.attrs['xmlns:mc']).toBe(
        'http://schemas.openxmlformats.org/markup-compatibility/2006'
      );
      expect(doc1.root.attrs['xmlns:a14']).toBe(
        'http://schemas.microsoft.com/office/drawing/2010/main'
      );
      expect(doc1.root.attrs['xmlns:m']).toBe(
        'http://schemas.openxmlformats.org/officeDocument/2006/math'
      );

      // Shape-level <mc:AlternateContent> wraps the math-bearing table <p:graphicFrame> at <p:spTree> level
      const spTree1 = findFirstChild(findFirstChild(doc1.root, 'p:cSld')!, 'p:spTree')!;
      const topAlts1 = spTree1.children.filter(
        (c) => c.type === 'element' && c.tag === 'mc:AlternateContent'
      );
      expect(topAlts1).toHaveLength(1);
      const tblChoice = findFirstChild(topAlts1[0] as any, 'mc:Choice')!;
      const tblFallback = findFirstChild(topAlts1[0] as any, 'mc:Fallback')!;
      expect(tblChoice.attrs.Requires).toBe('a14');
      expect(findAllDescendants(tblFallback, (n) => n.tag === 'a14:m')).toHaveLength(0);

      const tables = findAllDescendants(tblChoice, (n) => n.tag === 'a:tbl');
      expect(tables).toHaveLength(1);

      const gridCols = findAllDescendants(tables[0], (n) => n.tag === 'a:gridCol');
      expect(gridCols).toHaveLength(7);
      const totalTblWidthEmu = gridCols.reduce((sum, gc) => sum + Number(gc.attrs.w || 0), 0);
      // Must fit strictly inside 13.333in slide width (12,192,000 EMU)
      expect(totalTblWidthEmu).toBeLessThanOrEqual(12_200_000);
      expect(totalTblWidthEmu).toBeGreaterThan(8_000_000);

      // Verify colspan (gridSpan) and rowspan (rowSpan) exist cleanly
      const cells = findAllDescendants(tables[0], (n) => n.tag === 'a:tc');
      expect(cells.some((c) => c.attrs.gridSpan === '3')).toBe(true);
      expect(cells.some((c) => c.attrs.gridSpan === '2')).toBe(true);
      expect(cells.some((c) => c.attrs.rowSpan === '2')).toBe(true);

      // Verify point-based cell margins (must NOT be ~72x inflated inches!)
      const tcPrs = findAllDescendants(tables[0], (n) => n.tag === 'a:tcPr');
      const marLs = tcPrs.map((p) => Number(p.attrs.marL || 0)).filter((v) => v > 0);
      expect(marLs.length).toBeGreaterThan(0);
      expect(Math.max(...marLs)).toBeLessThan(250_000); // <= ~20pt, not millions of EMU!

      // Verify translucent rgba cell fill preserved alpha (< 100000)
      const cellAlphas = findAllDescendants(tables[0], (n) => n.tag === 'a:alpha')
        .map((a) => Number(a.attrs.val || 100000));
      expect(cellAlphas.some((a) => a > 0 && a < 90000)).toBe(true);

      // Verify inline native OMML INSIDE table cell uses direct <a14:m><m:oMathPara><m:oMath>
      // (NEVER <mc:AlternateContent> inside <a:p>, and NEVER bare <m:oMath> without <m:oMathPara>!)
      const tblMathZones = findAllDescendants(tables[0], (n) => n.tag === 'a14:m');
      expect(tblMathZones.length).toBeGreaterThanOrEqual(1);
      expect(findFirstChild(tblMathZones[0], 'm:oMathPara')).toBeDefined();
      expect(findAllDescendants(tblMathZones[0], (n) => n.tag === 'm:f').length).toBeGreaterThanOrEqual(1);
      expect(findAllDescendants(tblMathZones[0], (n) => n.tag === 'm:rad').length).toBeGreaterThanOrEqual(1);

      // ─── SLIDE 2: Inline & Display Math Formulas ────────────────────────────
      const slide2Xml = await zip.file('ppt/slides/slide2.xml')!.async('string');
      expect(slide2Xml).not.toContain('⟪H2P_IMATH_');
      expect(slide2Xml).not.toContain('\\mathbb');
      expect(slide2Xml).not.toContain('x in R^d');
      expect(slide2Xml).not.toContain('theta_*');

      const doc2 = parseXmlDocument(slide2Xml);
      // STRICT MS-ODRAWXML INVARIANT #1: ZERO <mc:AlternateContent> inside any <a:p>!
      for (const p of findAllDescendants(doc2.root, (n) => n.tag === 'a:p')) {
        expect(findAllDescendants(p, (n) => n.tag === 'mc:AlternateContent')).toHaveLength(0);
        // STRICT CT_TextParagraph INVARIANT #2: AT MOST ONE <a:pPr> per <a:p> (at child index 0)!
        const pPrChildren = p.children.filter((c) => c.type === 'element' && c.tag === 'a:pPr');
        expect(pPrChildren.length).toBeLessThanOrEqual(1);
      }

      // STRICT MS-ODRAWXML INVARIANT #3: EVERY <a14:m> MUST contain <m:oMathPara><m:oMath>
      const allA14m2 = findAllDescendants(doc2.root, (n) => n.tag === 'a14:m');
      expect(allA14m2.length).toBe(4); // 3 inline + 1 display
      for (const mZone of allA14m2) {
        const oMathPara = findFirstChild(mZone, 'm:oMathPara');
        expect(oMathPara).toBeDefined();
        expect(findFirstChild(oMathPara!, 'm:oMath')).toBeDefined();
      }

      // Shape-level <mc:AlternateContent> wraps both the inline-math prose box and display-math box
      const spTree2 = findFirstChild(findFirstChild(doc2.root, 'p:cSld')!, 'p:spTree')!;
      const topAlts2 = spTree2.children.filter(
        (c) => c.type === 'element' && c.tag === 'mc:AlternateContent'
      );
      expect(topAlts2.length).toBeGreaterThanOrEqual(2);
      for (const alt of topAlts2) {
        const choice = findFirstChild(alt as any, 'mc:Choice')!;
        const fallback = findFirstChild(alt as any, 'mc:Fallback')!;
        expect(choice.attrs.Requires).toBe('a14');
        expect(findAllDescendants(choice, (n) => n.tag === 'a14:m').length).toBeGreaterThanOrEqual(1);
        expect(findAllDescendants(fallback, (n) => n.tag === 'a14:m')).toHaveLength(0);
        expect(findAllDescendants(fallback, (n) => n.tag === 'a:t').length).toBeGreaterThanOrEqual(1);
      }

      // Find the Choice paragraph containing '给定输入向量'
      const choiceParas2 = topAlts2.flatMap((alt) =>
        findAllDescendants(findFirstChild(alt as any, 'mc:Choice')!, (n) => n.tag === 'a:p')
      );
      const prosePara = choiceParas2.find((p) =>
        findAllDescendants(p, (n) => n.tag === 'a:t').some((t) =>
          t.children.some((c) => c.type === 'text' && c.text.includes('给定输入向量'))
        )
      );
      expect(prosePara).toBeDefined();

      // All 3 inline formulas must live directly inside the SAME single <a:p> as direct <a14:m><m:oMathPara><m:oMath>
      const directInlineZones = prosePara!.children.filter(
        (c) => c.type === 'element' && c.tag === 'a14:m'
      );
      expect(directInlineZones).toHaveLength(3);

      // Every structural <m:fPr> / <m:radPr> must carry <m:ctrlPr> inheriting light text color (#E2E8F0)
      const fPrs2 = findAllDescendants(prosePara!, (n) => n.tag === 'm:fPr');
      expect(fPrs2.length).toBe(1);
      const ctrlPr = findFirstChild(fPrs2[0], 'm:ctrlPr');
      expect(ctrlPr).toBeDefined();
      const ctrlColor = findAllDescendants(ctrlPr!, (n) => n.tag === 'a:srgbClr')[0]?.attrs.val;
      expect(ctrlColor).toBe('E2E8F0');

      // Display equation must have <m:oMathParaPr>, <m:nary> (sum), and <m:m> (2x2 matrix)
      const displayPara = allA14m2.find(
        (z) => findAllDescendants(z, (n) => n.tag === 'm:oMathParaPr').length === 1
      );
      expect(displayPara).toBeDefined();
      expect(findAllDescendants(displayPara!, (n) => n.tag === 'm:nary').length).toBe(1);
      expect(findAllDescendants(displayPara!, (n) => n.tag === 'm:m').length).toBe(1);

      // ─── SLIDE 3: Modern Colors, Typography, Sup/Sub, Rotation, Visuals ─────
      const slide3Xml = await zip.file('ppt/slides/slide3.xml')!.async('string');
      expect(slide3Xml).toContain('REVENUE GROWTH Q4'); // text-transform: uppercase applied
      expect(slide3Xml).not.toContain('HOVER HINT'); // opacity: 0 ::after pseudo-element must NOT leak!
      expect(slide3Xml).not.toContain('ui-sans-serif'); // zero generic CSS font leaks
      expect(slide3Xml).not.toContain('system-ui');

      const doc3 = parseXmlDocument(slide3Xml);
      // Mixed normal-flow container (`Alice Chen<sup>1</sup>, Bob Wang<sup>2</sup> ... <div>...</div>`)
      // must keep the contiguous inline run inside ONE single unified paragraph (zero splintering!)
      const allParas3 = findAllDescendants(doc3.root, (n) => n.tag === 'a:p');
      const authorPara = allParas3.find((p) => {
        const joined = findAllDescendants(p, (n) => n.tag === 'a:t')
          .map((t) => t.children.map((c) => (c.type === 'text' ? c.text : '')).join(''))
          .join('');
        return joined.includes('Alice Chen') && joined.includes('Bob Wang') && joined.includes('Carol Li');
      });
      expect(authorPara).toBeDefined();
      const allRPr3 = findAllDescendants(doc3.root, (n) => n.tag === 'a:rPr');
      // <sup> & <sub> baseline emitted
      expect(allRPr3.some((r) => Number(r.attrs.baseline || 0) > 0)).toBe(true);
      expect(allRPr3.some((r) => Number(r.attrs.baseline || 0) < 0)).toBe(true);
      // CJK runs tagged zh-CN
      expect(allRPr3.some((r) => r.attrs.lang === 'zh-CN')).toBe(true);

      // Rotated badge emits <a:xfrm rot="...">
      const xfrms3 = findAllDescendants(doc3.root, (n) => n.tag === 'a:xfrm');
      expect(xfrms3.some((x) => x.attrs.rot && Number(x.attrs.rot) !== 0)).toBe(true);

      // Multi-line paragraph emits anchor="t" on <a:bodyPr>
      const bodyPrs3 = findAllDescendants(doc3.root, (n) => n.tag === 'a:bodyPr');
      expect(bodyPrs3.some((b) => b.attrs.anchor === 't')).toBe(true);

      // Gradient bar with transparent stop does NOT interpolate to black 000000
      const gradFills3 = findAllDescendants(doc3.root, (n) => n.tag === 'a:gradFill');
      expect(gradFills3.length).toBeGreaterThanOrEqual(1);
      const orangeGrad = gradFills3.find((g) =>
        findAllDescendants(g, (n) => n.tag === 'a:srgbClr').some((c) => c.attrs.val === 'FF5500')
      );
      expect(orangeGrad).toBeDefined();
      const orangeStops = findAllDescendants(orangeGrad!, (n) => n.tag === 'a:srgbClr');
      expect(orangeStops.every((c) => c.attrs.val === 'FF5500')).toBe(true);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }, 45000);
});
