import JSZip from 'jszip';
import {
  findAllDescendants,
  parseXmlDocument,
} from '../compiler/ooxml/xml-ast.js';
import { DeckIR } from '../ir/types.js';

export interface SlideAuditMetrics {
  slideNumber: number;
  title: string;
  backgroundMode: string;
  nativeShapes: number;
  nativeTextBoxes: number;
  gradientTextRuns: number;
  hybridShells: number;
  vectorSvgs: number;
  nativeMathEquations: number;
  nativeTables: number;
  nativeCharts: number;
  compositeGroups: number;
  entranceAnimations: number;
  morphAnchors: number;
  hasMorphTransition: boolean;
  duplicateSpIds: string[];
  danglingRelIds: string[];
  textOverlapCount: number;
}

export interface DeckAuditReport {
  sourcePath: string;
  slideCount: number;
  validOoxmlStructure: boolean;
  /** Ratio of visible DOM characters preserved as native editable OOXML text/math/table/chart (0..100%) */
  nativeEditableCharRatePct: number;
  totalSourceChars: number;
  totalEditablePptxChars: number;
  slides: SlideAuditMetrics[];
  issues: string[];
}

function normalizeTextForComparison(str: string): string {
  return str.replace(/[\s\u00A0\u200B]+/g, '');
}

/**
 * Stage 4: Deep OOXML Package & Fidelity Auditor
 * Inspects the compiled `.pptx` ZIP archive to verify:
 * - Valid XML parsing on all parts & relationships
 * - Zero duplicate `p:cNvPr/@id` shape IDs (prevents PowerPoint repair warnings)
 * - Zero dangling `r:embed` / `r:id` relationship pointers
 * - Native Editable Character Rate (%)
 * - Rich OOXML feature counts (Groups, Gradient Text, OMML Equations, SVG Blips, Charts, Animations, Morph)
 */
