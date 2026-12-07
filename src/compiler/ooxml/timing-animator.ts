import { AnimationStepIR, SlideTransitionType } from '../../ir/types.js';
import { XmlElementNode, XmlNode } from './xml-ast.js';

/**
 * Builds OOXML slide `<p:transition>` or `<mc:AlternateContent>` (for PowerPoint 2019+/365 Morph!).
 */
export function buildSlideTransitionXml(transition: SlideTransitionType): string | null {
  if (transition === 'none') return null;

  if (transition === 'morph') {
    return (
      `<mc:AlternateContent xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006">` +
      `<mc:Choice xmlns:p159="http://schemas.microsoft.com/office/powerpoint/2015/09/main" Requires="p159">` +
      `<p:transition spd="med" p14:dur="900" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">` +
      `<p159:morph option="byObject"/>` +
      `</p:transition>` +
      `</mc:Choice>` +
      `<mc:Fallback>` +
      `<p:transition spd="med"><p:fade/></p:transition>` +
      `</mc:Fallback>` +
      `</mc:AlternateContent>`
    );
  }

  if (transition === 'fade') {
    return `<p:transition spd="med"><p:fade/></p:transition>`;
  }

  if (transition === 'push') {
    return `<p:transition spd="med"><p:push dir="l"/></p:transition>`;
  }

  return null;
}

export interface ResolvedAnimationTarget {
  spid: string;
  step: AnimationStepIR;
}

/**
 * Compiles CSS `@keyframes` & CSS `transition` `AnimationStepIR[]` into standards-compliant
 * OOXML `<p:timing>` entrance animations that play AUTOMATICALLY on slide entry in
 * Microsoft PowerPoint (Windows/macOS), WPS Presentation, Keynote, and LibreOffice Impress!
 *
 * Critical ECMA-376 / PowerPoint auto-play pattern:
 * - Click-group `id="3"` under `mainSeq` (`id="2"`) carries BOTH `<p:cond delay="indefinite"/>`
 *   AND `<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>` so it registers cleanly in the
 *   Animation Pane and immediately fires upon entering the slide without requiring a click!
 * - All staggered `withEffect` entrance animations live inside one parallel wave container `id="4"`
 *   with exact millisecond stagger delays and `fill="hold"` on every behavior node.
 */
