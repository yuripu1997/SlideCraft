import { XMLParser } from 'fast-xml-parser';
import { parseCssColor } from '../ir/classifier.js';
import { RgbaColor, TextAlign } from '../ir/types.js';

interface MmlNode {
  tag: string;
  attrs: Record<string, string>;
  children: MmlNode[];
  text?: string;
}

const NARY_OPERATORS = new Set([
  '∑',
  '∏',
  '∐',
  '∫',
  '∬',
  '∭',
  '∮',
  '⋃',
  '⋂',
  '⨁',
  '⨂',
]);

const ACCENT_CHARS: Record<string, string> = {
  '^': '\u0302',
  'ˆ': '\u0302',
  '\u0302': '\u0302',
  '~': '\u0303',
  '˜': '\u0303',
  '\u0303': '\u0303',
  '¯': '\u0304',
  'ˉ': '\u0304',
  '\u0304': '\u0304',
  '→': '\u20D7',
  '⃗': '\u20D7',
  '˙': '\u0307',
  '¨': '\u0308',
  'ˇ': '\u030C',
};

const OPEN_TO_CLOSE_DELIM: Record<string, string> = {
  '(': ')',
  '[': ']',
  '{': '}',
  '|': '|',
  '‖': '‖',
  '⟨': '⟩',
  '⌊': '⌋',
  '⌈': '⌉',
};

const SUP_CHAR_MAP: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
  '−': '⁻',
  '=': '⁼',
  '(': '⁽',
  ')': '⁾',
  n: 'ⁿ',
  i: 'ⁱ',
  T: 'ᵀ',
  '*': '∗',
};

const SUB_CHAR_MAP: Record<string, string> = {
  '0': '₀',
  '1': '₁',
  '2': '₂',
  '3': '₃',
  '4': '₄',
  '5': '₅',
  '6': '₆',
  '7': '₇',
  '8': '₈',
  '9': '₉',
  '+': '₊',
  '-': '₋',
  '−': '₋',
  '=': '₌',
  '(': '₍',
  ')': '₎',
  a: 'ₐ',
  e: 'ₑ',
  i: 'ᵢ',
  j: 'ⱼ',
  k: 'ₖ',
  n: 'ₙ',
  o: 'ₒ',
  p: 'ₚ',
  r: 'ᵣ',
  s: 'ₛ',
  t: 'ₜ',
  x: 'ₓ',
};

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function toScriptUnicode(str: string, map: Record<string, string>, fallbackPrefix: string): string {
  const chars = Array.from(str.trim());
  if (chars.length > 0 && chars.length <= 4 && chars.every((c) => c in map)) {
    return chars.map((c) => map[c]).join('');
  }
  return `${fallbackPrefix}${str.trim()}`;
}

/**
 * Parses clean presentation MathML (from KaTeX `.katex-mathml math` or MathJax)
 * into a lightweight AST while preserving exact child element ordering.
 */
function parseMathMlToAst(mathmlStr: string): MmlNode | null {
  const parser = new XMLParser({
    preserveOrder: true,
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    trimValues: false,
    parseTagValue: false,
  });

  let rawTree: any[];
  try {
    rawTree = parser.parse(mathmlStr);
  } catch {
    return null;
  }

  function convertItem(item: any): MmlNode | null {
    if (!item || typeof item !== 'object') return null;
    if ('#text' in item) {
      const txt = String(item['#text']);
      if (!txt.trim()) return null;
      return { tag: '#text', attrs: {}, children: [], text: txt };
    }

    const keys = Object.keys(item).filter((k) => k !== ':@');
    if (keys.length === 0) return null;
    const rawTag = keys[0];
    const localTag = rawTag.includes(':')
      ? rawTag.split(':').pop()!.toLowerCase()
      : rawTag.toLowerCase();

    const rawAttrs = item[':@'] || {};
    const attrs: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawAttrs)) {
      if (k.startsWith('@_')) {
        attrs[k.slice(2).toLowerCase()] = String(v);
      }
    }

    const rawChildren = Array.isArray(item[rawTag]) ? item[rawTag] : [];
    const children: MmlNode[] = [];
    let combinedText = '';

    for (const ch of rawChildren) {
      if (ch && typeof ch === 'object' && '#text' in ch) {
        combinedText += String(ch['#text']);
      } else {
        const childNode = convertItem(ch);
        if (childNode) children.push(childNode);
      }
    }

    return {
      tag: localTag,
      attrs,
      children,
      text: combinedText.length > 0 ? combinedText : undefined,
    };
  }

  for (const rootCandidate of rawTree) {
    const node = convertItem(rootCandidate);
    if (node) return node;
  }
  return null;
}

