import { pxToEmu, SlideScaleContext } from '../../ir/typography.js';
import { LogicalGroupIR } from '../../ir/types.js';
import { H2P_OBJECT_PREFIX } from '../pptx-compiler.js';
import {
  findAllDescendants,
  findFirstChild,
  getShapeCNvPr,
  XmlElementNode,
  XmlNode,
} from './xml-ast.js';

interface EmuBox {
  x: number;
  y: number;
  cx: number;
  cy: number;
}

function readNodeXfrmBox(node: XmlElementNode): EmuBox | null {
  const spPr = findFirstChild(node, 'p:spPr') || findFirstChild(node, 'p:grpSpPr');
  if (!spPr) return null;
  const xfrm = findFirstChild(spPr, 'a:xfrm');
  if (!xfrm) return null;
  const off = findFirstChild(xfrm, 'a:off');
  const ext = findFirstChild(xfrm, 'a:ext');
  if (!off || !ext) return null;
  const x = parseInt(off.attrs.x || '0', 10);
  const y = parseInt(off.attrs.y || '0', 10);
  const cx = parseInt(ext.attrs.cx || '0', 10);
  const cy = parseInt(ext.attrs.cy || '0', 10);
  if (Number.isNaN(x) || Number.isNaN(y) || Number.isNaN(cx) || Number.isNaN(cy)) {
    return null;
  }
  return { x, y, cx, cy };
}

/**
 * Reconstructs native PowerPoint `<p:grpSp>` composite groups inside `<p:spTree>`.
 *
 * Uses PowerPoint's identity child-coordinate mapping (`chOff == off`, `chExt == ext`),
 * allowing grouped glassmorphic cards, badges, and code windows to be dragged as one unit
 * while keeping every inner textbox and vector icon 100% double-click editable!
 *
 * Returns a map of `groupId -> allocated numeric spid` so `<p:timing>` animations can target
 * entire card groups directly!
 */
export function injectNativeShapeGroups(
  spTree: XmlElementNode,
  groups: LogicalGroupIR[],
  scale: SlideScaleContext
): Map<string, string> {
  const groupIdToSpId = new Map<string, string>();
  if (groups.length === 0) return groupIdToSpId;

  // Find maximum existing cNvPr/@id in slide to assign collision-free group IDs
  let maxSpId = 100;
  for (const cNvPr of findAllDescendants(spTree, (n) => n.tag === 'p:cNvPr')) {
    const idVal = parseInt(cNvPr.attrs.id || '0', 10);
    if (!Number.isNaN(idVal)) maxSpId = Math.max(maxSpId, idVal);
  }

  for (const group of groups) {
    const targetNames = new Set(group.elementIds.map((id) => `${H2P_OBJECT_PREFIX}${id}`));

    const memberIndices: number[] = [];
    const memberNodes: XmlElementNode[] = [];

    spTree.children.forEach((child, idx) => {
      if (child.type !== 'element') return;
      // OOXML <p:grpSp> only allows <p:sp>, <p:pic>, <p:grpSp>, <p:cxnSp> — NEVER <p:graphicFrame>!
      if (child.tag !== 'p:sp' && child.tag !== 'p:pic') return;

      const cNvPr = getShapeCNvPr(child);
      const name = cNvPr?.attrs.name || '';
      if (targetNames.has(name)) {
        memberIndices.push(idx);
        memberNodes.push(child);
      }
    });

    if (memberNodes.length < 2) continue;

    // Compute exact union EMU bounding box across all member shapes
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const mNode of memberNodes) {
      const box = readNodeXfrmBox(mNode);
      if (box) {
        minX = Math.min(minX, box.x);
        minY = Math.min(minY, box.y);
        maxX = Math.max(maxX, box.x + box.cx);
        maxY = Math.max(maxY, box.y + box.cy);
      }
    }

    if (!Number.isFinite(minX) || maxX <= minX || maxY <= minY) {
      minX = pxToEmu(group.rect.x, scale);
      minY = pxToEmu(group.rect.y, scale);
      maxX = minX + Math.max(12700, pxToEmu(group.rect.width, scale));
      maxY = minY + Math.max(12700, pxToEmu(group.rect.height, scale));
    }

    const gx = Math.max(0, minX);
    const gy = Math.max(0, minY);
    const gcx = Math.max(12700, maxX - gx);
    const gcy = Math.max(12700, maxY - gy);

    const groupSpId = String(++maxSpId);
    groupIdToSpId.set(group.groupId, groupSpId);

    const groupName = group.morphId
      ? `!!${group.morphId}`
      : `Group_${group.label || group.groupId}`;

    const grpSpNode: XmlElementNode = {
      type: 'element',
      tag: 'p:grpSp',
      attrs: {},
      children: [
        {
          type: 'raw',
          xml:
            `<p:nvGrpSpPr>` +
            `<p:cNvPr id="${groupSpId}" name="${groupName.replace(/"/g, '&quot;')}"/>` +
            `<p:cNvGrpSpPr/>` +
            `<p:nvPr/>` +
            `</p:nvGrpSpPr>` +
            `<p:grpSpPr>` +
            `<a:xfrm>` +
            `<a:off x="${gx}" y="${gy}"/>` +
            `<a:ext cx="${gcx}" cy="${gcy}"/>` +
            `<a:chOff x="${gx}" y="${gy}"/>` +
            `<a:chExt cx="${gcx}" cy="${gcy}"/>` +
            `</a:xfrm>` +
            `</p:grpSpPr>`,
        },
        ...memberNodes,
      ],
    };

    // Splice `<p:grpSp>` into `<p:spTree>` at the position of the first member, removing grouped members
    const firstIdx = memberIndices[0];
    const indexSet = new Set(memberIndices);
    const nextChildren: XmlNode[] = [];
    spTree.children.forEach((ch, idx) => {
      if (idx === firstIdx) {
        nextChildren.push(grpSpNode);
      }
      if (!indexSet.has(idx)) {
        nextChildren.push(ch);
      }
    });
    spTree.children = nextChildren;
  }

  return groupIdToSpId;
}
