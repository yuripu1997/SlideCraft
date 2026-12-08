import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import {
  ensureSandboxBaseUrl,
  getCachedSandboxBaseUrl,
  isTauriDesktop,
} from '../../../../api/tauriRuntime';
import type { CanvasViewMode } from '../../../../hooks/useWorkspaceController';
import { useI18n } from '../../../../i18n/LocaleContext';
import type {
  DiscoveredSlidePreview,
  ElementOverrideMode,
  InspectorElement,
  InspectorSlide,
} from '../../../../types/domain';
import { SegmentedControl } from '../../../ui/SegmentedControl/SegmentedControl';
import styles from './SlideCanvas.module.css';

interface SlideCanvasProps {
  sessionId: string;
  slide: DiscoveredSlidePreview;
  slidePosition: number;
  totalSlides: number;
  isSlideChecked: boolean;
  canvasMode: CanvasViewMode;
  onSwitchMode: (mode: CanvasViewMode) => void;
  inspectorSlide: InspectorSlide | null;
  isProbingElements: boolean;
  elementOverrides: Record<string, ElementOverrideMode>;
  onApplyOverride: (targetKey: string, mode: ElementOverrideMode) => void;
}

function findSlideElementsInDoc(doc: Document): HTMLElement[] {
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
  for (const sel of selectors) {
    // IMPORTANT: Never use `el instanceof HTMLElement` across iframe realms — parent HTMLElement !== iframe HTMLElement!
    const found = Array.from(doc.querySelectorAll(sel)).filter(
      (el): el is HTMLElement => el.nodeType === 1
    );
    if (found.length > 0) return found;
  }
  return [];
}

function detectActiveIndexInDoc(win: Window, doc: Document): number {
  const slides = findSlideElementsInDoc(doc);
  if (slides.length === 0) return 0;

  // 1. Prefer explicit active marker without exit class
  const explicitIdx = slides.findIndex(
    (el) =>
      (el.classList.contains('active') ||
        el.classList.contains('present') ||
        el.classList.contains('current') ||
        el.classList.contains('swiper-slide-active') ||
        el.getAttribute('aria-current') === 'page' ||
        el.getAttribute('data-active') === 'true') &&
      !el.classList.contains('exit') &&
      !el.classList.contains('leaving')
  );
  if (explicitIdx >= 0) return explicitIdx;

  // 2. Fallback to highest visible opacity slide
  let bestIdx = 0;
  let bestOp = -1;
  slides.forEach((el, idx) => {
    const cs = win.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return;
    const op = parseFloat(cs.opacity || '1');
    if (!Number.isNaN(op) && op > bestOp) {
      bestOp = op;
      bestIdx = idx;
    }
  });
  return bestIdx;
}

function dispatchNavKey(
  win: Window & Record<string, any>,
  doc: Document,
  key: 'ArrowRight' | 'ArrowLeft'
) {
  const code = key;
  const keyCode = key === 'ArrowRight' ? 39 : 37;
  const KeyEventCtor = win.KeyboardEvent || KeyboardEvent;
  // Dispatch ONCE on body/documentElement with `bubbles: true` so it naturally bubbles
  // body -> document -> window exactly once (never firing window listeners twice!)
  const target: EventTarget = doc.body || doc.documentElement || doc;
  target.dispatchEvent(
    new KeyEventCtor('keydown', {
      key,
      code,
      keyCode,
      which: keyCode,
      bubbles: true,
      cancelable: true,
    })
  );
}

function clickNavButton(doc: Document, direction: 'next' | 'prev'): boolean {
  const btns = Array.from(
    doc.querySelectorAll('button, a, [role="button"], [onclick]')
  ) as HTMLElement[];
  const textRe =
    direction === 'next' ? /^(next|下一页|›|»|→|▶)$/i : /^(prev|previous|上一页|‹|«|←|◀)$/i;
  const clsRe =
    direction === 'next' ? /\b(next|btn-next|slide-next)\b/i : /\b(prev|btn-prev|slide-prev)\b/i;

  for (const b of btns) {
    const t = (b.textContent || '').trim();
    const cls = `${b.id || ''} ${typeof b.className === 'string' ? b.className : ''} ${b.getAttribute('aria-label') || ''}`;
    if (textRe.test(t) || clsRe.test(cls)) {
      if (!(b as HTMLButtonElement).disabled) {
        b.click();
        return true;
      }
    }
  }
  return false;
}

