import { chromium, Page } from 'playwright';
import { auditCompiledPptx, DeckAuditReport } from '../benchmark/evaluator.js';
import { postProcessOoxmlArchive } from '../compiler/ooxml/post-processor.js';
import { compileBasePptx } from '../compiler/pptx-compiler.js';
import { DeckIR, SlideElementIR, SlideIR } from '../ir/types.js';
import { detectSlidesInPage } from '../probe/deck-loader.js';
import { extractSingleSlide } from '../probe/dom-extractor.js';
import {
  CAPTURE_AND_FAST_FORWARD_ANIMATIONS_SCRIPT,
  PAGE_INIT_HOOK_SCRIPT,
} from '../probe/init-hooks.js';
import {
  attachSandboxRouteToContext,
  BundleSession,
} from './bundle-manager.js';
import {
  advanceInteractiveSlideOneStep,
  DETECT_AND_HIDE_WEB_CHROME_SCRIPT,
  DiscoveredSlidePreview,
  FIND_ACTIVE_SLIDE_HELPER,
  waitForDynamicContentToSettle,
} from './smart-discovery.js';

export type ElementOverrideMode = 'auto' | 'force-raster' | 'exclude';

export interface BundleCompileConfig {
  /** Ordered list of `slideId`s selected by the user in Pre-flight */
  selectedSlideIds?: string[];
  stripPlayerChrome?: boolean;
  enableAnimations?: boolean;
  enableMorph?: boolean;
  enableGroups?: boolean;
  viewportWidth?: number;
  viewportHeight?: number;
  /** Keyed by `${slideIndex}:${elementIdOrGroupId}` -> override mode */
  elementOverrides?: Record<string, ElementOverrideMode>;
  onProgress?: (stage: string, detail: string, progressPct: number) => void;
}

export interface BundleCompilationArtifact {
  deckIR: DeckIR;
  pptxBuffer: Buffer;
  audit: DeckAuditReport;
  elapsedMs: number;
  /** High-DPI isolated element snapshots cached for instant `force-raster` toggling */
  fullElementSnapshots: Map<string, string>;
}

/**
 * Compiles a discovered multi-file HTML bundle (across `multi-html`, `section-stack`,
 * `js-state-stepper`, or `single-page` pagination modes) into an editable `.pptx`!
 */
