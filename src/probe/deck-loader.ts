import { ElementHandle, Page } from 'playwright';

export interface DetectedSlideTarget {
  index: number;
  title: string;
  widthPx: number;
  heightPx: number;
  transition: 'none' | 'morph' | 'fade' | 'push';
  handle: ElementHandle<HTMLElement>;
}

/**
 * Identifies all slide root containers inside an HTML document.
 * Supports:
 * - `[data-slide]`, `section.slide`, `.slide`
 * - Reveal.js `.reveal .slides > section`
 * - Multi-section full-screen decks (`body > section`, `main > section`)
 * - Single-slide full-page HTML fallback (`body`)
 */
export async function detectSlidesInPage(
  page: Page,
  defaultWidth = 1920,
  defaultHeight = 1080
): Promise<DetectedSlideTarget[]> {
  // Tag slide candidates with sequential `[data-h2p-slide-idx]` inside the DOM
  const metadata = await page.evaluate(
    ({ defW, defH }) => {
      const candidateSelectors = [
        '[data-slide]',
        '.reveal .slides > section',
        'section.slide',
        'div.slide',
        '.swiper-slide',
        'body > section',
        'main > section',
      ];

      let elements: HTMLElement[] = [];
      for (const sel of candidateSelectors) {
        const found = Array.from(document.querySelectorAll(sel)).filter(
          (el): el is HTMLElement => el instanceof HTMLElement
        );
        if (found.length > 0) {
          elements = found;
          break;
        }
      }

      if (elements.length === 0) {
        elements = [document.body];
      }

      // Ensure stacked slides are all visible for measurement (e.g. Reveal.js hides inactive slides)
      return elements.map((el, idx) => {
        el.setAttribute('data-h2p-slide-idx', String(idx));
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none') {
          el.style.display = 'block';
        }
        if (cs.visibility === 'hidden') {
          el.style.visibility = 'visible';
        }
        const rect = el.getBoundingClientRect();
        const widthPx = Math.round(rect.width >= 320 ? rect.width : defW);
        const heightPx = Math.round(rect.height >= 240 ? rect.height : defH);

        const rawTitle =
          el.getAttribute('data-slide-title') ||
          el.querySelector('h1, h2')?.textContent?.trim() ||
          `Slide ${idx + 1}`;

        const rawTrans = (
          el.getAttribute('data-transition') ||
          el.getAttribute('data-slide-transition') ||
          'none'
        ).toLowerCase();

        let transition: 'none' | 'morph' | 'fade' | 'push' = 'none';
        if (rawTrans.includes('morph')) transition = 'morph';
        else if (rawTrans.includes('fade')) transition = 'fade';
        else if (rawTrans.includes('push') || rawTrans.includes('slide')) transition = 'push';

        return {
          index: idx,
          title: rawTitle.slice(0, 120),
          widthPx,
          heightPx,
          transition,
        };
      });
    },
    { defW: defaultWidth, defH: defaultHeight }
  );

  const targets: DetectedSlideTarget[] = [];
  for (const item of metadata) {
    const handle = (await page.$(
      `[data-h2p-slide-idx="${item.index}"]`
    )) as ElementHandle<HTMLElement> | null;
    if (handle) {
      targets.push({
        ...item,
        handle,
      });
    }
  }

  return targets;
}