export const SlideCanvas: React.FC<SlideCanvasProps> = ({
  sessionId,
  slide,
  slidePosition,
  totalSlides,
  isSlideChecked,
  canvasMode,
  onSwitchMode,
  inspectorSlide,
  isProbingElements,
  elementOverrides,
  onApplyOverride,
}) => {
  const { t } = useI18n();
  const modeOptions: Array<{ value: CanvasViewMode; label: string }> = [
    { value: 'preview', label: t.canvas.modePreview },
    { value: 'inspect', label: t.canvas.modeInspect },
    { value: 'live', label: t.canvas.modeLive },
  ];
  const overrideOptions: Array<{ mode: ElementOverrideMode; label: string }> = [
    { mode: 'auto', label: t.canvas.overrideAuto },
    { mode: 'force-raster', label: t.canvas.overrideRaster },
    { mode: 'exclude', label: t.canvas.overrideExclude },
  ];
  const formatElementKind = (kind: string): string => {
    switch (kind) {
      case 'text':
        return t.canvas.kind.text;
      case 'hybrid-shell':
        return t.canvas.kind.hybridShell;
      case 'chart':
        return t.canvas.kind.chart;
      case 'math':
        return t.canvas.kind.math;
      case 'table':
        return t.canvas.kind.table;
      case 'svg':
        return t.canvas.kind.svg;
      default:
        return t.canvas.kind.default;
    }
  };

  const frameRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const iframeLoadedUrlRef = useRef<string | null>(null);
  const syncTokenRef = useRef(0);
  const [iframeScale, setIframeScale] = useState(0.5);
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [sandboxOrigin, setSandboxOrigin] = useState<string>(() => getCachedSandboxBaseUrl());

  useEffect(() => {
    if (isTauriDesktop() && !sandboxOrigin) {
      ensureSandboxBaseUrl()
        .then((origin) => {
          if (origin) setSandboxOrigin(origin);
        })
        .catch(() => {});
    }
  }, [sandboxOrigin]);

  useEffect(() => {
    setSelectedElementId(null);
  }, [slide.slideId, canvasMode]);

  useEffect(() => {
    const el = frameRef.current;
    if (!el) return;
    const updateScale = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0) {
        setIframeScale(rect.width / (slide.widthPx || 1920));
      }
    };
    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(el);
    return () => observer.disconnect();
  }, [slide.widthPx]);

  const widthPx = inspectorSlide?.widthPx || slide.widthPx || 1920;
  const heightPx = inspectorSlide?.heightPx || slide.heightPx || 1080;
  const previewSrc =
    inspectorSlide?.referenceScreenshotDataUrl || slide.thumbnailDataUrl;
  const liveUrl = isTauriDesktop()
    ? `${sandboxOrigin}/sandbox/${sessionId}/${slide.entryHtml}?__sc_preview=1`
    : `/sandbox/${sessionId}/${slide.entryHtml}`;

  const syncIframeToSlide = useCallback(
    async (targetMode: DiscoveredSlidePreview['mode'], targetIdx: number) => {
      const iframe = iframeRef.current;
      if (!iframe) return;
      const myToken = ++syncTokenRef.current;

      // Cross-origin Tauri WebView (`tauri://localhost` -> `http://127.0.0.1:<port>`) uses
      // the injected `?__sc_preview=1` postMessage bridge so multi-slide sync never hits CORS!
      if (isTauriDesktop()) {
        try {
          iframe.contentWindow?.postMessage(
            { type: 'slidecraft:sync-slide', mode: targetMode, targetIdx },
            '*'
          );
        } catch {
          // ignore
        }
        return;
      }

      try {
        const win = iframe.contentWindow as (Window & Record<string, any>) | null;
        const doc = iframe.contentDocument;
        if (!win || !doc) return;

        const EventCtor = win.Event || Event;
        const dispatchResize = () => {
          try {
            win.dispatchEvent(new EventCtor('resize'));
          } catch {
            // ignore
          }
        };

        if (targetMode === 'multi-html' || targetMode === 'single-page') {
          dispatchResize();
          return;
        }

        if (targetMode === 'section-stack') {
          const slides = findSlideElementsInDoc(doc);
          const targetEl = slides[targetIdx];
          if (targetEl) {
            targetEl.scrollIntoView({ behavior: 'auto', block: 'start' });
          }
          dispatchResize();
          return;
        }

        // JS State-Machine / Keyboard-Paginated Deck
        // 1. Direct framework APIs if exposed
        if (win.Reveal && typeof win.Reveal.slide === 'function') {
          win.Reveal.slide(targetIdx);
          dispatchResize();
          return;
        }
        const swiperEl = doc.querySelector('.swiper') as Record<string, any> | null;
        if (swiperEl?.swiper && typeof swiperEl.swiper.slideTo === 'function') {
          swiperEl.swiper.slideTo(targetIdx, 0);
          dispatchResize();
          return;
        }

        // 2. Direct pagination dot buttons if exact count matches (cross-realm safe: nodeType === 1)
        const dots = Array.from(doc.querySelectorAll('.dots button, .dot, [data-slide-to]')).filter(
          (el): el is HTMLElement => el.nodeType === 1
        );
        const totalSlideEls = findSlideElementsInDoc(doc).length;
        if (dots.length === totalSlideEls && dots[targetIdx]) {
          dots[targetIdx].click();
          dispatchResize();
          return;
        }

        // 3. Universal step delta via single-bubble ArrowRight / ArrowLeft (with Next/Prev button fallback)
        const maxIterations = Math.min(60, Math.max(totalSlideEls, targetIdx) + 4);
        let stalledRetries = 0;
        for (let iter = 0; iter < maxIterations; iter++) {
          if (syncTokenRef.current !== myToken) return;
          const currentIdx = detectActiveIndexInDoc(win, doc);
          if (currentIdx === targetIdx) break;

          const dir = currentIdx < targetIdx ? 'next' : 'prev';
          dispatchNavKey(win, doc, dir === 'next' ? 'ArrowRight' : 'ArrowLeft');
          await new Promise((r) => setTimeout(r, 35));
          if (syncTokenRef.current !== myToken) return;

          const afterKeyIdx = detectActiveIndexInDoc(win, doc);
          if (afterKeyIdx !== currentIdx) {
            stalledRetries = 0;
            continue;
          }

          // Only try button click when keydown did not move the deck
          const clicked = clickNavButton(doc, dir);
          if (clicked) {
            await new Promise((r) => setTimeout(r, 35));
            if (syncTokenRef.current !== myToken) return;
            const afterClickIdx = detectActiveIndexInDoc(win, doc);
            if (afterClickIdx !== currentIdx) {
              stalledRetries = 0;
              continue;
            }
          }

          // Allow one brief cooldown retry for decks with JS transition locks (e.g. 300-500ms lock)
          if (stalledRetries < 2) {
            stalledRetries++;
            await new Promise((r) => setTimeout(r, 260));
            continue;
          }
          break;
        }
        dispatchResize();
      } catch {
        // Ignore cross-origin or disposed iframe errors cleanly
      }
    },
    []
  );

  // Sync iframe whenever the selected slide changes while already in live mode
  useEffect(() => {
    if (canvasMode !== 'live') {
      iframeLoadedUrlRef.current = null;
      return;
    }
    if (iframeLoadedUrlRef.current === liveUrl) {
      void syncIframeToSlide(slide.mode, slide.locatorIndex);
    }
  }, [canvasMode, liveUrl, slide.mode, slide.locatorIndex, syncIframeToSlide]);

  const handleIframeLoad = () => {
    iframeLoadedUrlRef.current = liveUrl;
    // Allow brief window for inline scripts / DOMContentLoaded listeners to attach
    window.setTimeout(() => {
      void syncIframeToSlide(slide.mode, slide.locatorIndex);
    }, 100);
  };

  const selectedElement: InspectorElement | null =
    canvasMode === 'inspect' && inspectorSlide && selectedElementId
      ? inspectorSlide.elements.find((e) => e.id === selectedElementId) || null
      : null;

  const getPopoverAnchorStyle = (el: InspectorElement): React.CSSProperties => {
    const leftPct = Math.min(68, Math.max(2, (el.rect.x / widthPx) * 100));
    const topPct = (el.rect.y / heightPx) * 100;
    const bottomPct = ((el.rect.y + el.rect.height) / heightPx) * 100;
    if (topPct > 28) {
      return {
        left: `${leftPct}%`,
        bottom: `${Math.max(4, 100 - topPct + 1.5)}%`,
      };
    }
    return {
      left: `${leftPct}%`,
      top: `${Math.min(78, bottomPct + 1.5)}%`,
    };
  };

  return (
    <section className={styles.stageRoot}>
      <div className={styles.toolbar}>
        <SegmentedControl
          options={modeOptions}
          value={canvasMode}
          onChange={onSwitchMode}
        />
        <span className={styles.pageMeta}>
          {t.canvas.pageMeta(
            String(slidePosition).padStart(2, '0'),
            String(totalSlides).padStart(2, '0'),
            widthPx,
            heightPx
          )}
        </span>
      </div>

      <div
        className={styles.canvasArea}
        onClick={() => {
          if (selectedElementId) setSelectedElementId(null);
        }}
      >
        <div ref={frameRef} className={styles.slideFrameWrap}>
          {canvasMode === 'live' ? (
            <div className={styles.iframeViewport}>
              <iframe
                key={liveUrl}
                ref={iframeRef}
                title={slide.title || t.canvas.liveIframeTitle}
                src={liveUrl}
                sandbox="allow-scripts allow-same-origin"
                onLoad={handleIframeLoad}
                className={styles.liveIframe}
                style={{
                  width: `${widthPx}px`,
                  height: `${heightPx}px`,
                  transform: `scale(${iframeScale})`,
                }}
              />
            </div>
          ) : (
            <img
              src={previewSrc}
              alt={slide.title || t.canvas.previewImgAlt}
              className={styles.slideImage}
            />
          )}

          {canvasMode === 'inspect' && (
            <div className={styles.inspectLayer}>
              {!isSlideChecked && (
                <div className={styles.noticeBanner}>
                  {t.canvas.uncheckedNotice}
                </div>
              )}

              {isSlideChecked && isProbingElements && !inspectorSlide && (
                <div className={styles.noticeBanner}>
                  <Loader2 size={14} className={styles.spinner} />
                  <span>{t.canvas.probingNotice}</span>
                </div>
              )}

              {isSlideChecked &&
                inspectorSlide &&
                inspectorSlide.elements.map((el) => {
                  const targetKey = `${inspectorSlide.index}:${el.id}`;
                  const mode: ElementOverrideMode =
                    elementOverrides[targetKey] || 'auto';
                  const isSelected = el.id === selectedElementId;

                  const boxClasses = [
                    styles.elementBox,
                    isSelected ? styles.elementBoxSelected : '',
                    mode === 'force-raster' ? styles.elementBoxRaster : '',
                    mode === 'exclude' ? styles.elementBoxExcluded : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  return (
                    <button
                      key={el.id}
                      type="button"
                      className={boxClasses}
                      title={`${formatElementKind(el.kind)}: ${el.summary}`}
                      style={{
                        left: `${(el.rect.x / widthPx) * 100}%`,
                        top: `${(el.rect.y / heightPx) * 100}%`,
                        width: `${Math.max(1.2, (el.rect.width / widthPx) * 100)}%`,
                        height: `${Math.max(1.8, (el.rect.height / heightPx) * 100)}%`,
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedElementId(el.id);
                      }}
                    >
                      {mode === 'force-raster' && (
                        <span className={styles.overridePill}>{t.canvas.pillRaster}</span>
                      )}
                      {mode === 'exclude' && (
                        <span
                          className={`${styles.overridePill} ${styles.overridePillDanger}`}
                        >
                          {t.canvas.pillExcluded}
                        </span>
                      )}
                    </button>
                  );
                })}

              {isSlideChecked && inspectorSlide && selectedElement && (
                <div
                  className={styles.contextualPopover}
                  style={getPopoverAnchorStyle(selectedElement)}
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className={styles.popoverHeader}>
                    <div className={styles.popoverMeta}>
                      <div className={styles.popoverKind}>
                        {formatElementKind(selectedElement.kind)}
                      </div>
                      <div
                        className={styles.popoverSummary}
                        title={selectedElement.summary}
                      >
                        {selectedElement.summary || t.canvas.selectedElementFallback}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={styles.closeBtn}
                      aria-label={t.canvas.closePopoverAria}
                      onClick={() => setSelectedElementId(null)}
                    >
                      <X size={13} />
                    </button>
                  </div>

                  <div className={styles.optionList}>
                    {overrideOptions.map((opt) => {
                      const targetKey = `${inspectorSlide.index}:${selectedElement.id}`;
                      const currentMode: ElementOverrideMode =
                        elementOverrides[targetKey] || 'auto';
                      const active = currentMode === opt.mode;

                      return (
                        <button
                          key={opt.mode}
                          type="button"
                          className={`${styles.optionBtn} ${
                            active ? styles.optionBtnActive : ''
                          }`}
                          onClick={() => {
                            onApplyOverride(targetKey, opt.mode);
                            setSelectedElementId(null);
                          }}
                        >
                          <span>{opt.label}</span>
                          {active && <span className={styles.optionDot} />}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        <div className={styles.footerHint}>
          {canvasMode === 'preview' && t.canvas.footerPreview}
          {canvasMode === 'inspect' && t.canvas.footerInspect}
          {canvasMode === 'live' && t.canvas.footerLive}
        </div>
      </div>
    </section>
  );
};