export async function compileBundleSessionToPptx(
  session: BundleSession,
  discoveredSlides: DiscoveredSlidePreview[],
  sandboxBaseUrl: string,
  config: BundleCompileConfig = {}
): Promise<BundleCompilationArtifact> {
  const startTime = Date.now();
  const viewportWidth = config.viewportWidth ?? 1920;
  const viewportHeight = config.viewportHeight ?? 1080;
  const stripChrome = config.stripPlayerChrome !== false;

  // Filter & order slides according to user's Pre-flight selection
  let targetSlides = discoveredSlides;
  if (config.selectedSlideIds && config.selectedSlideIds.length > 0) {
    const byId = new Map(discoveredSlides.map((s) => [s.slideId, s]));
    targetSlides = config.selectedSlideIds
      .map((id) => byId.get(id))
      .filter((s): s is DiscoveredSlidePreview => Boolean(s));
  }
  if (targetSlides.length === 0) {
    throw new Error('请至少勾选一页要导出的幻灯片');
  }

  config.onProgress?.('sandbox', `已挂载沙箱静态资源 (${session.files.length} 个文件)`, 15);

  const browser = await chromium.launch({ headless: true });
  const slidesIR: SlideIR[] = [];
  const fullElementSnapshots = new Map<string, string>();

  try {
    const context = await browser.newContext({
      viewport: { width: viewportWidth, height: viewportHeight },
      deviceScaleFactor: 2,
    });
    const effectiveBaseUrl = await attachSandboxRouteToContext(
      context,
      session,
      process.cwd()
    );
    const page = await context.newPage();
    await page.addInitScript(PAGE_INIT_HOOK_SCRIPT);

    const mode = targetSlides[0].mode;

    if (mode === 'multi-html' || mode === 'single-page') {
      for (let i = 0; i < targetSlides.length; i++) {
        const target = targetSlides[i];
        config.onProgress?.(
          'probe',
          `正在渲染测量第 ${i + 1}/${targetSlides.length} 页 (${target.entryHtml})`,
          20 + Math.round(((i + 1) / targetSlides.length) * 45)
        );
        const url = new URL(target.entryHtml, effectiveBaseUrl).href;
        await page.goto(url, { waitUntil: 'networkidle' });
        await preparePageForExtraction(page, stripChrome);

        const detected = await detectSlidesInPage(page, target.widthPx, target.heightPx);
        const chosen = detected[0];
        const slideIR = await extractSingleSlide(
          page,
          chosen.index,
          target.title || chosen.title,
          chosen.widthPx,
          chosen.heightPx,
          chosen.transition,
          { captureReferenceScreenshot: true }
        );
        slideIR.index = i;
        await captureForceRasterOverridesOnPage(
          page,
          chosen.index,
          i,
          slideIR,
          config.elementOverrides,
          fullElementSnapshots
        );
        slidesIR.push(slideIR);
      }
    } else if (mode === 'section-stack') {
      const entryUrl = new URL(targetSlides[0].entryHtml, effectiveBaseUrl).href;
      await page.goto(entryUrl, { waitUntil: 'networkidle' });
      await preparePageForExtraction(page, stripChrome);
      const detected = await detectSlidesInPage(page, viewportWidth, viewportHeight);

      for (let i = 0; i < targetSlides.length; i++) {
        const target = targetSlides[i];
        const chosen = detected[target.locatorIndex] || detected[0];
        config.onProgress?.(
          'probe',
          `正在测量分段幻灯片 ${i + 1}/${targetSlides.length}: ${target.title}`,
          20 + Math.round(((i + 1) / targetSlides.length) * 45)
        );
        const slideIR = await extractSingleSlide(
          page,
          chosen.index,
          target.title || chosen.title,
          chosen.widthPx,
          chosen.heightPx,
          chosen.transition,
          { captureReferenceScreenshot: true }
        );
        slideIR.index = i;
        await captureForceRasterOverridesOnPage(
          page,
          chosen.index,
          i,
          slideIR,
          config.elementOverrides,
          fullElementSnapshots
        );
        slidesIR.push(slideIR);
      }
    } else if (mode === 'js-state-stepper') {
      const entryUrl = new URL(targetSlides[0].entryHtml, effectiveBaseUrl).href;
      await page.goto(entryUrl, { waitUntil: 'networkidle' });
      await preparePageForExtraction(page, false);

      const neededSteps = new Map<number, number[]>();
      targetSlides.forEach((ts, outIdx) => {
        const list = neededSteps.get(ts.locatorIndex) || [];
        list.push(outIdx);
        neededSteps.set(ts.locatorIndex, list);
      });
      const maxStep = Math.max(...Array.from(neededSteps.keys()));
      const extractedByOutIdx = new Map<number, SlideIR>();

      for (let step = 0; step <= maxStep; step++) {
        if (step > 0) {
          await page.evaluate(() => {
            document.querySelectorAll('[data-h2p-ui-chrome="true"]').forEach((el) => {
              if (el instanceof HTMLElement) {
                el.style.removeProperty('visibility');
                el.style.removeProperty('opacity');
                el.querySelectorAll('*').forEach((ch) => {
                  if (ch instanceof HTMLElement) ch.style.removeProperty('visibility');
                });
              }
            });
          });
          await advanceInteractiveSlideOneStep(page);
        }

        if (!neededSteps.has(step)) continue;

        if (stripChrome) {
          await page.evaluate(`${DETECT_AND_HIDE_WEB_CHROME_SCRIPT}(true)`);
        }

        // Tag the currently visible active slide container with [data-h2p-slide-idx="0"]
        const activeMeta = await page.evaluate(
          ({ stepNum, helperSrc }) => {
            // eslint-disable-next-line no-new-func
            const fn = new Function(
              'stepNum',
              `
              ${helperSrc}
              document.querySelectorAll('[data-h2p-slide-idx]').forEach((el) =>
                el.removeAttribute('data-h2p-slide-idx')
              );
              const active = findActiveSlideElement();
              const activeEl = active.el;
              activeEl.setAttribute('data-h2p-slide-idx', '0');
              const r = activeEl.getBoundingClientRect();
              const cs = window.getComputedStyle(activeEl);
              const rawTransAttr = activeEl.getAttribute('data-transition') || activeEl.getAttribute('data-slide-transition') || '';
              const rawTrans = rawTransAttr.toLowerCase();
              let transition = 'none';
              if (rawTrans.includes('morph')) transition = 'morph';
              else if (rawTrans.includes('fade')) transition = 'fade';
              else if (rawTrans.includes('push') || rawTrans.includes('slide')) transition = 'push';
              else if (
                rawTrans !== 'none' &&
                stepNum > 0 &&
                /opacity/i.test(cs.transitionProperty || '') &&
                parseFloat(cs.transitionDuration || '0') >= 0.15
              ) {
                transition = 'fade';
              }
              const rawHeading = activeEl.querySelector('h1, h2');
              const headingText = rawHeading
                ? Array.from(rawHeading.childNodes)
                    .map((n) => (n.textContent || '').trim())
                    .filter(Boolean)
                    .join(' ')
                : '';
              return {
                title:
                  activeEl.getAttribute('data-slide-title') ||
                  activeEl.getAttribute('data-title') ||
                  headingText ||
                  ('Slide ' + (stepNum + 1)),
                w: Math.round(r.width >= 320 ? r.width : 1920),
                h: Math.round(r.height >= 240 ? r.height : 1080),
                transition,
              };
            `
            );
            return fn(stepNum) as {
              title: string;
              w: number;
              h: number;
              transition: 'none' | 'morph' | 'fade' | 'push';
            };
          },
          { stepNum: step, helperSrc: FIND_ACTIVE_SLIDE_HELPER }
        );

        for (const outIdx of neededSteps.get(step)!) {
          config.onProgress?.(
            'probe',
            `动态激活并提取第 ${outIdx + 1}/${targetSlides.length} 页 (${activeMeta.title})`,
            20 + Math.round(((outIdx + 1) / targetSlides.length) * 45)
          );
          const slideIR = await extractSingleSlide(
            page,
            0,
            targetSlides[outIdx].title || activeMeta.title,
            activeMeta.w,
            activeMeta.h,
            activeMeta.transition,
            { captureReferenceScreenshot: true }
          );
          slideIR.index = outIdx;
          await captureForceRasterOverridesOnPage(
            page,
            0,
            outIdx,
            slideIR,
            config.elementOverrides,
            fullElementSnapshots
          );
          extractedByOutIdx.set(outIdx, slideIR);
        }
      }

      for (let i = 0; i < targetSlides.length; i++) {
        const s = extractedByOutIdx.get(i);
        if (s) slidesIR.push(s);
      }
    }
  } finally {
    await browser.close();
  }

  const rawDeckIR: DeckIR = {
    sourcePath: session.bundleName,
    widthPx: slidesIR[0]?.widthPx ?? viewportWidth,
    heightPx: slidesIR[0]?.heightPx ?? viewportHeight,
    slides: slidesIR,
  };

  // Apply per-element overrides (`exclude` / `force-raster`) and compile OOXML
  config.onProgress?.('compile', '正在转换可编辑文本、图表、公式与卡片组合...', 78);
  const effectiveDeckIR = applyElementOverridesToDeckIR(
    rawDeckIR,
    config.elementOverrides || {},
    fullElementSnapshots
  );

  const baseOut = await compileBasePptx(effectiveDeckIR);
  config.onProgress?.('ooxml', '正在写入渐变文字、动画序列与演示文稿结构...', 90);
  const pptxBuffer = await postProcessOoxmlArchive(effectiveDeckIR, baseOut, {
    enableAnimations: config.enableAnimations,
    enableMorph: config.enableMorph,
    enableGroups: config.enableGroups,
  });

  const audit = await auditCompiledPptx(effectiveDeckIR, pptxBuffer);
  config.onProgress?.('done', 'PowerPoint 演示文稿已生成', 100);

  return {
    deckIR: rawDeckIR,
    pptxBuffer,
    audit,
    elapsedMs: Date.now() - startTime,
    fullElementSnapshots,
  };
}