/**
 * Converts Presentation MathML into a clean, readable Unicode fallback string
 * (stripping `<annotation>` LaTeX duplicates and invisible MathML operators).
 * Used for `<mc:Fallback>` inside `<mc:AlternateContent>` so legacy viewers never show broken math.
 */
export function mathMlToReadableUnicode(mathml: string): string {
  const ast = parseMathMlToAst(mathml);
  if (!ast) return '';

  function walk(node: MmlNode): string {
    switch (node.tag) {
      case '#text':
        return (node.text || '').replace(/[\u2061\u2062\u2063\u2064]/g, '');
      case 'annotation':
      case 'annotation-xml':
      case 'mphantom':
        return '';
      case 'mspace':
        return ' ';
      case 'semantics':
        return node.children
          .filter((c) => c.tag !== 'annotation' && c.tag !== 'annotation-xml')
          .map(walk)
          .join('');
      case 'mi':
      case 'mn':
      case 'mo':
      case 'mtext': {
        const txt = (node.text || node.children.map(walk).join('')).replace(
          /[\u2061\u2062\u2063\u2064]/g,
          ''
        );
        return txt;
      }
      case 'mfrac': {
        const num = node.children[0] ? walk(node.children[0]).trim() : '';
        const den = node.children[1] ? walk(node.children[1]).trim() : '';
        const nStr = num.length > 2 ? `(${num})` : num;
        const dStr = den.length > 2 ? `(${den})` : den;
        return `${nStr}/${dStr}`;
      }
      case 'msqrt':
        return `√(${node.children.map(walk).join('').trim()})`;
      case 'mroot': {
        const base = node.children[0] ? walk(node.children[0]).trim() : '';
        const deg = node.children[1] ? walk(node.children[1]).trim() : '';
        return `${toScriptUnicode(deg, SUP_CHAR_MAP, '')}√(${base})`;
      }
      case 'msup': {
        const base = node.children[0] ? walk(node.children[0]) : '';
        const sup = node.children[1] ? walk(node.children[1]) : '';
        return `${base}${toScriptUnicode(sup, SUP_CHAR_MAP, '^')}`;
      }
      case 'msub': {
        const base = node.children[0] ? walk(node.children[0]) : '';
        const sub = node.children[1] ? walk(node.children[1]) : '';
        return `${base}${toScriptUnicode(sub, SUB_CHAR_MAP, '_')}`;
      }
      case 'msubsup': {
        const base = node.children[0] ? walk(node.children[0]) : '';
        const sub = node.children[1] ? walk(node.children[1]) : '';
        const sup = node.children[2] ? walk(node.children[2]) : '';
        return `${base}${toScriptUnicode(sub, SUB_CHAR_MAP, '_')}${toScriptUnicode(sup, SUP_CHAR_MAP, '^')}`;
      }
      case 'munder': {
        const base = node.children[0] ? walk(node.children[0]).trim() : '';
        const sub = node.children[1] ? walk(node.children[1]).trim() : '';
        return `${base}${toScriptUnicode(sub, SUB_CHAR_MAP, '_')}`;
      }
      case 'mover': {
        const base = node.children[0] ? walk(node.children[0]).trim() : '';
        const over = node.children[1] ? walk(node.children[1]).trim() : '';
        if (over in ACCENT_CHARS) return `${base}${ACCENT_CHARS[over]}`;
        return `${base}^(${over})`;
      }
      case 'munderover': {
        const base = node.children[0] ? walk(node.children[0]).trim() : '';
        const sub = node.children[1] ? walk(node.children[1]).trim() : '';
        const sup = node.children[2] ? walk(node.children[2]).trim() : '';
        return `${base}_${sub}^${sup}`;
      }
      case 'mtable':
        return node.children
          .filter((r) => r.tag === 'mtr' || r.tag === 'mlabeledtr')
          .map((row) =>
            row.children
              .filter((c) => c.tag === 'mtd')
              .map((c) => walk(c).trim())
              .join(', ')
          )
          .join('; ');
      default:
        return node.children.map(walk).join('');
    }
  }

  return walk(ast).replace(/\s+/g, ' ').trim();
}

