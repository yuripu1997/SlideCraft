import JSZip from 'jszip';
import { DeckFontAsset } from '../../ir/types.js';
import { ParsedXmlDocument } from './xml-ast.js';

const FONT_REL_TYPE =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/font';

/**
 * Optional TTF/OTF Binary Font Embedder (`--embed-fonts`):
 * Writes `.fntdata` streams into `ppt/fonts/`, adds `.fntdata` content-type,
 * registers relationships in `ppt/_rels/presentation.xml.rels`, and injects
 * `<p:embFontLst>` into `ppt/presentation.xml`.
 */
export function embedDeckFontsIntoPptx(
  zip: JSZip,
  contentTypesDoc: ParsedXmlDocument,
  presentationDoc: ParsedXmlDocument,
  presRelsDoc: ParsedXmlDocument,
  fonts: DeckFontAsset[]
): void {
  if (fonts.length === 0) return;

  const hasFntData = contentTypesDoc.root.children.some(
    (c) =>
      c.type === 'element' &&
      c.tag === 'Default' &&
      c.attrs.Extension?.toLowerCase() === 'fntdata'
  );
  if (!hasFntData) {
    contentTypesDoc.root.children.push({
      type: 'element',
      tag: 'Default',
      attrs: {
        Extension: 'fntdata',
        ContentType: 'application/x-fontdata',
      },
      children: [],
    });
  }

  let maxRelId = 200;
  for (const ch of presRelsDoc.root.children) {
    if (ch.type === 'element' && ch.attrs.Id) {
      const m = ch.attrs.Id.match(/^rId(\d+)$/);
      if (m) maxRelId = Math.max(maxRelId, parseInt(m[1], 10));
    }
  }

  const embFontXmlItems: string[] = [];
  fonts.forEach((font, idx) => {
    const fileName = `font_${idx + 1}.fntdata`;
    zip.file(`ppt/fonts/${fileName}`, font.ttfBuffer);

    const rId = `rId${++maxRelId}`;
    presRelsDoc.root.children.push({
      type: 'element',
      tag: 'Relationship',
      attrs: {
        Id: rId,
        Type: FONT_REL_TYPE,
        Target: `fonts/${fileName}`,
      },
      children: [],
    });

    const safeFace = font.family.replace(/"/g, '&quot;');
    embFontXmlItems.push(
      `<p:embFont>` +
        `<p:font typeface="${safeFace}"/>` +
        `<p:regular r:id="${rId}"/>` +
        `</p:embFont>`
    );
  });

  if (embFontXmlItems.length > 0) {
    presentationDoc.root.children.push({
      type: 'raw',
      xml: `<p:embFontLst>${embFontXmlItems.join('')}</p:embFontLst>`,
    });
  }
}