export function buildSlideTimingXml(targets: ResolvedAnimationTarget[]): string | null {
  if (targets.length === 0) return null;

  // Deduplicate by spid (preserving earliest delay order)
  const uniqueTargets: ResolvedAnimationTarget[] = [];
  const seenSpids = new Set<string>();
  for (const t of targets) {
    if (!t.spid || seenSpids.has(t.spid)) continue;
    seenSpids.add(t.spid);
    uniqueTargets.push(t);
  }
  if (uniqueTargets.length === 0) return null;

  let cTnId = 2; // id="1" is tmRoot, id="2" is mainSeq
  const nextId = () => ++cTnId;

  const clickGroupId = nextId(); // id="3"
  const waveWrapperId = nextId(); // id="4"
  const effectNodesXml: string[] = [];
  const bldPList: string[] = [];

  uniqueTargets.forEach((item) => {
    const { spid, step } = item;
    const dur = Math.max(180, Math.min(3500, Math.round(step.durationMs || 600)));
    const delay = Math.max(0, Math.min(2600, Math.round(step.delayMs || 0)));

    const presetContainerId = nextId();
    const setBhvrId = nextId();

    let presetID = 10; // Fade
    let presetSubtype = 0;
    const behaviorXmlParts: string[] = [];

    // 1. Reveal target shape right as its entrance animation begins
    behaviorXmlParts.push(
      `<p:set>` +
        `<p:cBhvr>` +
        `<p:cTn id="${setBhvrId}" dur="1" fill="hold">` +
        `<p:stCondLst><p:cond delay="0"/></p:stCondLst>` +
        `</p:cTn>` +
        `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>` +
        `<p:attrNameLst><p:attrName>style.visibility</p:attrName></p:attrNameLst>` +
        `</p:cBhvr>` +
        `<p:to><p:strVal val="visible"/></p:to>` +
        `</p:set>`
    );

    if (step.effect === 'fly') {
      const dir = step.direction || 'fromBottom';
      let attrName = 'ppt_y';
      let startFormula = '#ppt_y+0.04';
      const endFormula = dir === 'fromLeft' || dir === 'fromRight' ? '#ppt_x' : '#ppt_y';

      if (dir === 'fromBottom') {
        presetID = 42; // Native PowerPoint Float In (Ascend)
        presetSubtype = 4;
        attrName = 'ppt_y';
        startFormula = '#ppt_y+0.04';
      } else if (dir === 'fromTop') {
        presetID = 42; // Native PowerPoint Float In (Descend)
        presetSubtype = 1;
        attrName = 'ppt_y';
        startFormula = '#ppt_y-0.04';
      } else if (dir === 'fromLeft') {
        presetID = 2; // Fly In from Left
        presetSubtype = 8;
        attrName = 'ppt_x';
        startFormula = '#ppt_x-0.06';
      } else {
        presetID = 2; // Fly In from Right
        presetSubtype = 2;
        attrName = 'ppt_x';
        startFormula = '#ppt_x+0.06';
      }

      const fadeId = nextId();
      const moveId = nextId();
      behaviorXmlParts.push(
        `<p:animEffect transition="in" filter="fade">` +
          `<p:cBhvr>` +
          `<p:cTn id="${fadeId}" dur="${dur}" fill="hold"/>` +
          `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>` +
          `</p:cBhvr>` +
          `</p:animEffect>`
      );
      behaviorXmlParts.push(
        `<p:anim calcmode="lin" valueType="num">` +
          `<p:cBhvr additive="base">` +
          `<p:cTn id="${moveId}" dur="${dur}" decel="50000" fill="hold"/>` +
          `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>` +
          `<p:attrNameLst><p:attrName>${attrName}</p:attrName></p:attrNameLst>` +
          `</p:cBhvr>` +
          `<p:tavLst>` +
          `<p:tav tm="0"><p:val><p:strVal val="${startFormula}"/></p:val></p:tav>` +
          `<p:tav tm="100000"><p:val><p:strVal val="${endFormula}"/></p:val></p:tav>` +
          `</p:tavLst>` +
          `</p:anim>`
      );
    } else if (step.effect === 'zoom') {
      presetID = 53; // Entrance: Zoom
      presetSubtype = 16;
      const fadeId = nextId();
      const scaleId = nextId();
      behaviorXmlParts.push(
        `<p:animEffect transition="in" filter="fade">` +
          `<p:cBhvr>` +
          `<p:cTn id="${fadeId}" dur="${dur}" fill="hold"/>` +
          `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>` +
          `</p:cBhvr>` +
          `</p:animEffect>`
      );
      behaviorXmlParts.push(
        `<p:animScale>` +
          `<p:cBhvr>` +
          `<p:cTn id="${scaleId}" dur="${dur}" decel="50000" fill="hold"/>` +
          `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>` +
          `</p:cBhvr>` +
          `<p:from x="85000" y="85000"/>` +
          `<p:to x="100000" y="100000"/>` +
          `</p:animScale>`
      );
    } else if (step.effect === 'wipe') {
      presetID = 22; // Entrance: Wipe
      const dir = step.direction || 'fromLeft';
      let wipeFilter = 'wipe(right)';
      presetSubtype = 8; // from Left -> Right (ideal for horizontal progress bars!)
      if (dir === 'fromBottom') {
        wipeFilter = 'wipe(up)';
        presetSubtype = 4;
      } else if (dir === 'fromTop') {
        wipeFilter = 'wipe(down)';
        presetSubtype = 1;
      } else if (dir === 'fromRight') {
        wipeFilter = 'wipe(left)';
        presetSubtype = 2;
      }
      const wipeId = nextId();
      behaviorXmlParts.push(
        `<p:animEffect transition="in" filter="${wipeFilter}">` +
          `<p:cBhvr>` +
          `<p:cTn id="${wipeId}" dur="${dur}" fill="hold"/>` +
          `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>` +
          `</p:cBhvr>` +
          `</p:animEffect>`
      );
    } else {
      // Fade
      presetID = 10;
      presetSubtype = 0;
      const fadeId = nextId();
      behaviorXmlParts.push(
        `<p:animEffect transition="in" filter="fade">` +
          `<p:cBhvr>` +
          `<p:cTn id="${fadeId}" dur="${dur}" fill="hold"/>` +
          `<p:tgtEl><p:spTgt spid="${spid}"/></p:tgtEl>` +
          `</p:cBhvr>` +
          `</p:animEffect>`
      );
    }

    effectNodesXml.push(
      `<p:par>` +
        `<p:cTn id="${presetContainerId}" presetID="${presetID}" presetClass="entr" presetSubtype="${presetSubtype}" fill="hold" grpId="0" nodeType="withEffect">` +
        `<p:stCondLst><p:cond delay="${delay}"/></p:stCondLst>` +
        `<p:childTnLst>${behaviorXmlParts.join('')}</p:childTnLst>` +
        `</p:cTn>` +
        `</p:par>`
    );

    bldPList.push(`<p:bldP spid="${spid}" grpId="0" animBg="1"/>`);
  });

  return (
    `<p:timing>` +
    `<p:tnLst>` +
    `<p:par>` +
    `<p:cTn id="1" dur="indefinite" restart="never" nodeType="tmRoot">` +
    `<p:childTnLst>` +
    `<p:seq concurrent="1" nextAc="seek">` +
    `<p:cTn id="2" dur="indefinite" nodeType="mainSeq">` +
    `<p:childTnLst>` +
    `<p:par>` +
    `<p:cTn id="${clickGroupId}" fill="hold">` +
    `<p:stCondLst>` +
    `<p:cond delay="indefinite"/>` +
    `<p:cond evt="onBegin" delay="0"><p:tn val="2"/></p:cond>` +
    `</p:stCondLst>` +
    `<p:childTnLst>` +
    `<p:par>` +
    `<p:cTn id="${waveWrapperId}" fill="hold">` +
    `<p:stCondLst><p:cond delay="0"/></p:stCondLst>` +
    `<p:childTnLst>${effectNodesXml.join('')}</p:childTnLst>` +
    `</p:cTn>` +
    `</p:par>` +
    `</p:childTnLst>` +
    `</p:cTn>` +
    `</p:par>` +
    `</p:childTnLst>` +
    `</p:cTn>` +
    `<p:prevCondLst><p:cond evt="onPrev" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:prevCondLst>` +
    `<p:nextCondLst><p:cond evt="onNext" delay="0"><p:tgtEl><p:sldTgt/></p:tgtEl></p:cond></p:nextCondLst>` +
    `</p:seq>` +
    `</p:childTnLst>` +
    `</p:cTn>` +
    `</p:par>` +
    `</p:tnLst>` +
    `<p:bldLst>${bldPList.join('')}</p:bldLst>` +
    `</p:timing>`
  );
}