/**
 * Re-compiles an already-probed `DeckIR` in ~150ms when the user toggles element overrides
 * (`exclude` / `auto` / cached `force-raster`) in Screen 03 Inspector!
 */
export async function recompileDeckWithOverrides(
  baseDeckIR: DeckIR,
  elementOverrides: Record<string, ElementOverrideMode>,
  fullElementSnapshots: Map<string, string>,
  opts: { enableAnimations?: boolean; enableMorph?: boolean; enableGroups?: boolean } = {}
): Promise<{ pptxBuffer: Buffer; audit: DeckAuditReport }> {
  const effectiveDeck = applyElementOverridesToDeckIR(
    baseDeckIR,
    elementOverrides,
    fullElementSnapshots
  );
  const baseOut = await compileBasePptx(effectiveDeck);
  const pptxBuffer = await postProcessOoxmlArchive(effectiveDeck, baseOut, opts);
  const audit = await auditCompiledPptx(effectiveDeck, pptxBuffer);
  return { pptxBuffer, audit };
}

function applyElementOverridesToDeckIR(
  deck: DeckIR,
  overrides: Record<string, ElementOverrideMode>,
  snapshots: Map<string, string>
): DeckIR {
  if (Object.keys(overrides).length === 0) return deck;

  const clonedSlides: SlideIR[] = deck.slides.map((slide, sIdx) => {
    const excludedIds = new Set<string>();
    const rasterReplacedGroupIds = new Set<string>();
    const extraElements: SlideElementIR[] = [];

    // Check group-level overrides first
    for (const grp of slide.groups) {
      const key = `${sIdx}:${grp.groupId}`;
      const mode = overrides[key];
      if (mode === 'exclude') {
        grp.elementIds.forEach((id) => excludedIds.add(id));
      } else if (mode === 'force-raster') {
        const snap = snapshots.get(key);
        if (snap) {
          grp.elementIds.forEach((id) => excludedIds.add(id));
          rasterReplacedGroupIds.add(grp.groupId);
          extraElements.push({
            id: `${grp.groupId}_forced_img`,
            kind: 'image',
            rect: grp.rect,
            zIndex: 50,
            morphId: grp.morphId,
            animation: grp.animation,
            dataUrl: snap,
            objectFit: 'contain',
          });
        }
      }
    }

    // Check individual element overrides
    const nextElements: SlideElementIR[] = [];
    for (const el of slide.elements) {
      if (excludedIds.has(el.id)) continue;
      const key = `${sIdx}:${el.id}`;
      const mode = overrides[key];
      if (mode === 'exclude') continue;
      if (mode === 'force-raster') {
        const snap = snapshots.get(key);
        if (snap) {
          nextElements.push({
            id: `${el.id}_forced_img`,
            kind: 'image',
            rect: el.rect,
            zIndex: el.zIndex,
            groupId: el.groupId,
            morphId: el.morphId,
            animation: el.animation,
            dataUrl: snap,
            objectFit: 'contain',
          });
          continue;
        }
      }
      nextElements.push(el);
    }

    nextElements.push(...extraElements);

    const nextGroups = slide.groups.filter(
      (g) =>
        !rasterReplacedGroupIds.has(g.groupId) &&
        overrides[`${sIdx}:${g.groupId}`] !== 'exclude'
    );

    return {
      ...slide,
      elements: nextElements,
      groups: nextGroups,
    };
  });

  return {
    ...deck,
    slides: clonedSlides,
  };
}

