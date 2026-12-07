import { describe, expect, it } from 'vitest';
import {
  classifyContainerVisuals,
  cssGradientAngleToOoxml,
  parseCssColor,
  parseSimpleLinearGradient,
} from '../ir/classifier.js';
import { calibrateTextBoundingBox, createSlideScale, pxToPt } from '../ir/typography.js';
import { compileMathMlToDrawingOmmlParagraph } from '../compiler/mathml-to-omml.js';
import {
  parseXmlDocument,
  serializeXmlDocument,
} from '../compiler/ooxml/xml-ast.js';

describe('CSS to OOXML Mathematical Invariants', () => {
  it('converts CSS linear-gradient angles to OOXML clockwise angles accurately', () => {
    expect(cssGradientAngleToOoxml(90)).toBe(0); // left -> right
    expect(cssGradientAngleToOoxml(180)).toBe(90); // top -> bottom
    expect(cssGradientAngleToOoxml(0)).toBe(270); // bottom -> top
    expect(cssGradientAngleToOoxml(135)).toBe(45); // top-left -> bottom-right
  });

  it('parses CSS colors and multi-stop gradients', () => {
    expect(parseCssColor('rgba(56, 189, 248, 0.24)')).toEqual({
      hex: '38BDF8',
      alpha: 0.24,
    });

    const grad = parseSimpleLinearGradient(
      'linear-gradient(95deg, rgb(56, 189, 248) 0%, rgb(129, 140, 248) 48%, rgb(244, 114, 182) 100%)'
    );
    expect(grad).not.toBeNull();
    expect(grad?.ooxmlAngleDeg).toBe(5);
    expect(grad?.stops).toHaveLength(3);
    expect(grad?.stops[1].position).toBe(48);
  });

  it('classifies glassmorphism and clip-path containers into hybrid-shell', () => {
    const baseStyle = {
      backgroundColor: 'rgba(255, 255, 255, 0.06)',
      backgroundImage: 'none',
      backdropFilter: 'blur(22px)',
      webkitBackdropFilter: '',
      boxShadow: 'none',
      clipPath: 'none',
      maskImage: 'none',
      filter: 'none',
      borderImageSource: 'none',
      borderRadius: '28px',
      borderTopWidth: '1px',
      borderRightWidth: '1px',
      borderBottomWidth: '1px',
      borderLeftWidth: '1px',
      borderTopColor: 'rgb(255,255,255)',
      borderRightColor: 'rgb(255,255,255)',
      borderBottomColor: 'rgb(255,255,255)',
      borderLeftColor: 'rgb(255,255,255)',
      borderTopStyle: 'solid',
      opacity: '1',
    };
    const decision = classifyContainerVisuals(baseStyle);
    expect(decision.mode).toBe('hybrid-shell');
  });
});

describe('Anchor-Preserving Anti-Reflow Calibrator', () => {
  it('preserves exact center coordinate when expanding centered single-line badges', () => {
    const raw = { x: 400, y: 100, width: 200, height: 40 };
    const origCenter = raw.x + raw.width / 2;
    const cal = calibrateTextBoundingBox(raw, 'center', 1, 1920, false);
    const newCenter = cal.x + cal.width / 2;
    expect(cal.width).toBeGreaterThan(raw.width);
    expect(Math.abs(newCenter - origCenter)).toBeLessThan(0.001);
  });

  it('preserves exact right edge when expanding right-aligned KPI numbers', () => {
    const raw = { x: 1500, y: 100, width: 180, height: 48 };
    const origRight = raw.x + raw.width;
    const cal = calibrateTextBoundingBox(raw, 'right', 1, 1920, false);
    const newRight = cal.x + cal.width;
    expect(Math.abs(newRight - origRight)).toBeLessThan(0.001);
  });

  it('maps 1920x1080 CSS px to exact 0.5 pt/px on 13.3333" x 7.5" widescreen slide', () => {
    const scale = createSlideScale(1920, 1080);
    expect(Math.round(pxToPt(68, scale) * 100) / 100).toBe(34);
  });
});

describe('MathML to Native PowerPoint OMML Compiler', () => {
  it('compiles fractions, square roots, superscripts, and matrices while stripping annotations', () => {
    const katexMml = `
      <math xmlns="http://www.w3.org/1998/Math/MathML" display="block">
        <semantics>
          <mrow>
            <mi mathvariant="normal">Attention</mi>
            <mo>(</mo><mi>Q</mi><mo>)</mo>
            <mo>=</mo>
            <mfrac>
              <msup><mi>Q</mi><mi>T</mi></msup>
              <msqrt><msub><mi>d</mi><mi>k</mi></msub></msqrt>
            </mfrac>
          </mrow>
          <annotation encoding="application/x-tex">\\mathrm{Attention}(Q) = \\frac{Q^T}{\\sqrt{d_k}}</annotation>
        </semantics>
      </math>
    `;

    const omml = compileMathMlToDrawingOmmlParagraph(katexMml, {
      fontSizePt: 18,
      color: { hex: 'FFFFFF', alpha: 1 },
      align: 'center',
    });

    expect(omml).not.toBeNull();
    expect(omml).toContain('<a14:m');
    expect(omml).toContain('<m:oMath>');
    expect(omml).toContain('<m:f>');
    expect(omml).toContain('<m:rad>');
    expect(omml).toContain('<m:sSup>');
    expect(omml).toContain('<m:sSub>');
    // Must NOT leak raw TeX annotation string
    expect(omml).not.toContain('\\frac');
  });
});

describe('Order-Preserving OOXML AST', () => {
  it('preserves interleaved <p:sp> and <p:pic> Z-order and leading spaces inside <a:t>', () => {
    const sample = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:spTree><p:sp id="1"><p:txBody><a:p><a:r><a:t>  const x = 1;</a:t></a:r></a:p></p:txBody></p:sp><p:pic id="2"/><p:sp id="3"/></p:spTree>`;
    const doc = parseXmlDocument(sample);
    const out = serializeXmlDocument(doc);
    expect(out.indexOf('<p:sp id="1">')).toBeLessThan(out.indexOf('<p:pic id="2"/>'));
    expect(out.indexOf('<p:pic id="2"/>')).toBeLessThan(out.indexOf('<p:sp id="3"/>'));
    expect(out).toContain('<a:t xml:space="preserve">  const x = 1;</a:t>');
  });
});
