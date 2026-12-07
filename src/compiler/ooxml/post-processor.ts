import crypto from 'node:crypto';
import JSZip from 'jszip';
import { pxToPt } from '../../ir/typography.js';
import { DeckIR } from '../../ir/types.js';
import {
  compileMathMlToDisplayOmml,
  compileMathMlToInlineOmml,
} from '../mathml-to-omml.js';
import {
  BaseCompilationOutput,
  H2P_OBJECT_PREFIX,
  PostProcessSlideManifest,
} from '../pptx-compiler.js';
import { embedDeckFontsIntoPptx } from './font-embedder.js';
import { injectNativeShapeGroups } from './group-injector.js';
import { attachDualLayerSvgBlip, ensureSvgContentType } from './svg-blip-injector.js';
import {
  injectShapeLinearGradient,
  injectTextRunEffects,
} from './text-effects.js';
import {
  attachTransitionAndTimingToSlide,
  buildSlideTimingXml,
  buildSlideTransitionXml,
  ResolvedAnimationTarget,
} from './timing-animator.js';
import {
  cloneXmlNode,
  findAllDescendants,
  findFirstChild,
  getShapeCNvPr,
  parseXmlDocument,
  serializeXmlDocument,
  XmlElementNode,
  XmlNode,
} from './xml-ast.js';

export interface PostProcessOptions {
  enableAnimations?: boolean;
  enableMorph?: boolean;
  enableGroups?: boolean;
}

/**
 * Stage 3B: Opens the generated `.pptx` ZIP archive and executes surgical, schema-validated
 * OOXML upgrades on `slideN.xml`, `_rels/slideN.xml.rels`, and `[Content_Types].xml`:
 * 1. Slide & shape multi-stop translucent linear gradients (`<a:gradFill>`)
 * 2. Native gradient-clipped text & text outer glow/shadow (`<a:rPr><a:gradFill>`, `<a:effectLst>`)
 * 3. KaTeX / MathJax MathML -> Native editable PowerPoint Equations (`<a14:m><m:oMathPara><m:oMath>`)
 * 4. Dual-layer infinite-resolution Vector SVGs (`<asvg:svgBlip>`)
 * 5. True nested card/component grouping (`<p:grpSp>`)
 * 6. Native `<p:timing>` entrance animations & `<p159:morph>` object-matched transitions
 */
export async function postProcessOoxmlArchive(
  deck: DeckIR,
  baseOutput: BaseCompilationOutput,
  opts: PostProcessOptions = {}
): Promise<Buffer> {
  const zip = await JSZip.loadAsync(baseOutput.basePptxBuffer);

  const contentTypesXml = await zip.file('[Content_Types].xml')?.async('string');
  if (!contentTypesXml) {
    throw new Error('Invalid PPTX archive: missing [Content_Types].xml');
  }
  const contentTypesDoc = parseXmlDocument(contentTypesXml);
  let hasAnySvg = false;

  for (const manifest of baseOutput.slideManifests) {
    const slidePath = `ppt/slides/slide${manifest.slideNumber}.xml`;
    const relsPath = `ppt/slides/_rels/slide${manifest.slideNumber}.xml.rels`;

    const slideXmlStr = await zip.file(slidePath)?.async('string');
    const relsXmlStr = await zip.file(relsPath)?.async('string');
    if (!slideXmlStr || !relsXmlStr) continue;

    const slideDoc = parseXmlDocument(slideXmlStr);
    const relsDoc = parseXmlDocument(relsXmlStr);

    const svgUsed = upgradeSingleSlideXml(zip, slideDoc.root, relsDoc, manifest, opts);
    if (svgUsed) hasAnySvg = true;

    zip.file(slidePath, serializeXmlDocument(slideDoc));
    zip.file(relsPath, serializeXmlDocument(relsDoc));
  }

  if (hasAnySvg) {
    ensureSvgContentType(contentTypesDoc);
  }

  if (deck.embeddedFonts && deck.embeddedFonts.length > 0) {
    const presXml = await zip.file('ppt/presentation.xml')?.async('string');
    const presRelsXml = await zip.file('ppt/_rels/presentation.xml.rels')?.async('string');
    if (presXml && presRelsXml) {
      const presDoc = parseXmlDocument(presXml);
      const presRelsDoc = parseXmlDocument(presRelsXml);
      embedDeckFontsIntoPptx(
        zip,
        contentTypesDoc,
        presDoc,
        presRelsDoc,
        deck.embeddedFonts
      );
      zip.file('ppt/presentation.xml', serializeXmlDocument(presDoc));
      zip.file('ppt/_rels/presentation.xml.rels', serializeXmlDocument(presRelsDoc));
    }
  }

  zip.file('[Content_Types].xml', serializeXmlDocument(contentTypesDoc));

  // Deduplicate identical media blobs across slides (e.g. shared stage backdrops / repeated icons)
  await deduplicatePptxMedia(zip);

  return zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });
}

