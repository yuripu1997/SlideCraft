/**
 * Browser-side initialization script injected via `page.addInitScript` BEFORE page scripts execute.
 * Captures ECharts / Chart.js options even when chart instances are hidden inside module closures.
 */
export const PAGE_INIT_HOOK_SCRIPT = `
(() => {
  window.__HTML2PPT_CHARTS__ = new WeakMap();

  function wrapEcharts(ec) {
    if (!ec || ec.__html2ppt_wrapped__) return ec;
    const origInit = ec.init;
    if (typeof origInit === 'function') {
      ec.init = function(dom, ...rest) {
        const instance = origInit.apply(this, [dom, ...rest]);
        if (instance && typeof instance.setOption === 'function' && dom) {
          const origSetOption = instance.setOption;
          instance.setOption = function(opt, ...optRest) {
            try {
              const prev = dom.__html2ppt_chart_opt__ || {};
              dom.__html2ppt_chart_opt__ = Object.assign({}, prev, JSON.parse(JSON.stringify(opt)));
            } catch (_) {
              dom.__html2ppt_chart_opt__ = opt;
            }
            return origSetOption.apply(this, [opt, ...optRest]);
          };
        }
        return instance;
      };
    }
    ec.__html2ppt_wrapped__ = true;
    return ec;
  }

  let _echarts = window.echarts;
  Object.defineProperty(window, 'echarts', {
    configurable: true,
    enumerable: true,
    get() { return _echarts; },
    set(val) { _echarts = wrapEcharts(val); }
  });

  let _Chart = window.Chart;
  Object.defineProperty(window, 'Chart', {
    configurable: true,
    enumerable: true,
    get() { return _Chart; },
    set(Val) {
      if (typeof Val === 'function' && !Val.__html2ppt_wrapped__) {
        const ProxyChart = new Proxy(Val, {
          construct(target, args, newTarget) {
            const instance = Reflect.construct(target, args, newTarget);
            try {
              const ctxOrEl = args[0];
              const canvas = ctxOrEl && ctxOrEl.canvas ? ctxOrEl.canvas : ctxOrEl;
              if (canvas && args[1]) {
                canvas.__html2ppt_chartjs_cfg__ = JSON.parse(JSON.stringify(args[1]));
              }
            } catch (_) {}
            return instance;
          }
        });
        ProxyChart.__html2ppt_wrapped__ = true;
        _Chart = ProxyChart;
      } else {
        _Chart = Val;
      }
    }
  });
})();
`;

/**
 * Browser-side routine executed immediately after page load or slide transition:
 * 1. Captures BOTH CSS `@keyframes` (`CSSAnimation`) AND CSS `transition` (`CSSTransition`)
 *    entrance animations (merging concurrent `opacity` + `transform` transitions on the same
 *    element, detecting `width: 0 -> W` bar wipes, and ignoring infinite ambient loops / exits).
 * 2. Fast-forwards every finite animation/transition (`anim.finish()`) so exiting slides snap to
 *    `opacity: 0` immediately and entering slides/bars settle at their exact steady-state geometry,
 *    while pausing infinite ambient loops cleanly instead of throwing `InvalidStateError`.
 * 3. Supports declarative `data-anim` attributes and initial-slide stagger reveal classes (`.rv` / `--i`).
 */
