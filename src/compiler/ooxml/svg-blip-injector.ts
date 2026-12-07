import JSZip from 'jszip';
import {
  findAllDescendants,
  findFirstChild,
  ParsedXmlDocument,
  XmlElementNode,
} from './xml-ast.js';

const SVG_BLIP_EXT_URI = '{96DAC541-7B7A-43D3-8B79-37D633B846F1}';
const IMAGE_REL_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/image';

/**
 * Ensures `[Content_Types].xml` declares `<Default Extension="svg" ContentType="image/svg+xml"/>`.
 */
export function ensureSvgContentType(contentTypesDoc: ParsedXmlDocument): void {
  const hasSvg = contentTypesDoc.root.children.some(
    (c) =>
      c.type === 'element' &&
      c.tag === 'Default' &&
      c.attrs.Extension?.toLowerCase() === 'svg'
  );
  if (!hasSvg) {
    contentTypesDoc.root.children.push({
      type: 'element',
      tag: 'Default',
      attrs: {
        Extension: 'svg',
        ContentType: 'image/svg+xml',
      },
      children: [],
    });
  }
}

/**
 * Embeds a clean vector `.svg` media file into the PPTX archive, registers its relationship
 * in `ppt/slides/_rels/slideN.xml.rels`, and injects `<asvg:svgBlip r:embed="rId..."/>` inside
 * `<p:pic><p:blipFill><a:blip>` alongside the existing PNG fallback!
 */
export function attachDualLayerSvgBlip(
  zip: JSZip,
  picNode: XmlElementNode,
  relsDoc: ParsedXmlDocument,
  svgMarkup: string,
  mediaFileName: string
): void {
  zip.file(`ppt/media/${mediaFileName}`, svgMarkup);

  // Allocate a unique rId in slideN.xml.rels
  let maxIdNum = 500;
  for (const ch of relsDoc.root.children) {
    if (ch.type === 'element' && ch.attrs.Id) {
      const m = ch.attrs.Id.match(/^rId(\d+)$/);
      if (m) maxIdNum = Math.max(maxIdNum, parseInt(m[1], 10));
    }
  }
  const svgRelId = `rId${maxIdNum + 1}`;

  relsDoc.root.children.push({
    type: 'element',
    tag: 'Relationship',
    attrs: {
      Id: svgRelId,
      Type: IMAGE_REL_TYPE,
      Target: `../media/${mediaFileName}`,
    },
    children: [],
  });

  // Locate <p:blipFill><a:blip> inside <p:pic>
  const blipFill = findFirstChild(picNode, 'p:blipFill');
  if (!blipFill) return;
  const blipNodes = findAllDescendants(blipFill, (n) => n.tag === 'a:blip');
  if (blipNodes.length === 0) return;

  const blip = blipNodes[0];
  let extLst = findFirstChild(blip, 'a:extLst');
  if (!extLst) {
    extLst = { type: 'element', tag: 'a:extLst', attrs: {}, children: [] };
    blip.children.push(extLst);
  }

  extLst.children.push({
    type: 'raw',
    xml:
      `<a:ext uri="${SVG_BLIP_EXT_URI}">` +
      `<asvg:svgBlip xmlns:asvg="http://schemas.microsoft.com/office/drawing/2016/SVG/main" r:embed="${svgRelId}"/>` +
      `</a:ext>`,
  });
}