export interface MathOmmlOptions {
  fontSizePt: number;
  color: RgbaColor;
  align: TextAlign;
}

function compileInnerOmml(
  mathml: string,
  opts: MathOmmlOptions
): { innerMathXml: string; fallbackText: string; szHundredths: number; colorHex: string } | null {
  const ast = parseMathMlToAst(mathml);
  if (!ast) return null;

  const szHundredths = Math.max(800, Math.round(opts.fontSizePt * 100));
  const rootColorHex = opts.color.hex || '0F172A';

  function buildDrawingRPr(colorHex: string, extraAttrs = ''): string {
    return (
      `<a:rPr lang="en-US" sz="${szHundredths}"${extraAttrs} dirty="0">` +
      `<a:solidFill><a:srgbClr val="${colorHex}"/></a:solidFill>` +
      `<a:latin typeface="Cambria Math" panose="02040503050406030204" pitchFamily="18" charset="0"/>` +
      `<a:ea typeface="Cambria Math"/>` +
      `<a:cs typeface="Cambria Math"/>` +
      `</a:rPr>`
    );
  }

  function buildCtrlPr(colorHex: string): string {
    return `<m:ctrlPr>${buildDrawingRPr(colorHex)}</m:ctrlPr>`;
  }

  function buildMathRun(
    text: string,
    colorHex: string,
    variant: string | undefined,
    defaultUpright: boolean
  ): string {
    if (!text) return '';
    const v = (variant || '').toLowerCase();
    let scrXml = '';
    let styXml = '';
    let rPrAttrs = '';

    if (v === 'bold') {
      styXml = '<m:sty m:val="b"/>';
      rPrAttrs = ' b="1" i="0"';
    } else if (v === 'bold-italic') {
      styXml = '<m:sty m:val="bi"/>';
      rPrAttrs = ' b="1" i="1"';
    } else if (v === 'script' || v === 'bold-script') {
      scrXml = '<m:scr m:val="script"/>';
      styXml = v === 'bold-script' ? '<m:sty m:val="b"/>' : '<m:sty m:val="p"/>';
      if (v === 'bold-script') rPrAttrs = ' b="1"';
    } else if (v === 'double-struck') {
      scrXml = '<m:scr m:val="double-struck"/>';
      styXml = '<m:sty m:val="p"/>';
    } else if (v === 'fraktur' || v === 'bold-fraktur') {
      scrXml = '<m:scr m:val="fraktur"/>';
      styXml = v === 'bold-fraktur' ? '<m:sty m:val="b"/>' : '<m:sty m:val="p"/>';
    } else if (v === 'monospace') {
      scrXml = '<m:scr m:val="monospace"/>';
      styXml = '<m:sty m:val="p"/>';
    } else if (v === 'sans-serif' || v === 'bold-sans-serif') {
      scrXml = '<m:scr m:val="sans-serif"/>';
      styXml = v === 'bold-sans-serif' ? '<m:sty m:val="b"/>' : '<m:sty m:val="p"/>';
      if (v === 'bold-sans-serif') rPrAttrs = ' b="1"';
    } else if (v === 'normal' || defaultUpright) {
      styXml = '<m:sty m:val="p"/>';
      rPrAttrs = ' i="0"';
    }

    const mRPr = scrXml || styXml ? `<m:rPr>${scrXml}${styXml}</m:rPr>` : '';
    const preserveSpace = /^\s|\s$/.test(text) ? ' xml:space="preserve"' : '';
    return `<m:r>${mRPr}${buildDrawingRPr(colorHex, rPrAttrs)}<m:t${preserveSpace}>${escapeXml(text)}</m:t></m:r>`;
  }

  function resolveNodeColor(node: MmlNode, inheritedHex: string): string {
    const raw = node.attrs.mathcolor || node.attrs.color;
    if (raw) {
      const parsed = parseCssColor(raw);
      if (parsed && parsed.alpha > 0.05) return parsed.hex;
    }
    return inheritedHex;
  }

  function ensureNonEmptyElem(xml: string, colorHex: string): string {
    return xml && xml.trim().length > 0 ? xml : buildMathRun('\u200B', colorHex, 'normal', true);
  }

  function getFlatText(n: MmlNode): string {
    return `${n.text || ''}${n.children.map(getFlatText).join('')}`.trim();
  }

  function compileSequence(nodes: MmlNode[], colorHex: string): string {
    let out = '';
    let i = 0;
    while (i < nodes.length) {
      const curr = nodes[i];
      const openTxt = curr.tag === 'mo' ? (curr.text || '').trim() : '';

      // Detect stretchy delimiter pairs `(` ... `)` / `[` ... `]` / `{` ... `}` / `⟨` ... `⟩`
      if (openTxt in OPEN_TO_CLOSE_DELIM && curr.attrs.stretchy !== 'false') {
        const expectedClose = OPEN_TO_CLOSE_DELIM[openTxt];
        let depth = 1;
        let matchIdx = -1;
        for (let j = i + 1; j < nodes.length; j++) {
          const t = nodes[j].tag === 'mo' ? (nodes[j].text || '').trim() : '';
          if (t === openTxt && openTxt !== expectedClose) depth++;
          else if (t === expectedClose) {
            depth--;
            if (depth === 0) {
              matchIdx = j;
              break;
            }
          }
        }
        if (matchIdx > i + 1 || (matchIdx === i + 2 && nodes[i + 1].tag === 'mtable')) {
          const innerNodes = nodes.slice(i + 1, matchIdx);
          const innerXml = compileSequence(innerNodes, colorHex);
          out +=
            `<m:d>` +
            `<m:dPr><m:begChr m:val="${escapeXml(openTxt)}"/><m:endChr m:val="${escapeXml(expectedClose)}"/>${buildCtrlPr(colorHex)}</m:dPr>` +
            `<m:e>${ensureNonEmptyElem(innerXml, colorHex)}</m:e>` +
            `</m:d>`;
          i = matchIdx + 1;
          continue;
        }
      }

      // Detect N-ary operator (`∑`, `∏`, `∫`, etc.) followed by operand in the same `<mrow>`
      if (
        (curr.tag === 'munderover' || curr.tag === 'msubsup' || curr.tag === 'munder') &&
        curr.children.length >= 2 &&
        curr.children[0].tag === 'mo' &&
        NARY_OPERATORS.has((curr.children[0].text || '').trim())
      ) {
        const chr = (curr.children[0].text || '∑').trim();
        const subXml = compileNode(curr.children[1], colorHex);
        const supXml = curr.children[2] ? compileNode(curr.children[2], colorHex) : '';
        const limLoc = curr.tag === 'msubsup' ? 'subSup' : 'undOvr';
        const supHide = curr.children[2] ? '' : '<m:supHide m:val="1"/>';
        const operandNode = nodes[i + 1];
        const eXml = operandNode
          ? compileNode(operandNode, colorHex)
          : buildMathRun('\u200B', colorHex, 'normal', true);
        out +=
          `<m:nary>` +
          `<m:naryPr><m:chr m:val="${escapeXml(chr)}"/><m:limLoc m:val="${limLoc}"/>${supHide}${buildCtrlPr(colorHex)}</m:naryPr>` +
          `<m:sub>${subXml}</m:sub>` +
          `<m:sup>${supXml}</m:sup>` +
          `<m:e>${ensureNonEmptyElem(eXml, colorHex)}</m:e>` +
          `</m:nary>`;
        i += operandNode ? 2 : 1;
        continue;
      }

      out += compileNode(curr, colorHex);
      // Insert thin math space between consecutive named operator words (e.g. `<mo>arg</mo><munder><mo>min</mo>...`)
      if (
        curr.tag === 'mo' &&
        /^[A-Za-z]{2,}$/.test(getFlatText(curr)) &&
        nodes[i + 1] &&
        nodes[i + 1].tag !== 'mspace' &&
        /^[A-Za-z]/.test(getFlatText(nodes[i + 1]))
      ) {
        out += buildMathRun('\u2009', colorHex, 'normal', true);
      }
      i++;
    }
    return out;
  }

  function compileNode(node: MmlNode, inheritedColor: string): string {
    const colorHex = resolveNodeColor(node, inheritedColor);

    switch (node.tag) {
      case '#text': {
        const cleaned = (node.text || '').replace(/[\u2061\u2062\u2063\u2064]/g, '').trim();
        return buildMathRun(cleaned, colorHex, undefined, false);
      }

      case 'math':
      case 'mrow':
      case 'mstyle':
      case 'mpadded':
        return compileSequence(node.children, colorHex);

      case 'semantics': {
        const presentationChildren = node.children.filter(
          (c) => c.tag !== 'annotation' && c.tag !== 'annotation-xml'
        );
        return compileSequence(presentationChildren, colorHex);
      }

      case 'annotation':
      case 'annotation-xml':
      case 'mphantom':
        return '';

      case 'mspace': {
        const w = parseFloat(node.attrs.width || '0');
        if (!Number.isNaN(w) && w >= 0.15) {
          return buildMathRun(w >= 0.8 ? '  ' : ' ', colorHex, 'normal', true);
        }
        return '';
      }

      case 'mi': {
        const txt = (node.text || node.children.map((c) => c.text || '').join('')).trim();
        const defaultUpright = txt.length > 1 && !node.attrs.mathvariant;
        return buildMathRun(txt, colorHex, node.attrs.mathvariant, defaultUpright);
      }

      case 'mn': {
        const txt = (node.text || node.children.map((c) => c.text || '').join('')).trim();
        return buildMathRun(txt, colorHex, node.attrs.mathvariant, true);
      }

      case 'mo': {
        const txt = (node.text || node.children.map((c) => c.text || '').join('')).trim();
        if (!txt || txt === '\u2061' || txt === '\u2062' || txt === '\u2063' || txt === '\u2064') {
          return '';
        }
        return buildMathRun(txt, colorHex, node.attrs.mathvariant, true);
      }

      case 'mtext': {
        const txt = node.text || node.children.map((c) => c.text || '').join('');
        return buildMathRun(txt, colorHex, node.attrs.mathvariant || 'normal', true);
      }

      case 'mfrac': {
        const num = ensureNonEmptyElem(
          node.children[0] ? compileNode(node.children[0], colorHex) : '',
          colorHex
        );
        const den = ensureNonEmptyElem(
          node.children[1] ? compileNode(node.children[1], colorHex) : '',
          colorHex
        );
        const linethickness = node.attrs.linethickness;
        const typeXml = linethickness === '0' || linethickness === '0px' ? '<m:type m:val="noBar"/>' : '';
        return `<m:f><m:fPr>${typeXml}${buildCtrlPr(colorHex)}</m:fPr><m:num>${num}</m:num><m:den>${den}</m:den></m:f>`;
      }

      case 'msqrt': {
        const inner = ensureNonEmptyElem(compileSequence(node.children, colorHex), colorHex);
        return `<m:rad><m:radPr><m:degHide m:val="1"/>${buildCtrlPr(colorHex)}</m:radPr><m:deg/><m:e>${inner}</m:e></m:rad>`;
      }

      case 'mroot': {
        const base = ensureNonEmptyElem(
          node.children[0] ? compileNode(node.children[0], colorHex) : '',
          colorHex
        );
        const deg = ensureNonEmptyElem(
          node.children[1] ? compileNode(node.children[1], colorHex) : '',
          colorHex
        );
        return `<m:rad><m:radPr>${buildCtrlPr(colorHex)}</m:radPr><m:deg>${deg}</m:deg><m:e>${base}</m:e></m:rad>`;
      }

      case 'msup': {
        const base = ensureNonEmptyElem(
          node.children[0] ? compileNode(node.children[0], colorHex) : '',
          colorHex
        );
        const sup = ensureNonEmptyElem(
          node.children[1] ? compileNode(node.children[1], colorHex) : '',
          colorHex
        );
        return `<m:sSup><m:sSupPr>${buildCtrlPr(colorHex)}</m:sSupPr><m:e>${base}</m:e><m:sup>${sup}</m:sup></m:sSup>`;
      }

      case 'msub': {
        const base = ensureNonEmptyElem(
          node.children[0] ? compileNode(node.children[0], colorHex) : '',
          colorHex
        );
        const sub = ensureNonEmptyElem(
          node.children[1] ? compileNode(node.children[1], colorHex) : '',
          colorHex
        );
        return `<m:sSub><m:sSubPr>${buildCtrlPr(colorHex)}</m:sSubPr><m:e>${base}</m:e><m:sub>${sub}</m:sub></m:sSub>`;
      }

      case 'msubsup': {
        const base = ensureNonEmptyElem(
          node.children[0] ? compileNode(node.children[0], colorHex) : '',
          colorHex
        );
        const sub = ensureNonEmptyElem(
          node.children[1] ? compileNode(node.children[1], colorHex) : '',
          colorHex
        );
        const sup = ensureNonEmptyElem(
          node.children[2] ? compileNode(node.children[2], colorHex) : '',
          colorHex
        );
        return `<m:sSubSup><m:sSubSupPr>${buildCtrlPr(colorHex)}</m:sSubSupPr><m:e>${base}</m:e><m:sub>${sub}</m:sub><m:sup>${sup}</m:sup></m:sSubSup>`;
      }

      case 'mover': {
        const base = ensureNonEmptyElem(
          node.children[0] ? compileNode(node.children[0], colorHex) : '',
          colorHex
        );
        const overNode = node.children[1];
        const overTxt = (overNode?.text || '').trim();
        if (overTxt && overTxt in ACCENT_CHARS) {
          const accChr = ACCENT_CHARS[overTxt];
          return `<m:acc><m:accPr><m:chr m:val="${escapeXml(accChr)}"/>${buildCtrlPr(colorHex)}</m:accPr><m:e>${base}</m:e></m:acc>`;
        }
        const lim = ensureNonEmptyElem(overNode ? compileNode(overNode, colorHex) : '', colorHex);
        return `<m:limUpp><m:limUppPr>${buildCtrlPr(colorHex)}</m:limUppPr><m:e>${base}</m:e><m:lim>${lim}</m:lim></m:limUpp>`;
      }

      case 'munder': {
        const base = ensureNonEmptyElem(
          node.children[0] ? compileNode(node.children[0], colorHex) : '',
          colorHex
        );
        const lim = ensureNonEmptyElem(
          node.children[1] ? compileNode(node.children[1], colorHex) : '',
          colorHex
        );
        return `<m:limLow><m:limLowPr>${buildCtrlPr(colorHex)}</m:limLowPr><m:e>${base}</m:e><m:lim>${lim}</m:lim></m:limLow>`;
      }

      case 'munderover': {
        const base = ensureNonEmptyElem(
          node.children[0] ? compileNode(node.children[0], colorHex) : '',
          colorHex
        );
        const sub = ensureNonEmptyElem(
          node.children[1] ? compileNode(node.children[1], colorHex) : '',
          colorHex
        );
        const sup = ensureNonEmptyElem(
          node.children[2] ? compileNode(node.children[2], colorHex) : '',
          colorHex
        );
        return (
          `<m:limUpp><m:limUppPr>${buildCtrlPr(colorHex)}</m:limUppPr>` +
          `<m:e><m:limLow><m:limLowPr>${buildCtrlPr(colorHex)}</m:limLowPr><m:e>${base}</m:e><m:lim>${sub}</m:lim></m:limLow></m:e>` +
          `<m:lim>${sup}</m:lim></m:limUpp>`
        );
      }

      case 'mtable': {
        const rowsXml = node.children
          .filter((r) => r.tag === 'mtr' || r.tag === 'mlabeledtr')
          .map((row) => {
            const cellsXml = row.children
              .filter((c) => c.tag === 'mtd')
              .map((cell) => `<m:e>${ensureNonEmptyElem(compileSequence(cell.children, colorHex), colorHex)}</m:e>`)
              .join('');
            return `<m:mr>${cellsXml}</m:mr>`;
          })
          .join('');
        return rowsXml ? `<m:m><m:mPr>${buildCtrlPr(colorHex)}</m:mPr>${rowsXml}</m:m>` : '';
      }

      case 'menclose': {
        const inner = ensureNonEmptyElem(compileSequence(node.children, colorHex), colorHex);
        return `<m:borderBox><m:borderBoxPr>${buildCtrlPr(colorHex)}</m:borderBoxPr><m:e>${inner}</m:e></m:borderBox>`;
      }

      case 'mfenced': {
        const open = node.attrs.open ?? '(';
        const close = node.attrs.close ?? ')';
        const inner = ensureNonEmptyElem(compileSequence(node.children, colorHex), colorHex);
        return `<m:d><m:dPr><m:begChr m:val="${escapeXml(open)}"/><m:endChr m:val="${escapeXml(close)}"/>${buildCtrlPr(colorHex)}</m:dPr><m:e>${inner}</m:e></m:d>`;
      }

      default:
        if (node.children.length > 0) {
          return compileSequence(node.children, colorHex);
        }
        return node.text ? buildMathRun(node.text.trim(), colorHex, undefined, false) : '';
    }
  }

  const innerMathXml = compileNode(ast, rootColorHex);
  if (!innerMathXml.trim()) return null;

  const fallbackText = mathMlToReadableUnicode(mathml) || 'Formula';
  return { innerMathXml, fallbackText, szHundredths, colorHex: rootColorHex };
}