async function deduplicatePptxMedia(zip: JSZip): Promise<void> {
  const mediaPaths = Object.keys(zip.files)
    .filter((p) => p.startsWith('ppt/media/') && !zip.files[p].dir)
    .sort();
  if (mediaPaths.length < 2) return;

  const hashToCanonical = new Map<string, string>();
  const duplicateMap = new Map<string, string>(); // old basename -> canonical basename

  for (const mediaPath of mediaPaths) {
    const file = zip.file(mediaPath);
    if (!file) continue;
    const buf = await file.async('nodebuffer');
    const hash = crypto.createHash('sha256').update(buf).digest('hex');
    const baseName = mediaPath.slice('ppt/media/'.length);

    const existing = hashToCanonical.get(hash);
    if (existing) {
      duplicateMap.set(baseName, existing);
      zip.remove(mediaPath);
    } else {
      hashToCanonical.set(hash, baseName);
    }
  }

  if (duplicateMap.size === 0) return;

  const relsPaths = Object.keys(zip.files).filter(
    (p) => p.endsWith('.rels') && !zip.files[p].dir
  );
  for (const relsPath of relsPaths) {
    const file = zip.file(relsPath);
    if (!file) continue;
    let xml = await file.async('string');
    let changed = false;
    for (const [oldName, newName] of duplicateMap.entries()) {
      const targetOld = `../media/${oldName}`;
      const targetNew = `../media/${newName}`;
      if (xml.includes(targetOld)) {
        xml = xml.split(targetOld).join(targetNew);
        changed = true;
      }
    }
    if (changed) {
      zip.file(relsPath, xml);
    }
  }
}