/**
 * Inserts `<p:transition>` (or Morph `<mc:AlternateContent>`) and `<p:timing>` into `<p:sld>`
 * strictly following ECMA-376 CT_Slide child element sequence (`cSld` -> `clrMapOvr` -> `transition` -> `timing` -> `extLst`).
 */
export function attachTransitionAndTimingToSlide(
  sldRoot: XmlElementNode,
  transitionXml: string | null,
  timingXml: string | null
): void {
  if (!transitionXml && !timingXml) return;

  // Remove any pre-existing transition / timing nodes
  sldRoot.children = sldRoot.children.filter(
    (c) =>
      !(
        c.type === 'element' &&
        (c.tag === 'p:transition' || c.tag === 'p:timing' || c.tag === 'mc:AlternateContent')
      )
  );

  const extLstIdx = sldRoot.children.findIndex(
    (c) => c.type === 'element' && c.tag === 'p:extLst'
  );
  const insertAt = extLstIdx >= 0 ? extLstIdx : sldRoot.children.length;

  const toInsert: XmlNode[] = [];
  if (transitionXml) toInsert.push({ type: 'raw', xml: transitionXml });
  if (timingXml) toInsert.push({ type: 'raw', xml: timingXml });

  sldRoot.children.splice(insertAt, 0, ...toInsert);
}
