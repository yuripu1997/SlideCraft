import { chromium, Page } from 'playwright';
import {
  CAPTURE_AND_FAST_FORWARD_ANIMATIONS_SCRIPT,
  PAGE_INIT_HOOK_SCRIPT,
} from '../probe/init-hooks.js';
import {
  attachSandboxRouteToContext,
  BundleSession,
} from './bundle-manager.js';

export type PaginationMode =
  | 'multi-html'
  | 'section-stack'
  | 'js-state-stepper'
  | 'single-page';

export interface DiscoveredSlidePreview {
  slideId: string;
  pageNumber: number; // 1-based
  title: string;
  widthPx: number;
  heightPx: number;
  mode: PaginationMode;
  /** Relative HTML path inside sandbox */
  entryHtml: string;
  /** For section-stack: index of [data-h2p-slide-idx]; for js-state-stepper: step count from 0 */
  locatorIndex: number;
  thumbnailDataUrl: string;
  strippedChromeControls: string[];
}

export interface BundleDiscoveryResult {
  sessionId: string;
  bundleName: string;
  activeEntryHtml: string;
  paginationMode: PaginationMode;
  strippedChromeCount: number;
  strippedChromeSelectors: string[];
  slides: DiscoveredSlidePreview[];
}

/**
 * Shared browser helper that reliably locates the currently active slide element,
 * strictly prioritizing explicit active markers (`.active`, `.present`, `.current`,
 * `.swiper-slide-active`, `[aria-current="page"]`) over exiting/fading-out slides (`.exit`).
 */
export const FIND_ACTIVE_SLIDE_HELPER = `
function findAllSlideCandidates() {
  const selectorGroups = [
    '[data-slide]',
    '.reveal .slides > section',
    'section.slide',
    'div.slide',
    '.swiper-slide',
    '.slide',
    'body > section',
    'main > section',
  ];
  for (const sel of selectorGroups) {
    const found = Array.from(document.querySelectorAll(sel)).filter(
      (el) => el instanceof HTMLElement
    );
    if (found.length > 0) return found;
  }
  return [];
}

function findActiveSlideElement() {
  const all = findAllSlideCandidates();
  if (all.length === 0) return { el: document.body, idx: 0, total: 1 };

  const visible = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    const cs = window.getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const opacity = parseFloat(cs.opacity || '1');
    const isExplicitActive =
      (el.classList.contains('active') ||
        el.classList.contains('present') ||
        el.classList.contains('current') ||
        el.classList.contains('swiper-slide-active') ||
        el.getAttribute('aria-current') === 'page' ||
        el.getAttribute('data-active') === 'true') &&
      !el.classList.contains('exit') &&
      !el.classList.contains('leaving') &&
      !el.classList.contains('past') &&
      !el.classList.contains('future');

    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    if (r.width <= 200 || r.height <= 150) continue;
    if (!isExplicitActive && opacity <= 0.05) continue;

    const zVal = parseInt(cs.zIndex, 10) || 0;
    visible.push({
      el,
      idx: i,
      isExplicitActive,
      isExiting: el.classList.contains('exit') || el.classList.contains('leaving'),
      opacity,
      zVal,
      area: r.width * r.height,
    });
  }

  if (visible.length === 0) {
    return { el: all[0], idx: 0, total: all.length };
  }

  visible.sort((a, b) => {
    if (a.isExplicitActive !== b.isExplicitActive) return a.isExplicitActive ? -1 : 1;
    if (a.isExiting !== b.isExiting) return a.isExiting ? 1 : -1;
    if (Math.abs(a.opacity - b.opacity) > 0.05) return b.opacity - a.opacity;
    if (a.zVal !== b.zVal) return b.zVal - a.zVal;
    return b.area - a.area;
  });

  return { el: visible[0].el, idx: visible[0].idx, total: all.length };
}
`;

/**
 * Browser-side script that detects & marks interactive floating web-player navigation controls
 * (fixed OR absolute `< Prev | 1/8 | Next >` bars, `.controls`, dots, fullscreen/print/notes HUDs)
 * while deliberately preserving non-interactive slide branding / header / footer / page-number text!
 */