function upgradeSingleSlideXml(
  zip: JSZip,
  sldRoot: XmlElementNode,
  relsDoc: ReturnType<typeof parseXmlDocument>,
  manifest: PostProcessSlideManifest,
  opts: PostProcessOptions
): boolean {
  const cSld = findFirstChild(sldRoot, 'p:cSld');
  if (!cSld) return false;

  // 1. Upgrade slide-level linear gradient background if applicable
  if (manifest.slideIR.background.mode === 'linear-gradient') {
    const bg = findFirstChild(cSld, 'p:bg');
    const bgPr = bg ? findFirstChild(bg, 'p:bgPr') : undefined;
    if (bgPr) {
      injectShapeLinearGradient(bgPr, manifest.slideIR.background.gradient);
    }
  }

  const spTree = findFirstChild(cSld, 'p:spTree');
  if (!spTree) return false;

  // 0. Strip duplicate `<a:pPr>` nodes emitted inside multi-run `<a:p>` paragraphs by PptxGenJS
  //    (OOXML CT_TextParagraph allows AT MOST ONE `<a:pPr>` as child #0; extra `<a:pPr>` nodes
  //    cause PowerPoint / WPS to discard subsequent `<a14:m>` equations in the same paragraph!)
  for (const pNode of findAllDescendants(spTree, (n) => n.tag === 'a:p')) {
    let firstPPr: XmlElementNode | null = null;
    const cleaned: XmlNode[] = [];
    for (const ch of pNode.children) {
      if (ch.type === 'element' && ch.tag === 'a:pPr') {
        if (!firstPPr) {
          firstPPr = ch;
        }
        continue;
      }
      cleaned.push(ch);
    }
    pNode.children = firstPPr ? [firstPPr, ...cleaned] : cleaned;
  }

  // Deduplicate any colliding cNvPr/@id values emitted by upstream generators (e.g., PptxGenJS addTable id="2")
  const allCNvPrs = findAllDescendants(spTree, (n) => n.tag === 'p:cNvPr');
  let maxExistingId = 1;
  for (const node of allCNvPrs) {
    const parsed = parseInt(node.attrs.id || '0', 10);
    if (!Number.isNaN(parsed)) maxExistingId = Math.max(maxExistingId, parsed);
  }
  const usedSpIds = new Set<string>();
  for (const node of allCNvPrs) {
    const idStr = node.attrs.id || '';
    if (!idStr || usedSpIds.has(idStr)) {
      const freshId = String(++maxExistingId);
      node.attrs.id = freshId;
      usedSpIds.add(freshId);
    } else {
      usedSpIds.add(idStr);
    }
  }

  let svgCounter = 0;
  const elementIdToSpId = new Map<string, string>();
  const mathRawToFallbackXml = new Map<string, string>();

  // 2. Upgrade individual shapes, text runs, math placeholders, and vector SVGs
  for (const child of spTree.children) {
    if (child.type !== 'element') continue;
    const cNvPr = getShapeCNvPr(child);
    if (!cNvPr) continue;

    const rawName = cNvPr.attrs.name || '';
    const spid = cNvPr.attrs.id || '';
    if (rawName.startsWith(H2P_OBJECT_PREFIX)) {
      const elId = rawName.slice(H2P_OBJECT_PREFIX.length);
      elementIdToSpId.set(elId, spid);
    }

    // 2a. Shape linear gradient fill
    const shapeGrad = manifest.shapeGradients.get(rawName);
    if (shapeGrad && child.tag === 'p:sp') {
      const spPr = findFirstChild(child, 'p:spPr');
      if (spPr) {
        injectShapeLinearGradient(spPr, shapeGrad);
      }
    }

    // 2b. Gradient-clipped text (`<a:gradFill>`) & glow/shadow (`<a:effectLst>`) on `<a:rPr>`
    const runEnhancements = manifest.textRunEnhancements.get(rawName);
    if (runEnhancements && child.tag === 'p:sp') {
      injectTextRunEffects(child, runEnhancements, manifest.scale);
    }

    // 2c. KaTeX / MathJax MathML -> Native editable Office MathML (`<a14:m><m:oMathPara><m:oMath>`)
    const mathIR = manifest.mathPlaceholders.get(rawName);
    if (mathIR && child.tag === 'p:sp') {
      const displayCompiled = compileMathMlToDisplayOmml(mathIR.mathml, {
        fontSizePt: Math.max(11, pxToPt(mathIR.fontSizePx, manifest.scale)),
        color: mathIR.color,
        align: mathIR.align,
      });
      if (displayCompiled) {
        const txBody = findFirstChild(child, 'p:txBody');
        if (txBody) {
          txBody.children = txBody.children.filter(
            (n) => !(n.type === 'element' && n.tag === 'a:p')
          );
          txBody.children.push({ type: 'raw', xml: displayCompiled.ommlParagraphXml });
          mathRawToFallbackXml.set(
            displayCompiled.ommlParagraphXml,
            displayCompiled.fallbackParagraphXml
          );
        }
      }
    }

    // 2d. Dual-layer Vector SVG (`<asvg:svgBlip>`)
    const svgMarkup = manifest.svgVectorBlips.get(rawName);
    if (svgMarkup && child.tag === 'p:pic') {
      svgCounter++;
      const mediaName = `svg_s${manifest.slideNumber}_${svgCounter}.svg`;
      attachDualLayerSvgBlip(zip, child, relsDoc, svgMarkup, mediaName);
    }
  }

  // 2e. Inject INLINE native OMML equations (`<a14:m><m:oMathPara><m:oMath>` directly inside `<a:p>`,
  //     per [MS-ODRAWXML] §2.2.4.1 CT_TextMath!) across ALL `<a:p>` paragraphs in both `<p:sp>` and `<a:tbl>`!
  if (manifest.inlineMathTokens.size > 0) {
    const allParagraphs = findAllDescendants(spTree, (n) => n.tag === 'a:p');
    for (const pNode of allParagraphs) {
      for (let idx = 0; idx < pNode.children.length; idx++) {
        const ch = pNode.children[idx];
        if (ch.type !== 'element' || ch.tag !== 'a:r') continue;
        const tNode = findFirstChild(ch, 'a:t');
        if (!tNode) continue;
        const runText = tNode.children
          .map((c) => (c.type === 'text' ? c.text : ''))
          .join('')
          .trim();
        const spec = manifest.inlineMathTokens.get(runText);
        if (!spec) continue;
        const inlineCompiled = compileMathMlToInlineOmml(spec.mathml, {
          fontSizePt: Math.max(9, spec.fontSizePt),
          color: spec.color,
          align: 'left',
        });
        if (inlineCompiled) {
          pNode.children[idx] = { type: 'raw', xml: inlineCompiled.ommlXml };
          mathRawToFallbackXml.set(inlineCompiled.ommlXml, inlineCompiled.fallbackRunXml);
        }
      }
    }
  }

  // 3. Reconstruct native `<p:grpSp>` composite card/badge/code-window groups BEFORE renaming `__h2p__`
  let groupIdToSpId = new Map<string, string>();
  if (opts.enableGroups !== false && manifest.slideIR.groups.length > 0) {
    groupIdToSpId = injectNativeShapeGroups(
      spTree,
      manifest.slideIR.groups,
      manifest.scale
    );
  }

  // 4. Finalize clean object names & `!!morphId` conventions across top-level and grouped shapes
  function finalizeNamesRecursive(container: XmlElementNode) {
    for (const ch of container.children) {
      if (ch.type !== 'element') continue;
      const cNvPr = getShapeCNvPr(ch);
      if (cNvPr && cNvPr.attrs.name && manifest.finalObjectNames.has(cNvPr.attrs.name)) {
        cNvPr.attrs.name = manifest.finalObjectNames.get(cNvPr.attrs.name)!;
      }
      if (ch.tag === 'p:grpSp') {
        finalizeNamesRecursive(ch);
      }
    }
  }
  finalizeNamesRecursive(spTree);

  // 4b. Declare MCE / DrawingML 2010 / OMML namespaces on `<p:sld>` root and wrap math-bearing
  //     top-level `<p:spTree>` items (`<p:sp>`, `<p:graphicFrame>`, `<p:grpSp>`) in official
  //     [MS-ODRAWXML] shape-level `<mc:AlternateContent><mc:Choice Requires="a14">...<mc:Fallback>...</mc:AlternateContent>`.
  //     - PowerPoint / WPS / LibreOffice select `<mc:Choice Requires="a14">` -> native editable OMML!
  //     - Apple Keynote / legacy Office select `<mc:Fallback>` -> clean Cambria Math Unicode fallback!
  if (mathRawToFallbackXml.size > 0) {
    sldRoot.attrs['xmlns:mc'] = 'http://schemas.openxmlformats.org/markup-compatibility/2006';
    sldRoot.attrs['xmlns:a14'] = 'http://schemas.microsoft.com/office/drawing/2010/main';
    sldRoot.attrs['xmlns:m'] = 'http://schemas.openxmlformats.org/officeDocument/2006/math';

    // Recompute max cNvPr ID across BOTH AST elements AND raw group headers (`<p:nvGrpSpPr>`)
    // so fallback clones NEVER collide with group or shape IDs!
    let nextFallbackId = maxExistingId;
    const scanMaxId = (node: XmlNode) => {
      if (node.type === 'raw') {
        const re = /<p:cNvPr\b[^>]*\bid="(\d+)"/g;
        let m: RegExpExecArray | null;
        while ((m = re.exec(node.xml)) !== null) {
          const parsed = parseInt(m[1], 10);
          if (!Number.isNaN(parsed)) nextFallbackId = Math.max(nextFallbackId, parsed);
        }
      } else if (node.type === 'element') {
        if (node.tag === 'p:cNvPr' && node.attrs.id) {
          const parsed = parseInt(node.attrs.id, 10);
          if (!Number.isNaN(parsed)) nextFallbackId = Math.max(nextFallbackId, parsed);
        }
        for (const ch of node.children) scanMaxId(ch);
      }
    };
    scanMaxId(spTree);

    const containsMathRaw = (node: XmlNode): boolean => {
      if (node.type === 'raw') return mathRawToFallbackXml.has(node.xml);
      if (node.type === 'element') return node.children.some(containsMathRaw);
      return false;
    };

    const convertTreeToFallback = (node: XmlNode): XmlNode => {
      if (node.type === 'raw') {
        const fb = mathRawToFallbackXml.get(node.xml);
        if (fb) return { type: 'raw', xml: fb };
        if (node.xml.includes('<p:cNvPr')) {
          return {
            type: 'raw',
            xml: node.xml.replace(
              /(<p:cNvPr\b[^>]*\bid=")\d+(")/g,
              (_, pre, post) => `${pre}${++nextFallbackId}${post}`
            ),
          };
        }
        return node;
      }
      if (node.type === 'element') {
        if (node.tag === 'p:cNvPr' && node.attrs.id) {
          node.attrs.id = String(++nextFallbackId);
        }
        node.children = node.children.map(convertTreeToFallback);
      }
      return node;
    };

    spTree.children = spTree.children.map((topChild) => {
      if (
        topChild.type !== 'element' ||
        topChild.tag === 'p:nvGrpSpPr' ||
        topChild.tag === 'p:grpSpPr' ||
        !containsMathRaw(topChild)
      ) {
        return topChild;
      }

      const fallbackClone = convertTreeToFallback(cloneXmlNode(topChild)) as XmlElementNode;
      return {
        type: 'element',
        tag: 'mc:AlternateContent',
        attrs: {
          'xmlns:mc': 'http://schemas.openxmlformats.org/markup-compatibility/2006',
        },
        children: [
          {
            type: 'element',
            tag: 'mc:Choice',
            attrs: {
              'xmlns:a14': 'http://schemas.microsoft.com/office/drawing/2010/main',
              Requires: 'a14',
            },
            children: [topChild],
          },
          {
            type: 'element',
            tag: 'mc:Fallback',
            attrs: {},
            children: [fallbackClone],
          },
        ],
      };
    });
  }

  // 5. Inject Slide Transition (`<p159:morph>` / `<p:fade>`) & `<p:timing>` Entrance Animations
  const transitionXml =
    opts.enableMorph !== false
      ? buildSlideTransitionXml(manifest.slideIR.transition)
      : null;

  let timingXml: string | null = null;
  if (opts.enableAnimations !== false && manifest.slideIR.animations.length > 0) {
    const resolvedTargets: ResolvedAnimationTarget[] = [];
    for (const step of manifest.slideIR.animations) {
      const spid =
        groupIdToSpId.get(step.targetElementId) ||
        elementIdToSpId.get(step.targetElementId);
      if (spid) {
        resolvedTargets.push({ spid, step });
      }
    }
    timingXml = buildSlideTimingXml(resolvedTargets);
  }

  attachTransitionAndTimingToSlide(sldRoot, transitionXml, timingXml);

  return svgCounter > 0;
}