export interface CompiledInlineOmmlResult {
  /** Direct `<a14:m><m:oMathPara><m:oMath>...</m:oMath></m:oMathPara></a14:m>` for `<a:p>` inside `<mc:Choice Requires="a14">` */
  ommlXml: string;
  /** Clean Cambria Math Unicode `<a:r>` for the shape-level `<mc:Fallback>` branch (Keynote / legacy Office) */
  fallbackRunXml: string;
  fallbackText: string;
}

export interface CompiledDisplayOmmlResult {
  /** Direct `<a:p>...<a14:m><m:oMathPara>...</m:oMathPara></a14:m><a:endParaRPr .../></a:p>` for `<mc:Choice Requires="a14">` */
  ommlParagraphXml: string;
  /** Clean Cambria Math Unicode `<a:p>` for the shape-level `<mc:Fallback>` branch */
  fallbackParagraphXml: string;
  fallbackText: string;
}

function buildFallbackRunXml(text: string, szHundredths: number, colorHex: string): string {
  const preserveSpace = /^\s|\s$/.test(text) ? ' xml:space="preserve"' : '';
  return (
    `<a:r>` +
    `<a:rPr lang="en-US" sz="${szHundredths}" i="1" dirty="0">` +
    `<a:solidFill><a:srgbClr val="${colorHex}"/></a:solidFill>` +
    `<a:latin typeface="Cambria Math" panose="02040503050406030204" pitchFamily="18" charset="0"/>` +
    `<a:ea typeface="Cambria Math"/><a:cs typeface="Cambria Math"/>` +
    `</a:rPr>` +
    `<a:t${preserveSpace}>${escapeXml(text)}</a:t>` +
    `</a:r>`
  );
}