export const DETECT_AND_HIDE_WEB_CHROME_SCRIPT = `
((hideNow) => {
  const stripped = [];
  const candidates = Array.from(document.querySelectorAll('body *'));
  for (const el of candidates) {
    if (!(el instanceof HTMLElement)) continue;
    if (el.closest('.slide-content, main, table, svg, pre, section.slide, .slide, [data-slide]')) {
      continue;
    }

    const cs = window.getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;

    const clsAndId = ((typeof el.className === 'string' ? el.className : '') + ' ' + (el.id || '')).toLowerCase();
    const txt = (el.textContent || '').trim().toLowerCase();
    const btnCount = el.querySelectorAll('button, [role="button"]').length;

    // Never hide stage/wrapper containers that hold slides themselves
    if (el.querySelector('[data-slide], section.slide, .slide, .swiper-slide')) continue;

    // Never hide modal/drawer backdrops when already closed (display: none)
    if (cs.display === 'none') continue;

    const isPositionedAtEdge =
      (cs.position === 'fixed' || cs.position === 'absolute') &&
      rect.height <= 110 &&
      (rect.bottom >= window.innerHeight - 140 || rect.top <= 100);

    const hasExplicitNavClass =
      /\\b(deck-nav|slide-nav|nav-control|slide-controls|presentation-control|fullscreen-btn|hud|controls)\\b|progress-bar/i.test(
        clsAndId
      );

    const hasNavButtons =
      isPositionedAtEdge &&
      btnCount >= 2 &&
      (/prev|next|上一页|下一页|全屏|总览|备注|打印|←|→|⛶|‹|›|\\d+\\s*\\/\\s*\\d+/.test(txt) ||
        Array.from(el.querySelectorAll('button')).some((b) =>
          /prev|next|上一页|下一页|全屏|full|dot/i.test(
            (b.id || '') + ' ' + (b.className || '') + ' ' + (b.getAttribute('aria-label') || '')
          )
        ));

    const isFixedEdgeBar =
      cs.position === 'fixed' &&
      rect.height <= 10 &&
      (rect.top <= 10 || rect.bottom >= window.innerHeight - 10);

    if ((hasExplicitNavClass || hasNavButtons || isFixedEdgeBar) && rect.height < window.innerHeight * 0.22) {
      el.setAttribute('data-h2p-ui-chrome', 'true');
      const label =
        el.tagName.toLowerCase() +
        (el.id
          ? '#' + el.id
          : typeof el.className === 'string' && el.className.trim()
          ? '.' + el.className.trim().split(/\\s+/)[0]
          : '');
      stripped.push(label);
      if (hideNow) {
        el.style.setProperty('transition', 'none', 'important');
        el.style.setProperty('opacity', '0', 'important');
        el.style.setProperty('visibility', 'hidden', 'important');
        el.querySelectorAll('*').forEach((ch) => {
          if (ch instanceof HTMLElement) {
            ch.style.setProperty('transition', 'none', 'important');
            ch.style.setProperty('visibility', 'hidden', 'important');
          }
        });
      }
    }
  }
  return Array.from(new Set(stripped));
})
`;

interface SlideStepSnapshot {
  activeIdx: number;
  slidesStateSig: string;
  hash: string;
  visibleSig: string;
}

async function captureStepSnapshot(page: Page): Promise<SlideStepSnapshot> {
  return page.evaluate(
    (helperSrc) => {
      // eslint-disable-next-line no-new-func
      const fn = new Function(`
        ${helperSrc}
        const all = findAllSlideCandidates();
        const active = findActiveSlideElement();
        const slidesStateSig = all
          .map((el, i) => {
            const cs = window.getComputedStyle(el);
            const op = Math.round(parseFloat(cs.opacity || '1') * 10);
            const cls = typeof el.className === 'string' ? el.className.trim() : '';
            return i + ':' + cls + ':' + cs.display + ':' + op;
          })
          .join('|');

        const activeEl = active.el;
        const headingText = Array.from(activeEl.querySelectorAll('h1, h2, h3, h4, p, td, li'))
          .slice(0, 12)
          .map((n) => (n.textContent || '').trim().slice(0, 48))
          .filter(Boolean)
          .join('||');

        return {
          activeIdx: active.idx,
          slidesStateSig,
          hash: location.hash || '',
          visibleSig: active.idx + '::' + headingText,
        };
      `);
      return fn() as SlideStepSnapshot;
    },
    FIND_ACTIVE_SLIDE_HELPER
  );
}