export const CAPTURE_AND_FAST_FORWARD_ANIMATIONS_SCRIPT = `
(() => {
  function parseTransformValues(transformStr) {
    if (!transformStr || transformStr === 'none') return { tx: 0, ty: 0, sx: 1, sy: 1 };
    const translateYMatch = transformStr.match(/translateY\\(\\s*([-\\d.]+)px\\s*\\)/i);
    const translateXMatch = transformStr.match(/translateX\\(\\s*([-\\d.]+)px\\s*\\)/i);
    const scaleMatch = transformStr.match(/scale\\(\\s*([-\\d.]+)/i);
    if (translateYMatch || translateXMatch || scaleMatch) {
      return {
        tx: translateXMatch ? parseFloat(translateXMatch[1]) : 0,
        ty: translateYMatch ? parseFloat(translateYMatch[1]) : 0,
        sx: scaleMatch ? parseFloat(scaleMatch[1]) : 1,
        sy: scaleMatch ? parseFloat(scaleMatch[1]) : 1,
      };
    }
    const matrixMatch = transformStr.match(/^matrix\\(([^)]+)\\)/);
    if (matrixMatch) {
      const nums = matrixMatch[1].split(',').map((v) => parseFloat(v.trim()));
      if (nums.length >= 6) {
        return { sx: nums[0], sy: nums[3], tx: nums[4], ty: nums[5] };
      }
    }
    return { tx: 0, ty: 0, sx: 1, sy: 1 };
  }

  function isSlideRootElement(el) {
    return (
      el.matches('[data-slide], section.slide, div.slide, .slide, .swiper-slide') ||
      el.classList.contains('slide')
    );
  }

  function mergeTargetAnim(target, candidate) {
    const prev = target.__html2ppt_anim__;
    if (!prev) {
      target.__html2ppt_anim__ = candidate;
      return;
    }
    // Prefer richer motion (fly / zoom / wipe) over plain fade when opacity + transform transitions fire together
    const rank = { fade: 1, wipe: 2, zoom: 3, fly: 4 };
    const prevRank = rank[prev.effect] || 1;
    const nextRank = rank[candidate.effect] || 1;
    if (nextRank > prevRank) {
      target.__html2ppt_anim__ = {
        effect: candidate.effect,
        direction: candidate.direction || prev.direction,
        durationMs: Math.max(prev.durationMs, candidate.durationMs),
        delayMs: Math.min(prev.delayMs, candidate.delayMs),
      };
    } else if (nextRank === prevRank) {
      target.__html2ppt_anim__ = {
        ...prev,
        durationMs: Math.max(prev.durationMs, candidate.durationMs),
        delayMs: Math.min(prev.delayMs, candidate.delayMs),
      };
    }
  }

  const anims = document.getAnimations ? document.getAnimations({ subtree: true }) : [];
  for (const anim of anims) {
    try {
      const effect = anim.effect;
      const target = effect && effect.target;
      const timing = effect && (effect.getComputedTiming ? effect.getComputedTiming() : effect.getTiming());
      const iterations = timing ? timing.iterations : 1;
      const endTime = timing ? timing.endTime : 0;
      const isInfinite = iterations === Infinity || !Number.isFinite(endTime);

      if (isInfinite) {
        // Never call finish() on infinite ambient loops (gridflow, blink, float, dash) — pause cleanly!
        try { anim.pause(); } catch (_) {}
        continue;
      }

      if (!target || !(target instanceof HTMLElement)) {
        try { anim.finish(); } catch (_) {}
        continue;
      }

      const keyframes = effect.getKeyframes ? effect.getKeyframes() : [];
      const rawDur = timing && typeof timing.duration === 'number' && timing.duration > 0 ? timing.duration : 600;
      const rawDelay = timing && typeof timing.delay === 'number' && timing.delay > 0 ? timing.delay : 0;
      const transProp = typeof anim.transitionProperty === 'string' ? anim.transitionProperty.toLowerCase() : '';

      // Skip slide-root transition itself (handled as slide-level <p:transition>) and skip UI chrome
      const skipRecord =
        isSlideRootElement(target) ||
        target.getAttribute('data-h2p-ui-chrome') === 'true' ||
        Boolean(target.closest('[data-h2p-ui-chrome="true"]'));

      if (!skipRecord && keyframes.length >= 2) {
        const startKf = keyframes[0];
        const endKf = keyframes[keyframes.length - 1];

        const startOpacity = startKf.opacity !== undefined ? parseFloat(String(startKf.opacity)) : NaN;
        const endOpacity = endKf.opacity !== undefined ? parseFloat(String(endKf.opacity)) : NaN;

        // Ignore exit animations (fading out to opacity ~ 0)
        const isExitAnim = !Number.isNaN(endOpacity) && endOpacity < 0.05;

        if (!isExitAnim) {
          if (transProp === 'width' || (startKf.width !== undefined && endKf.width !== undefined && !startKf.transform && Number.isNaN(startOpacity))) {
            const startW = parseFloat(String(startKf.width || '0'));
            const endW = parseFloat(String(endKf.width || '0'));
            if (startW <= 2 && endW > 4) {
              mergeTargetAnim(target, {
                effect: 'wipe',
                direction: 'fromLeft',
                durationMs: Math.round(rawDur),
                delayMs: Math.round(rawDelay),
              });
            }
          } else {
            const startTransform = String(startKf.transform || 'none');
            const endTransform = String(endKf.transform || 'none');
            const startT = parseTransformValues(startTransform);
            const endT = parseTransformValues(endTransform);
            const dtx = startT.tx - endT.tx;
            const dty = startT.ty - endT.ty;
            const dsx = Math.abs(startT.sx - endT.sx);

            const hasOpacityFadeIn = !Number.isNaN(startOpacity) && startOpacity < 0.5 && (Number.isNaN(endOpacity) || endOpacity >= 0.8);
            const hasMotion = Math.abs(dtx) >= 8 || Math.abs(dty) >= 8 || dsx >= 0.08;

            if (hasMotion || hasOpacityFadeIn) {
              let mappedEffect = 'fade';
              let direction = undefined;

              if (dsx >= 0.1 && Math.abs(dtx) < 10 && Math.abs(dty) < 10) {
                mappedEffect = 'zoom';
              } else if (Math.abs(dtx) >= 8 || Math.abs(dty) >= 8) {
                mappedEffect = 'fly';
                if (Math.abs(dty) >= Math.abs(dtx)) {
                  direction = dty > 0 ? 'fromBottom' : 'fromTop';
                } else {
                  direction = dtx > 0 ? 'fromRight' : 'fromLeft';
                }
              }

              mergeTargetAnim(target, {
                effect: mappedEffect,
                direction,
                durationMs: Math.round(rawDur),
                delayMs: Math.round(rawDelay),
              });
            }
          }
        }
      }

      anim.finish();
    } catch (_) {
      try { anim.cancel(); } catch (_) {}
    }
  }

  // Detect declarative CSS stagger reveals on initial active slide (e.g., .rv or style="--i:N" inside a deck that uses reveal transitions)
  const hasRevealSystem = Boolean(document.querySelector('.rv, [data-reveal], [data-anim]'));
  if (hasRevealSystem) {
    const activeSlide =
      document.querySelector('section.slide.active, .slide.active, [data-slide].active, .slide.present') ||
      document.body;
    if (activeSlide instanceof HTMLElement) {
      activeSlide.querySelectorAll('.rv, [style*="--i"]').forEach((node) => {
        if (!(node instanceof HTMLElement) || node.__html2ppt_anim__) return;
        const cs = window.getComputedStyle(node);
        if (cs.display === 'none' || cs.visibility === 'hidden') return;
        const rawIdx = node.style.getPropertyValue('--i').trim() || cs.getPropertyValue('--i').trim();
        const staggerIdx = parseInt(rawIdx || '0', 10);
        const rawDelaySec = parseFloat(cs.transitionDelay || '0');
        const delayMs =
          !Number.isNaN(rawDelaySec) && rawDelaySec > 0
            ? Math.round(rawDelaySec * 1000)
            : Number.isFinite(staggerIdx)
            ? Math.max(0, staggerIdx * 85 + 120)
            : 120;
        const rawDurSec = parseFloat(cs.transitionDuration || '0');
        const durationMs =
          !Number.isNaN(rawDurSec) && rawDurSec > 0.05
            ? Math.round(rawDurSec * 1000)
            : 650;
        node.__html2ppt_anim__ = {
          effect: 'fly',
          direction: 'fromBottom',
          durationMs,
          delayMs,
        };
      });
    }
  }

  // Also support declarative data-anim="fade|fly-up|fly-left|zoom|wipe" attributes from AI Slide Spec
  document.querySelectorAll('[data-anim]').forEach((el) => {
    if (!(el instanceof HTMLElement) || el.__html2ppt_anim__) return;
    const raw = (el.getAttribute('data-anim') || 'fade').toLowerCase();
    const delayMs = parseInt(el.getAttribute('data-anim-delay') || '0', 10) || 0;
    const durationMs = parseInt(el.getAttribute('data-anim-duration') || '600', 10) || 600;
    let effect = 'fade';
    let direction = undefined;
    if (raw.startsWith('fly')) {
      effect = 'fly';
      if (raw.includes('down')) direction = 'fromTop';
      else if (raw.includes('left')) direction = 'fromRight';
      else if (raw.includes('right')) direction = 'fromLeft';
      else direction = 'fromBottom';
    } else if (raw === 'zoom') {
      effect = 'zoom';
    } else if (raw.startsWith('wipe')) {
      effect = 'wipe';
      direction = raw.includes('right') ? 'fromLeft' : 'fromBottom';
    }
    el.__html2ppt_anim__ = { effect, direction, durationMs, delayMs };
  });
})();
`;