function buildEndParaRPrXml(szHundredths: number, colorHex: string): string {
  return (
    `<a:endParaRPr lang="en-US" sz="${szHundredths}" dirty="0">` +
    `<a:solidFill><a:srgbClr val="${colorHex}"/></a:solidFill>` +
    `<a:latin typeface="Cambria Math" panose="02040503050406030204" pitchFamily="18" charset="0"/>` +
    `</a:endParaRPr>`
  );
}

/**
 * Compiles Presentation MathML into a schema-valid INLINE PowerPoint `<a14:m>` equation
 * strictly conforming to `[MS-ODRAWXML]` §2.2.4.1 (`CT_TextMath` REQUIRES `<m:oMathPara>`
 * inside `<a14:m>` even for inline equations, and `<a14:m>` sits directly inside `<a:p>`
 * while `<mc:AlternateContent>` wraps the enclosing shape/table at `<p:spTree>` level!).
 */
export function compileMathMlToInlineOmml(
  mathml: string,
  opts: MathOmmlOptions
): CompiledInlineOmmlResult | null {
  const compiled = compileInnerOmml(mathml, opts);
  if (!compiled) return null;

  const ommlXml =
    `<a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main">` +
    `<m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">` +
    `<m:oMath>${compiled.innerMathXml}</m:oMath>` +
    `</m:oMathPara>` +
    `</a14:m>`;

  return {
    ommlXml,
    fallbackRunXml: buildFallbackRunXml(
      compiled.fallbackText,
      compiled.szHundredths,
      compiled.colorHex
    ),
    fallbackText: compiled.fallbackText,
  };
}