/**
 * Waits for dynamic `requestAnimationFrame` JS counters (e.g., `[data-count]` animating from 0 to 60)
 * on the active slide to finish settling. Adds 0ms overhead on slides without live counters!
 */
export async function waitForDynamicContentToSettle(page: Page): Promise<void> {
  const probe = await page.evaluate(
    (helperSrc) => {
      // eslint-disable-next-line no-new-func
      const fn = new Function(`
        ${helperSrc}
        const activeEl = findActiveSlideElement().el;
        const hasCounters = Boolean(
          activeEl.querySelector('[data-count], [data-target], [data-value], .counter')
        );
        const text = (activeEl.textContent || '').replace(/\\s+/g, ' ').trim();
        return { hasCounters, text };
      `);
      return fn() as { hasCounters: boolean; text: string };
    },
    FIND_ACTIVE_SLIDE_HELPER
  );

  if (!probe.hasCounters) return;

  let prevText = probe.text;
  let stableStreak = 0;
  for (let i = 0; i < 8; i++) {
    await page.waitForTimeout(180);
    const nextText = await page.evaluate(
      (helperSrc) => {
        // eslint-disable-next-line no-new-func
        const fn = new Function(`
          ${helperSrc}
          const activeEl = findActiveSlideElement().el;
          return (activeEl.textContent || '').replace(/\\s+/g, ' ').trim();
        `);
        return fn() as string;
      },
      FIND_ACTIVE_SLIDE_HELPER
    );
    if (nextText === prevText) {
      stableStreak++;
      if (stableStreak >= 2) break;
    } else {
      prevText = nextText;
      stableStreak = 0;
    }
  }
  await page.evaluate(CAPTURE_AND_FAST_FORWARD_ANIMATIONS_SCRIPT);
}

/**
 * Advances an interactive JS presentation by EXACTLY one slide step inside Playwright!
 * Prevents double-stepping during slow CSS transitions by checking DOM class/index/hash/content
 * mutations immediately after fast-forwarding finite transitions.
 */
export async function advanceInteractiveSlideOneStep(page: Page): Promise<void> {
  const handledByFramework = await page.evaluate(() => {
    const w = window as unknown as Record<string, any>;
    if (w.Reveal && typeof w.Reveal.next === 'function') {
      if (typeof w.Reveal.isLastSlide === 'function' && w.Reveal.isLastSlide()) {
        return 'END';
      }
      w.Reveal.next();
      return 'HANDLED';
    }
    const swiperEl = document.querySelector('.swiper') as Record<string, any> | null;
    if (swiperEl?.swiper && typeof swiperEl.swiper.slideNext === 'function') {
      if (swiperEl.swiper.isEnd) return 'END';
      swiperEl.swiper.slideNext(0);
      return 'HANDLED';
    }
    if (typeof w.nextSlide === 'function') {
      w.nextSlide();
      return 'HANDLED';
    }
    return 'NONE';
  });

  if (handledByFramework === 'END') return;

  if (handledByFramework === 'NONE') {
    const before = await captureStepSnapshot(page);
    await page.keyboard.press('ArrowRight');
    // Wait briefly so synchronous keydown handlers add `.active` and browser spawns CSSTransitions,
    // then IMMEDIATELY capture transition keyframes & fast-forward them so exiting slides disappear!
    await page.waitForTimeout(35);
    await page.evaluate(CAPTURE_AND_FAST_FORWARD_ANIMATIONS_SCRIPT);
    await page.waitForTimeout(30);

    const afterKey = await captureStepSnapshot(page);
    const keyChangedSlide =
      afterKey.activeIdx !== before.activeIdx ||
      afterKey.slidesStateSig !== before.slidesStateSig ||
      afterKey.hash !== before.hash ||
      afterKey.visibleSig !== before.visibleSig;

    if (!keyChangedSlide) {
      // Only fall back to clicking an explicit Next button if ArrowRight genuinely did nothing
      await page.evaluate(() => {
        const btns = Array.from(
          document.querySelectorAll('button, a, [role="button"], [onclick]')
        ) as HTMLElement[];
        for (const b of btns) {
          const t = (b.textContent || '').trim();
          const cls = `${b.id || ''} ${typeof b.className === 'string' ? b.className : ''} ${b.getAttribute('aria-label') || ''}`;
          if (
            /^(next|下一页|›|»|→|▶)$/i.test(t) ||
            /\b(next|btn-next|slide-next)\b/i.test(cls)
          ) {
            if (!(b as HTMLButtonElement).disabled) {
              b.click();
              return;
            }
          }
        }
      });
      await page.waitForTimeout(35);
      await page.evaluate(CAPTURE_AND_FAST_FORWARD_ANIMATIONS_SCRIPT);
    }
  } else {
    await page.waitForTimeout(35);
    await page.evaluate(CAPTURE_AND_FAST_FORWARD_ANIMATIONS_SCRIPT);
  }

  // Dispatch window resize so lazy ECharts / Chart.js canvases expand cleanly
  await page.evaluate(() => {
    window.dispatchEvent(new Event('resize'));
  });
  await page.waitForTimeout(50);
  await page.evaluate(CAPTURE_AND_FAST_FORWARD_ANIMATIONS_SCRIPT);
  await waitForDynamicContentToSettle(page);
}

