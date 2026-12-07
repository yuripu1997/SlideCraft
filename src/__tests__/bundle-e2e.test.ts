import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import { auditCompiledPptx } from '../benchmark/evaluator.js';
import { BundleSandboxManager } from '../bundle/bundle-manager.js';
import { compileBundleSessionToPptx } from '../bundle/bundle-compiler.js';
import { discoverBundleSlides } from '../bundle/smart-discovery.js';
import { convertHtmlToPptx } from '../index.js';

const BUNDLES_DIR = path.resolve(process.cwd(), 'fixtures', 'bundles');
const TEST2_HTML = path.resolve(process.cwd(), 'test', 'test2', 'presentation.html');

describe('Multi-File HTML Bundle (.zip with JS/CSS/ESM/Shell) End-to-End Conversion', () => {
  it('discovers all 3 JS-paginated slides, runs lazy ECharts on slide 2, strips floating nav bar, and outputs valid PPTX', async () => {
    const zipPath = path.join(BUNDLES_DIR, 'ai-js-paginated-bundle.zip');
    const res = await convertHtmlToPptx(zipPath);
    const audit = await auditCompiledPptx(res.deckIR, res.pptxBuffer);

    expect(audit.validOoxmlStructure).toBe(true);
    expect(audit.slideCount).toBe(3);
    expect(audit.nativeEditableCharRatePct).toBe(100);
    // Slide 2 has the lazy-initialized ECharts instance!
    expect(audit.slides[1].nativeCharts).toBe(1);
    // Ensure floating `Prev | 1 / 3 | Next` nav bar text was stripped!
    const slide1Texts = res.deckIR.slides[0].elements
      .filter((e) => e.kind === 'text')
      .map((e) => e.runs.map((r) => r.text).join(''))
      .join(' ');
    expect(slide1Texts).not.toContain('1 / 3');
  }, 45000);

  it('strips index.html iframe shell and merges slides/01~03.html with shared CSS into one 3-slide PPTX', async () => {
    const zipPath = path.join(BUNDLES_DIR, 'multi-html-iframe-bundle.zip');
    const res = await convertHtmlToPptx(zipPath);
    const audit = await auditCompiledPptx(res.deckIR, res.pptxBuffer);

    expect(audit.validOoxmlStructure).toBe(true);
    expect(audit.slideCount).toBe(3);
    expect(audit.nativeEditableCharRatePct).toBe(100);
  }, 45000);

  it('converts CSS-scaled 13-slide transitioned deck (test/test2) with all 13 slides, dark backdrop, auto-play animations, scaled fonts, and settled counters', async () => {
    let htmlBuf: Buffer | null = null;
    try {
      htmlBuf = await fs.readFile(TEST2_HTML);
    } catch {
      return; // Skip gracefully if local test fixture is absent
    }

    const mgr = new BundleSandboxManager();
    const session = await mgr.createSessionFromEntries(
      [{ relativePath: 'presentation.html', content: htmlBuf }],
      'presentation.html'
    );
    const baseUrl = `http://h2p.local/sandbox/${session.sessionId}/`;
    const disc = await discoverBundleSlides(session, baseUrl);

    expect(disc.paginationMode).toBe('js-state-stepper');
    expect(disc.slides).toHaveLength(13);

    const art = await compileBundleSessionToPptx(session, disc.slides, baseUrl);
    expect(art.audit.validOoxmlStructure).toBe(true);
    expect(art.audit.slideCount).toBe(13);
    expect(art.audit.nativeEditableCharRatePct).toBe(100);
    // Deduplicated media keeps 13-slide deck well under 2 MB
    expect(art.pptxBuffer.byteLength).toBeLessThan(2 * 1024 * 1024);

    // Every slide preserves the dark cosmic stage backdrop (never falls back to solid white)
    for (const s of art.deckIR.slides) {
      expect(s.background.mode).toBe('raster-backdrop');
    }

    // Slide 1 cover title split cleanly onto 2 lines at CSS-scale-calibrated 144px (= 72pt)
    const s1Runs = art.deckIR.slides[0].elements
      .filter((e) => e.kind === 'text')
      .flatMap((e) => e.runs);
    expect(s1Runs.some((r) => r.text === 'NEON HALLOWS' && r.fontSizePx >= 140)).toBe(true);
    expect(s1Runs.some((r) => r.text === 'ARENA' && r.fontSizePx >= 140)).toBe(true);
    // Never leak raw CSS generic keyword `ui-monospace` into PPTX XML
    expect(s1Runs.every((r) => !r.fontFamily.startsWith('ui-'))).toBe(true);

    // Slide 2 JS counters settled completely (6, 8, 3, 60, 120)
    const s2TextSet = new Set(
      art.deckIR.slides[1].elements
        .filter((e) => e.kind === 'text')
        .map((e) => e.runs.map((r) => r.text).join('').trim())
    );
    for (const expectedNum of ['6', '8', '3', '60', '120']) {
      expect(s2TextSet.has(expectedNum)).toBe(true);
    }

    // Verify OOXML auto-play animation trigger & fade transition on Slide 2
    const zip = await JSZip.loadAsync(art.pptxBuffer);
    const slide2Xml = await zip.file('ppt/slides/slide2.xml')!.async('string');
    expect(slide2Xml).toContain('<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>');
    expect(slide2Xml).toContain('<p:transition spd="med"><p:fade/></p:transition>');
    expect(slide2Xml).not.toContain('ui-monospace');
  }, 90000);
});
