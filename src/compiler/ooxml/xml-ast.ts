/**
 * Order-preserving, whitespace-safe XML AST specifically designed for OOXML (`slideN.xml`, `.rels`, `[Content_Types].xml`).
 * Preserves exact interleaved sibling Z-order (`<p:sp>`, `<p:pic>`, `<p:grpSp>`, `<p:graphicFrame>`),
 * exact attribute values, and significant spaces inside `<a:t>`.
 */

export interface XmlElementNode {
  type: 'element';
  tag: string;
  attrs: Record<string, string>;
  children: XmlNode[];
}

export interface XmlTextNode {
  type: 'text';
  text: string;
}

export interface XmlRawNode {
  type: 'raw';
  xml: string;
}

export type XmlNode = XmlElementNode | XmlTextNode | XmlRawNode;

export interface ParsedXmlDocument {
  prolog: string;
  root: XmlElementNode;
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&amp;/g, '&');
}

export function encodeXmlText(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function encodeXmlAttr(str: string): string {
  return encodeXmlText(str).replace(/"/g, '&quot;');
}

function parseAttributes(attrStr: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRegex = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let match: RegExpExecArray | null;
  while ((match = attrRegex.exec(attrStr)) !== null) {
    const name = match[1];
    const rawVal = match[2] !== undefined ? match[2] : match[3] || '';
    attrs[name] = decodeXmlEntities(rawVal);
  }
  return attrs;
}

export function parseXmlDocument(xmlInput: string): ParsedXmlDocument {
  let xml = xmlInput.trim();
  let prolog = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

  const prologMatch = xml.match(/^<\?xml[^?]*\?>\s*/);
  if (prologMatch) {
    prolog = prologMatch[0].trim();
    xml = xml.slice(prologMatch[0].length);
  }

  const stack: XmlElementNode[] = [];
  let root: XmlElementNode | null = null;

  const tokenRegex = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\/([^>\s]+)\s*>|<([^\s>/!?]+)([^>]*?)(\/?)>/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(xml)) !== null) {
    if (match.index > lastIndex && stack.length > 0) {
      const rawText = xml.slice(lastIndex, match.index);
      // Keep all non-empty text inside leaf text tags like <a:t>, <c:v>, <m:t>; skip pure formatting whitespace between element tags
      const parent = stack[stack.length - 1];
      const isTextBearingTag =
        parent.tag.endsWith(':t') || parent.tag === 't' || parent.tag.endsWith(':v');
      if (isTextBearingTag ? rawText.length > 0 : rawText.trim().length > 0) {
        parent.children.push({
          type: 'text',
          text: decodeXmlEntities(rawText),
        });
      }
    }
    lastIndex = tokenRegex.lastIndex;

    // CDATA
    if (match[1] !== undefined) {
      if (stack.length > 0) {
        stack[stack.length - 1].children.push({
          type: 'text',
          text: match[1],
        });
      }
      continue;
    }

    // Closing tag </tag>
    if (match[2] !== undefined) {
      stack.pop();
      continue;
    }

    // Opening or self-closing tag <tag attrs> / <tag attrs/>
    if (match[3] !== undefined) {
      const tag = match[3];
      const attrPart = match[4] || '';
      const selfClosing = match[5] === '/';

      const node: XmlElementNode = {
        type: 'element',
        tag,
        attrs: parseAttributes(attrPart),
        children: [],
      };

      if (stack.length > 0) {
        stack[stack.length - 1].children.push(node);
      } else if (!root) {
        root = node;
      }

      if (!selfClosing) {
        stack.push(node);
      }
    }
  }

  if (!root) {
    throw new Error('Failed to parse XML root element');
  }

  return { prolog, root };
}

export function serializeXmlNode(node: XmlNode): string {
  if (node.type === 'raw') {
    return node.xml;
  }
  if (node.type === 'text') {
    return encodeXmlText(node.text);
  }

  const attrsStr = Object.entries(node.attrs)
    .map(([k, v]) => ` ${k}="${encodeXmlAttr(v)}"`)
    .join('');

  // Preserve leading/trailing spaces inside DrawingML <a:t> when spaces are present
  let extraSpaceAttr = '';
  if (
    (node.tag === 'a:t' || node.tag === 'm:t') &&
    !('xml:space' in node.attrs) &&
    node.children.some(
      (c) => c.type === 'text' && (/^\s|\s$/.test(c.text) || c.text.includes('  '))
    )
  ) {
    extraSpaceAttr = ' xml:space="preserve"';
  }

  if (node.children.length === 0) {
    return `<${node.tag}${attrsStr}${extraSpaceAttr}/>`;
  }

  const inner = node.children.map(serializeXmlNode).join('');
  return `<${node.tag}${attrsStr}${extraSpaceAttr}>${inner}</${node.tag}>`;
}

export function serializeXmlDocument(doc: ParsedXmlDocument): string {
  return `${doc.prolog}\n${serializeXmlNode(doc.root)}`;
}

export function findFirstChild(
  el: XmlElementNode,
  tag: string
): XmlElementNode | undefined {
  return el.children.find(
    (c): c is XmlElementNode => c.type === 'element' && c.tag === tag
  );
}

export function findAllDescendants(
  el: XmlElementNode,
  predicate: (node: XmlElementNode) => boolean
): XmlElementNode[] {
  const results: XmlElementNode[] = [];
  function walk(curr: XmlElementNode) {
    if (predicate(curr)) results.push(curr);
    for (const ch of curr.children) {
      if (ch.type === 'element') walk(ch);
    }
  }
  walk(el);
  return results;
}

export function cloneXmlNode<T extends XmlNode>(node: T): T {
  if (node.type === 'text') {
    return { type: 'text', text: node.text } as T;
  }
  if (node.type === 'raw') {
    return { type: 'raw', xml: node.xml } as T;
  }
  return {
    type: 'element',
    tag: node.tag,
    attrs: { ...node.attrs },
    children: node.children.map((ch) => cloneXmlNode(ch)),
  } as T;
}

/**
 * Extracts the `<p:cNvPr id="..." name="..."/>` node from any slide shape/pic/graphicFrame/grpSp.
 */
export function getShapeCNvPr(shapeNode: XmlElementNode): XmlElementNode | undefined {
  for (const ch of shapeNode.children) {
    if (
      ch.type === 'element' &&
      (ch.tag === 'p:nvSpPr' ||
        ch.tag === 'p:nvPicPr' ||
        ch.tag === 'p:nvGraphicFramePr' ||
        ch.tag === 'p:nvGrpSpPr')
    ) {
      return findFirstChild(ch, 'p:cNvPr');
    }
  }
  return undefined;
}