/**
 * Discovers all presentation slides inside an uploaded bundle hosted at `sandboxBaseUrl`.
 */
export async function discoverBundleSlides(
  session: BundleSession,
  sandboxBaseUrl: string,
  overrideEntryHtml?: string,
  viewportWidth = 1920,
  viewportHeight = 1080
): Promise<BundleDiscoveryResult> {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({
      viewport: { width: viewportWidth, height: viewportHeight },
      deviceScaleFactor: 1, // 1x fast crisp thumbnails during discovery; 2x used during PPTX compile!
    });
    const virtualSandboxBaseUrl = await attachSandboxRouteToContext(
      context,
      session,
      process.cwd()
    );
    const effectiveBaseUrl = sandboxBaseUrl.startsWith('http://h2p.local')
      ? virtualSandboxBaseUrl
      : virtualSandboxBaseUrl;
    const page = await context.newPage();
    await page.addInitScript(PAGE_INIT_HOOK_SCRIPT);

    const strippedSet = new Set<string>();
    const discovered: DiscoveredSlidePreview[] = [];

    // Case 1: Multi-HTML Deck (unless user manually picked a specific single HTML file)
    const targetHtmlList =
      overrideEntryHtml
        ? [overrideEntryHtml]
        : session.entryStrategy !== 'single-html' && session.orderedSlideHtmls.length > 1
        ? session.orderedSlideHtmls
        : [session.primaryEntryHtml];

    if (targetHtmlList.length > 1) {
      for (let i = 0; i < targetHtmlList.length; i++) {
        const relHtml = targetHtmlList[i];
        const url = new URL(relHtml, effectiveBaseUrl).href;
        await page.goto(url, { waitUntil: 'networkidle' });
        await page.evaluate(async () => {
          if (document.fonts?.ready) await document.fonts.ready;
        });
        await page.evaluate(CAPTURE_AND_FAST_FORWARD_ANIMATIONS_SCRIPT);
        await waitForDynamicContentToSettle(page);
        const stripped = (await page.evaluate(
          `${DETECT_AND_HIDE_WEB_CHROME_SCRIPT}(true)`
        )) as string[];
        stripped.forEach((s) => strippedSet.add(s));

        const info = await page.evaluate(() => {
          const el =
            (document.querySelector('[data-slide], section.slide, .slide') as HTMLElement | null) ||
            document.body;
          const r = el.getBoundingClientRect();
          const title =
            el.getAttribute('data-slide-title') ||
            el.getAttribute('data-title') ||
            document.querySelector('h1, h2')?.textContent?.trim() ||
            document.title ||
            'Slide';
          return {
            title: title.slice(0, 90),
            w: Math.round(r.width >= 320 ? r.width : 1920),
            h: Math.round(r.height >= 240 ? r.height : 1080),
          };
        });

        const shot = await page.screenshot({ type: 'jpeg', quality: 88 });
        discovered.push({
          slideId: `s_${i + 1}`,
          pageNumber: i + 1,
          title: info.title,
          widthPx: info.w,
          heightPx: info.h,
          mode: 'multi-html',
          entryHtml: relHtml,
          locatorIndex: 0,
          thumbnailDataUrl: `data:image/jpeg;base64,${shot.toString('base64')}`,
          strippedChromeControls: stripped,
        });
      }

      return {
        sessionId: session.sessionId,
        bundleName: session.bundleName,
        activeEntryHtml: session.primaryEntryHtml,
        paginationMode: 'multi-html',
        strippedChromeCount: strippedSet.size,
        strippedChromeSelectors: Array.from(strippedSet),
        slides: discovered,
      };
    }

    // Case 2: Single Entry HTML — inspect whether it's a stacked multi-section page or a JS State Stepper!
    const entryHtml = targetHtmlList[0];
    const entryUrl = new URL(entryHtml, effectiveBaseUrl).href;
    await page.goto(entryUrl, { waitUntil: 'networkidle' });
    await page.evaluate(async () => {
      if (document.fonts?.ready) await document.fonts.ready;
    });
    await page.evaluate(CAPTURE_AND_FAST_FORWARD_ANIMATIONS_SCRIPT);
    await waitForDynamicContentToSettle(page);
    await page.waitForTimeout(40);

    const layoutProbe = await page.evaluate(() => {
      const selectors = [
        '[data-slide]',
        '.reveal .slides > section',
        'section.slide',
        'div.slide',
        '.swiper-slide',
        '.slide',
        'body > section',
        'main > section',
      ];
      let matched: HTMLElement[] = [];
      for (const sel of selectors) {
        const list = Array.from(document.querySelectorAll(sel)).filter(
          (n): n is HTMLElement => n instanceof HTMLElement
        );
        if (list.length > 0) {
          matched = list;
          break;
        }
      }

      const visibleList = matched.filter((el) => {
        const cs = window.getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return (
          cs.display !== 'none' &&
          cs.visibility !== 'hidden' &&
          parseFloat(cs.opacity || '1') > 0.05 &&
          r.width > 200 &&
          r.height > 150
        );
      });

      const w = window as unknown as Record<string, any>;
      const hasJsDeckSignals =
        Boolean(w.Reveal) ||
        Boolean(document.querySelector('.swiper')) ||
        (matched.length >= 2 && visibleList.length === 1) ||
        Boolean(
          document.querySelector(
            '.deck-nav, .slide-nav, .controls, [class*="next"], button[id*="next"]'
          )
        );

      return {
        totalMatched: matched.length,
        visibleCount: visibleList.length,
        hasJsDeckSignals,
      };
    });

    // Subcase 2A: Stacked visible slides (`>= 2` slides simultaneously visible in document flow)
    if (layoutProbe.visibleCount >= 2) {
      const stripped = (await page.evaluate(
        `${DETECT_AND_HIDE_WEB_CHROME_SCRIPT}(true)`
      )) as string[];
      stripped.forEach((s) => strippedSet.add(s));

      const stackMeta = await page.evaluate(() => {
        const selectors = [
          '[data-slide]',
          'section.slide',
          'div.slide',
          '.slide',
          'body > section',
          'main > section',
        ];
        let els: HTMLElement[] = [];
        for (const sel of selectors) {
          const found = Array.from(document.querySelectorAll(sel)).filter(
            (n): n is HTMLElement => n instanceof HTMLElement
          );
          if (found.length >= 2) {
            els = found;
            break;
          }
        }
        return els.map((el, idx) => {
          el.setAttribute('data-h2p-disc-idx', String(idx));
          const r = el.getBoundingClientRect();
          const title =
            el.getAttribute('data-slide-title') ||
            el.getAttribute('data-title') ||
            el.querySelector('h1, h2, h3')?.textContent?.trim() ||
            `Slide ${idx + 1}`;
          return {
            idx,
            title: title.slice(0, 90),
            w: Math.round(r.width >= 320 ? r.width : 1920),
            h: Math.round(r.height >= 240 ? r.height : 1080),
          };
        });
      });

      for (const sm of stackMeta) {
        const handle = await page.$(`[data-h2p-disc-idx="${sm.idx}"]`);
        if (!handle) continue;
        const shot = await handle.screenshot({ type: 'jpeg', quality: 88 });
        discovered.push({
          slideId: `s_${sm.idx + 1}`,
          pageNumber: sm.idx + 1,
          title: sm.title,
          widthPx: sm.w,
          heightPx: sm.h,
          mode: 'section-stack',
          entryHtml,
          locatorIndex: sm.idx,
          thumbnailDataUrl: `data:image/jpeg;base64,${shot.toString('base64')}`,
          strippedChromeControls: stripped,
        });
      }

      return {
        sessionId: session.sessionId,
        bundleName: session.bundleName,
        activeEntryHtml: entryHtml,
        paginationMode: 'section-stack',
        strippedChromeCount: strippedSet.size,
        strippedChromeSelectors: Array.from(strippedSet),
        slides: discovered,
      };
    }

    // Subcase 2B: Interactive JS State-Machine / Keyboard-Paginated Deck (or Single Slide)
    const seenSignatures = new Set<string>();
    const MAX_STEPS = 60;

    for (let step = 0; step < MAX_STEPS; step++) {
      if (step > 0) {
        // Temporarily unhide web chrome buttons so clicking Next works if needed, then re-hide for screenshot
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

      const snap = await captureStepSnapshot(page);
      const dedupKey = `${snap.activeIdx}|${snap.visibleSig}`;
      if (seenSignatures.has(dedupKey)) {
        break;
      }
      seenSignatures.add(dedupKey);

      const stripped = (await page.evaluate(
        `${DETECT_AND_HIDE_WEB_CHROME_SCRIPT}(true)`
      )) as string[];
      stripped.forEach((s) => strippedSet.add(s));

      const stepInfo = await page.evaluate(
        ({ stepIdx, helperSrc }) => {
          // eslint-disable-next-line no-new-func
          const fn = new Function(
            'stepIdx',
            `
            ${helperSrc}
            const active = findActiveSlideElement();
            const activeEl = active.el;
            const r = activeEl.getBoundingClientRect();
            const rawHeading = activeEl.querySelector('h1, h2, h3');
            let headingText = '';
            if (rawHeading) {
              headingText = Array.from(rawHeading.childNodes)
                .map((n) => (n.textContent || '').trim())
                .filter(Boolean)
                .join(' ');
            }
            const title =
              activeEl.getAttribute('data-slide-title') ||
              activeEl.getAttribute('data-title') ||
              headingText ||
              ('Slide ' + (stepIdx + 1));
            return {
              title: title.slice(0, 90),
              w: Math.round(r.width >= 320 ? r.width : 1920),
              h: Math.round(r.height >= 240 ? r.height : 1080),
              clip: {
                x: Math.max(0, Math.floor(r.left)),
                y: Math.max(0, Math.floor(r.top)),
                width: Math.min(window.innerWidth, Math.ceil(r.width)),
                height: Math.min(window.innerHeight, Math.ceil(r.height)),
              },
            };
          `
          );
          return fn(stepIdx) as {
            title: string;
            w: number;
            h: number;
            clip: { x: number; y: number; width: number; height: number };
          };
        },
        { stepIdx: step, helperSrc: FIND_ACTIVE_SLIDE_HELPER }
      );

      const validClip =
        stepInfo.clip.width >= 320 &&
        stepInfo.clip.height >= 240 &&
        stepInfo.clip.x + stepInfo.clip.width <= viewportWidth + 2 &&
        stepInfo.clip.y + stepInfo.clip.height <= viewportHeight + 2;

      const shot = await page.screenshot({
        type: 'jpeg',
        quality: 78,
        clip: validClip ? stepInfo.clip : undefined,
      });

      discovered.push({
        slideId: `s_${step + 1}`,
        pageNumber: step + 1,
        title: stepInfo.title,
        widthPx: stepInfo.w,
        heightPx: stepInfo.h,
        mode: 'js-state-stepper',
        entryHtml,
        locatorIndex: step,
        thumbnailDataUrl: `data:image/jpeg;base64,${shot.toString('base64')}`,
        strippedChromeControls: stripped,
      });

      if (!layoutProbe.hasJsDeckSignals && step === 0) {
        break;
      }
    }

    const finalMode: PaginationMode =
      discovered.length > 1 ? 'js-state-stepper' : 'single-page';
    for (const d of discovered) d.mode = finalMode;

    return {
      sessionId: session.sessionId,
      bundleName: session.bundleName,
      activeEntryHtml: entryHtml,
      paginationMode: finalMode,
      strippedChromeCount: strippedSet.size,
      strippedChromeSelectors: Array.from(strippedSet),
      slides: discovered,
    };
  } finally {
    await browser.close();
  }
}