/**
 * Compiles Presentation MathML into a schema-valid DISPLAY PowerPoint equation paragraph
 * (`<a:p><a:pPr .../><a14:m><m:oMathPara>...</m:oMathPara></a14:m><a:endParaRPr .../></a:p>`)
 * plus its clean Unicode `<mc:Fallback>` paragraph for shape-level `<mc:AlternateContent>`.
 */
export function compileMathMlToDisplayOmml(
  mathml: string,
  opts: MathOmmlOptions
): CompiledDisplayOmmlResult | null {
  const compiled = compileInnerOmml(mathml, opts);
  if (!compiled) return null;

  const algnMap: Record<TextAlign, string> = {
    left: 'l',
    center: 'ctr',
    right: 'r',
    justify: 'l',
  };
  const ommlJcMap: Record<TextAlign, string> = {
    left: 'left',
    center: 'centerGroup',
    right: 'right',
    justify: 'left',
  };

  const endPara = buildEndParaRPrXml(compiled.szHundredths, compiled.colorHex);
  const ommlParagraphXml =
    `<a:p>` +
    `<a:pPr algn="${algnMap[opts.align]}"/>` +
    `<a14:m xmlns:a14="http://schemas.microsoft.com/office/drawing/2010/main">` +
    `<m:oMathPara xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math">` +
    `<m:oMathParaPr><m:jc m:val="${ommlJcMap[opts.align]}"/></m:oMathParaPr>` +
    `<m:oMath>${compiled.innerMathXml}</m:oMath>` +
    `</m:oMathPara>` +
    `</a14:m>` +
    endPara +
    `</a:p>`;

  const fallbackParagraphXml =
    `<a:p>` +
    `<a:pPr algn="${algnMap[opts.align]}"/>` +
    buildFallbackRunXml(compiled.fallbackText, compiled.szHundredths, compiled.colorHex) +
    endPara +
    `</a:p>`;

  return {
    ommlParagraphXml,
    fallbackParagraphXml,
    fallbackText: compiled.fallbackText,
  };
}

/**
 * Convenience wrapper returning the display OMML `<a:p>` XML string directly.
 */
export function compileMathMlToDrawingOmmlParagraph(
  mathml: string,
  opts: MathOmmlOptions
): string | null {
  return compileMathMlToDisplayOmml(mathml, opts)?.ommlParagraphXml ?? null;
}