export async function auditCompiledPptx(
  deckIR: DeckIR,
  pptxBuffer: Buffer
): Promise<DeckAuditReport> {
  const zip = await JSZip.loadAsync(pptxBuffer);
  const issues: string[] = [];

  const ctXml = await zip.file('[Content_Types].xml')?.async('string');
  if (!ctXml) {
    issues.push('Missing [Content_Types].xml');
  } else {
    parseXmlDocument(ctXml);
  }

  let totalSourceChars = 0;
  let totalEditablePptxChars = 0;
  const slideReports: SlideAuditMetrics[] = [];

  for (let i = 0; i < deckIR.slides.length; i++) {
    const slideIR = deckIR.slides[i];
    const slideNum = i + 1;
    const slideXmlPath = `ppt/slides/slide${slideNum}.xml`;
    const relsXmlPath = `ppt/slides/_rels/slide${slideNum}.xml.rels`;

    // Count expected source visible characters from SlideIR
    for (const el of slideIR.elements) {
      if (el.kind === 'text') {
        totalSourceChars += normalizeTextForComparison(
          el.runs.map((r) => r.text).join('')
        ).length;
      } else if (el.kind === 'table') {
        for (const row of el.rows) {
          for (const cell of row) {
            totalSourceChars += normalizeTextForComparison(
              cell.runs.map((r) => r.text).join('')
            ).length;
          }
        }
      } else if (el.kind === 'math') {
        // Strip hidden <annotation encoding="application/x-tex"> source before counting visible math glyphs
        const cleanMml = el.mathml
          .replace(/<annotation[\s\S]*?<\/annotation>/gi, '')
          .replace(/<annotation-xml[\s\S]*?<\/annotation-xml>/gi, '');
        totalSourceChars += Math.max(
          1,
          normalizeTextForComparison(cleanMml.replace(/<[^>]+>/g, '')).length
        );
      }
    }

    const slideXml = await zip.file(slideXmlPath)?.async('string');
    const relsXml = await zip.file(relsXmlPath)?.async('string');
    if (!slideXml || !relsXml) {
      issues.push(`Missing slide XML or rels for slide ${slideNum}`);
      continue;
    }

    const slideDoc = parseXmlDocument(slideXml);
    const relsDoc = parseXmlDocument(relsXml);

    // Build set of valid rIds in slideN.xml.rels and verify targets exist in ZIP
    const validRelIds = new Set<string>();
    for (const rel of findAllDescendants(relsDoc.root, (n) => n.tag === 'Relationship')) {
      const rId = rel.attrs.Id;
      const target = rel.attrs.Target;
      if (rId) validRelIds.add(rId);
      if (target && !target.startsWith('http')) {
        const normalizedZipPath = target.startsWith('/')
          ? target.slice(1)
          : target.startsWith('../')
          ? `ppt/${target.slice(3)}`
          : `ppt/slides/${target}`;
        if (!zip.file(normalizedZipPath)) {
          issues.push(`Slide ${slideNum}: missing media/rel target ${normalizedZipPath}`);
        }
      }
    }

    // Check duplicate cNvPr/@id
    const seenIds = new Set<string>();
    const duplicateSpIds: string[] = [];
    let morphAnchors = 0;
    for (const cNvPr of findAllDescendants(slideDoc.root, (n) => n.tag === 'p:cNvPr')) {
      const id = cNvPr.attrs.id;
      if (id) {
        if (seenIds.has(id)) duplicateSpIds.push(id);
        seenIds.add(id);
      }
      if (cNvPr.attrs.name?.startsWith('!!')) {
        morphAnchors++;
      }
    }
    if (duplicateSpIds.length > 0) {
      issues.push(`Slide ${slideNum}: duplicate cNvPr IDs [${duplicateSpIds.join(', ')}]`);
    }

    // Check dangling r:embed / r:id references inside slideN.xml
    const danglingRelIds: string[] = [];
    for (const node of findAllDescendants(
      slideDoc.root,
      (n) => Boolean(n.attrs['r:embed'] || n.attrs['r:id'])
    )) {
      const ref = node.attrs['r:embed'] || node.attrs['r:id'];
      if (ref && !validRelIds.has(ref)) {
        danglingRelIds.push(ref);
      }
    }
    if (danglingRelIds.length > 0) {
      issues.push(`Slide ${slideNum}: dangling relationship IDs [${danglingRelIds.join(', ')}]`);
    }

    // Count native editable characters inside `<a:t>` (excluding duplicate `<mc:Fallback>`),
    // `<m:t>`, and OMML structural operator/delimiter attributes
    const strippedFallbackXml = slideXml.replace(/<mc:Fallback>[\s\S]*?<\/mc:Fallback>/g, '');
    const strippedDoc = parseXmlDocument(strippedFallbackXml);
    const textLeaves = findAllDescendants(
      strippedDoc.root,
      (n) => n.tag === 'a:t' || n.tag === 'm:t'
    );
    for (const leaf of textLeaves) {
      const txt = leaf.children
        .map((c) => (c.type === 'text' ? c.text : ''))
        .join('');
      totalEditablePptxChars += normalizeTextForComparison(txt).length;
    }
    const ommlOperatorNodes = findAllDescendants(
      strippedDoc.root,
      (n) => n.tag === 'm:chr' || n.tag === 'm:begChr' || n.tag === 'm:endChr'
    );
    for (const opNode of ommlOperatorNodes) {
      const val = opNode.attrs['m:val'] || opNode.attrs.val || '';
      totalEditablePptxChars += normalizeTextForComparison(val).length;
    }

    // Count OOXML feature nodes (excluding `<mc:Fallback>` duplicate shapes/tables)
    const allSp = findAllDescendants(strippedDoc.root, (n) => n.tag === 'p:sp');
    let nativeTextBoxes = 0;
    let nativeShapes = 0;
    for (const sp of allSp) {
      const hasTx = sp.children.some((c) => c.type === 'element' && c.tag === 'p:txBody');
      if (hasTx) nativeTextBoxes++;
      else nativeShapes++;
    }

    const gradientTextRuns = findAllDescendants(
      strippedDoc.root,
      (n) =>
        n.tag === 'a:rPr' &&
        n.children.some(
          (c) =>
            (c.type === 'element' && c.tag === 'a:gradFill') ||
            (c.type === 'raw' && c.xml.includes('<a:gradFill'))
        )
    ).length;

    const vectorSvgs = (strippedFallbackXml.match(/asvg:svgBlip/g) || []).length;
    const nativeMathEquations = (strippedFallbackXml.match(/<m:oMath\b/g) || []).length;
    const nativeTables = findAllDescendants(strippedDoc.root, (n) => n.tag === 'a:tbl').length;
    const nativeCharts = findAllDescendants(strippedDoc.root, (n) => n.tag === 'c:chart').length;
    const compositeGroups = findAllDescendants(strippedDoc.root, (n) => n.tag === 'p:grpSp').length;
    const entranceAnimations = (slideXml.match(/presetClass="entr"/g) || []).length;
    const hasMorphTransition = /<p159:morph\b/.test(slideXml);
    const hybridShells = slideIR.elements.filter((e) => e.kind === 'hybrid-shell').length;

    // Check unintentional bounding-box overlaps among sibling text elements
    const textEls = slideIR.elements.filter((e) => e.kind === 'text');
    let textOverlapCount = 0;
    for (let a = 0; a < textEls.length; a++) {
      for (let b = a + 1; b < textEls.length; b++) {
        const r1 = textEls[a].rawRect;
        const r2 = textEls[b].rawRect;
        const ix = Math.max(0, Math.min(r1.x + r1.width, r2.x + r2.width) - Math.max(r1.x, r2.x));
        const iy = Math.max(0, Math.min(r1.y + r1.height, r2.y + r2.height) - Math.max(r1.y, r2.y));
        const interArea = ix * iy;
        const minArea = Math.max(1, Math.min(r1.width * r1.height, r2.width * r2.height));
        if (interArea / minArea > 0.35) {
          textOverlapCount++;
        }
      }
    }

    slideReports.push({
      slideNumber: slideNum,
      title: slideIR.title,
      backgroundMode: slideIR.background.mode,
      nativeShapes,
      nativeTextBoxes,
      gradientTextRuns,
      hybridShells,
      vectorSvgs,
      nativeMathEquations,
      nativeTables,
      nativeCharts,
      compositeGroups,
      entranceAnimations,
      morphAnchors,
      hasMorphTransition,
      duplicateSpIds,
      danglingRelIds,
      textOverlapCount,
    });
  }

  const nativeEditableCharRatePct =
    totalSourceChars === 0
      ? 100
      : Math.min(100, Math.round((totalEditablePptxChars / totalSourceChars) * 1000) / 10);

  return {
    sourcePath: deckIR.sourcePath,
    slideCount: deckIR.slides.length,
    validOoxmlStructure: issues.length === 0,
    nativeEditableCharRatePct,
    totalSourceChars,
    totalEditablePptxChars,
    slides: slideReports,
    issues,
  };
}