async function preparePageForExtraction(page: Page, stripChrome: boolean): Promise<void> {
  await page.evaluate(async () => {
    if (document.fonts?.ready) await document.fonts.ready;
    window.dispatchEvent(new Event('resize'));
  });
  await page.waitForTimeout(50);
  await page.evaluate(CAPTURE_AND_FAST_FORWARD_ANIMATIONS_SCRIPT);
  await waitForDynamicContentToSettle(page);
  if (stripChrome) {
    await page.evaluate(`${DETECT_AND_HIDE_WEB_CHROME_SCRIPT}(true)`);
  }
}

async function captureForceRasterOverridesOnPage(
  page: Page,
  domSlideIdx: number,
  outSlideIdx: number,
  slideIR: SlideIR,
  overrides: Record<string, ElementOverrideMode> | undefined,
  snapshots: Map<string, string>
): Promise<void> {
  if (!overrides) return;
  const slideHandle = await page.$(`[data-h2p-slide-idx="${domSlideIdx}"]`);
  if (!slideHandle) return;
  const slideBox = await slideHandle.boundingBox();
  if (!slideBox) return;

  for (const [key, mode] of Object.entries(overrides)) {
    if (mode !== 'force-raster' || !key.startsWith(`${outSlideIdx}:`)) continue;
    const targetId = key.slice(`${outSlideIdx}:`.length);
    const grp = slideIR.groups.find((g) => g.groupId === targetId);
    const el = slideIR.elements.find((e) => e.id === targetId);
    const rect = grp?.rect || el?.rect;
    if (!rect || rect.width < 2 || rect.height < 2) continue;

    const buf = await page.screenshot({
      type: 'png',
      clip: {
        x: Math.max(0, slideBox.x + rect.x),
        y: Math.max(0, slideBox.y + rect.y),
        width: Math.max(2, rect.width),
        height: Math.max(2, rect.height),
      },
    });
    snapshots.set(key, `data:image/png;base64,${buf.toString('base64')}`);
  }
}
