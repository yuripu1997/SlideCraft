import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditCompiledPptx } from '../benchmark/evaluator.js';
import { convertHtmlToPptx } from '../index.js';

const FIXTURES_DIR = path.resolve(process.cwd(), 'fixtures');

describe('End-to-End HTML-to-PPTX Hybrid Compilation & OOXML Audit', () => {
  it('compiles 01-glassmorphism-bento with 100% editable text, gradient runs, hybrid shells, groups, and SVG blips', async () => {
    const res = await convertHtmlToPptx(
      path.join(FIXTURES_DIR, '01-glassmorphism-bento.html'),
      { captureReferenceScreenshot: false }
    );
    const audit = await auditCompiledPptx(res.deckIR, res.pptxBuffer);

    expect(audit.validOoxmlStructure).toBe(true);
    expect(audit.nativeEditableCharRatePct).toBe(100);
    expect(audit.slides[0].gradientTextRuns).toBeGreaterThanOrEqual(4);
    expect(audit.slides[0].hybridShells).toBeGreaterThanOrEqual(3);
    expect(audit.slides[0].compositeGroups).toBeGreaterThanOrEqual(3);
    expect(audit.slides[0].vectorSvgs).toBe(3);
  }, 30000);

  it('compiles 02-data-charts-table with native ECharts combo chart, peeled SVG labels, and native table', async () => {
    const res = await convertHtmlToPptx(
      path.join(FIXTURES_DIR, '02-data-charts-table.html'),
      { captureReferenceScreenshot: false }
    );
    const audit = await auditCompiledPptx(res.deckIR, res.pptxBuffer);

    expect(audit.validOoxmlStructure).toBe(true);
    expect(audit.nativeEditableCharRatePct).toBe(100);
    expect(audit.slides[0].nativeCharts).toBe(1);
    expect(audit.slides[0].nativeTables).toBe(1);
    expect(audit.slides[0].vectorSvgs).toBe(1);
    expect(audit.slides[0].duplicateSpIds).toHaveLength(0);
  }, 30000);

  it('compiles 03-math-and-code with native OMML equations and multi-run syntax-highlighted code', async () => {
    const res = await convertHtmlToPptx(
      path.join(FIXTURES_DIR, '03-math-and-code.html'),
      { captureReferenceScreenshot: false }
    );
    const audit = await auditCompiledPptx(res.deckIR, res.pptxBuffer);

    expect(audit.validOoxmlStructure).toBe(true);
    expect(audit.nativeEditableCharRatePct).toBeGreaterThanOrEqual(98);
    expect(audit.slides[0].nativeMathEquations).toBe(3);
  }, 30000);

  it('compiles 04-animations-and-morph with steady-state fast-forward, <p:timing> animations, and Morph transition', async () => {
    const res = await convertHtmlToPptx(
      path.join(FIXTURES_DIR, '04-animations-and-morph.html'),
      { captureReferenceScreenshot: false }
    );
    const audit = await auditCompiledPptx(res.deckIR, res.pptxBuffer);

    expect(audit.validOoxmlStructure).toBe(true);
    expect(audit.slideCount).toBe(2);
    expect(audit.nativeEditableCharRatePct).toBe(100);
    expect(audit.slides[0].entranceAnimations).toBeGreaterThanOrEqual(5);
    expect(audit.slides[0].hasMorphTransition).toBe(false);
    expect(audit.slides[1].hasMorphTransition).toBe(true);
    expect(audit.slides[0].morphAnchors).toBe(3);
    expect(audit.slides[1].morphAnchors).toBe(3);
  }, 30000);
});
