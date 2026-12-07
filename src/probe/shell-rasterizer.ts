import { ElementHandle, Page } from 'playwright';

/**
 * Captures a high-DPI full-slide backdrop image with all foreground semantic content hidden,
 * preserving:
 * - the slide root background + pure blurred decorative background orbs (`data-h2p-decor-backdrop`),
 * - ancestor stage background (e.g. `#stage` cosmic gradients),
 * - sibling backdrop layers inside the same stage (`data-h2p-stage-backdrop`, e.g. `.grid`, `.vignette`),
 * while disabling CSS transitions during isolation so zero ghost frames appear!
 */
export async function captureSlideBackdropPng(
  page: Page,
  slideIdx: number
): Promise<string> {
  const selector = `[data-h2p-slide-idx="${slideIdx}"]`;

  await page.evaluate((sel) => {
    const noTrans = document.createElement('style');
    noTrans.id = '__h2p_backdrop_notrans__';
    noTrans.textContent = `* { transition: none !important; }`;
    document.head.appendChild(noTrans);

    const slide = document.querySelector(sel) as HTMLElement | null;
    if (!slide) return;

    function hideTemporarily(el: HTMLElement) {
      if (el.hasAttribute('data-h2p-prev-vis')) return;
      el.setAttribute('data-h2p-prev-vis', el.style.visibility || '');
      el.style.setProperty('visibility', 'hidden', 'important');
    }

    // 1. Hide all foreground descendants inside the active slide
    const allDescendants = Array.from(slide.querySelectorAll('*')) as HTMLElement[];
    for (const el of allDescendants) {
      const isDecorBackdrop = el.getAttribute('data-h2p-decor-backdrop') === 'true';
      if (isDecorBackdrop || el.closest('[data-h2p-decor-backdrop="true"]')) {
        continue;
      }
      hideTemporarily(el);
    }

    // 2. Hide all siblings inside the slide's parent stage EXCEPT stage-backdrop layers
    const parent = slide.parentElement;
    if (parent) {
      for (const sib of Array.from(parent.children)) {
        if (!(sib instanceof HTMLElement) || sib === slide) continue;
        if (sib.getAttribute('data-h2p-stage-backdrop') === 'true') continue;
        hideTemporarily(sib);
      }
    }

    // 3. Also ensure any marked UI chrome anywhere in the document is hidden
    document.querySelectorAll('[data-h2p-ui-chrome="true"]').forEach((node) => {
      if (node instanceof HTMLElement) hideTemporarily(node);
    });
  }, selector);

  try {
    const slideEl = (await page.$(selector)) as ElementHandle<HTMLElement> | null;
    if (!slideEl) {
      throw new Error(`Slide container not found for backdrop capture: ${selector}`);
    }
    // Opaque full-slide backdrops encode crisply as high-quality JPEG (~10x smaller than raw 4K PNG!)
    const buf = await slideEl.screenshot({
      type: 'jpeg',
      quality: 93,
      animations: 'disabled',
    });
    return `data:image/jpeg;base64,${buf.toString('base64')}`;
  } finally {
    await page.evaluate(() => {
      document.getElementById('__h2p_backdrop_notrans__')?.remove();
      const hidden = Array.from(
        document.querySelectorAll('[data-h2p-prev-vis]')
      ) as HTMLElement[];
      for (const el of hidden) {
        const prev = el.getAttribute('data-h2p-prev-vis') || '';
        if (prev) {
          el.style.visibility = prev;
        } else {
          el.style.removeProperty('visibility');
        }
        el.removeAttribute('data-h2p-prev-vis');
      }
    });
  }
}

/**
 * Selective Shell Rasterizer:
 * Captures ONLY a single complex CSS container's visual shell (border-radius, clip-path,
 * translucent glass fill, specular inset border, multi-stop gradient) as an isolated
 * alpha-transparent PNG — with all internal text, child components, and ancestor/stage backgrounds
 * hidden so every text/icon child remains 100% native editable on top!
 */
export async function captureIsolatedShellPng(
  page: Page,
  slideIdx: number,
  nodeUid: string
): Promise<string> {
  const slideSelector = `[data-h2p-slide-idx="${slideIdx}"]`;
  const targetSelector = `[data-h2p-uid="${nodeUid}"]`;

  await page.evaluate(
    ({ slideSel, targetSel }) => {
      const styleTag = document.createElement('style');
      styleTag.id = '__h2p_shell_isolation__';
      styleTag.textContent = `
        * { transition: none !important; }
        html, body, ${slideSel} {
          background: transparent !important;
          background-image: none !important;
        }
      `;
      document.head.appendChild(styleTag);

      const target = document.querySelector(targetSel) as HTMLElement | null;
      if (!target) return;

      const ancestors = new Set<Element>();
      let curr: Element | null = target;
      while (curr) {
        ancestors.add(curr);
        curr = curr.parentElement;
      }

      const allElements = Array.from(document.body.querySelectorAll('*')) as HTMLElement[];
      for (const el of allElements) {
        if (el === target) {
          el.setAttribute('data-h2p-shell-color', el.style.color || '');
          el.setAttribute('data-h2p-shell-tshadow', el.style.textShadow || '');
          el.setAttribute('data-h2p-shell-bshadow', el.style.boxShadow || '');
          el.style.setProperty('color', 'transparent', 'important');
          el.style.setProperty('text-shadow', 'none', 'important');
          const computedShadow = window.getComputedStyle(el).boxShadow;
          if (computedShadow && computedShadow !== 'none') {
            const insetOnly = computedShadow
              .split(/,(?![^(]*\))/)
              .map((s) => s.trim())
              .filter((s) => /\binset\b/i.test(s))
              .join(', ');
            el.style.setProperty('box-shadow', insetOnly || 'none', 'important');
          }
          continue;
        }

        if (ancestors.has(el)) {
          el.setAttribute('data-h2p-anc-bg', el.style.background || '');
          el.setAttribute('data-h2p-anc-border', el.style.borderColor || '');
          el.setAttribute('data-h2p-anc-bshadow', el.style.boxShadow || '');
          el.setAttribute('data-h2p-anc-backdrop', el.style.backdropFilter || '');
          el.style.setProperty('background', 'transparent', 'important');
          el.style.setProperty('border-color', 'transparent', 'important');
          el.style.setProperty('box-shadow', 'none', 'important');
          el.style.setProperty('backdrop-filter', 'none', 'important');
          el.style.setProperty('-webkit-backdrop-filter', 'none', 'important');
        } else {
          el.setAttribute('data-h2p-hide-vis', el.style.visibility || '');
          el.style.setProperty('visibility', 'hidden', 'important');
        }
      }
    },
    { slideSel: slideSelector, targetSel: targetSelector }
  );

  try {
    const targetHandle = (await page.$(targetSelector)) as ElementHandle<HTMLElement> | null;
    if (!targetHandle) {
      throw new Error(`Target element not found for shell rasterization: ${targetSelector}`);
    }
    const pngBuffer = await targetHandle.screenshot({
      type: 'png',
      omitBackground: true,
      animations: 'disabled',
    });
    return `data:image/png;base64,${pngBuffer.toString('base64')}`;
  } finally {
    await page.evaluate((targetSel) => {
      document.getElementById('__h2p_shell_isolation__')?.remove();
      const target = document.querySelector(targetSel) as HTMLElement | null;
      if (target) {
        const restore = (attr: string, prop: string) => {
          const val = target.getAttribute(attr) || '';
          if (val) target.style.setProperty(prop, val);
          else target.style.removeProperty(prop);
          target.removeAttribute(attr);
        };
        restore('data-h2p-shell-color', 'color');
        restore('data-h2p-shell-tshadow', 'text-shadow');
        restore('data-h2p-shell-bshadow', 'box-shadow');
      }
      document.querySelectorAll('[data-h2p-anc-bg]').forEach((node) => {
        const el = node as HTMLElement;
        const restore = (attr: string, prop: string) => {
          const val = el.getAttribute(attr) || '';
          if (val) el.style.setProperty(prop, val);
          else el.style.removeProperty(prop);
          el.removeAttribute(attr);
        };
        restore('data-h2p-anc-bg', 'background');
        restore('data-h2p-anc-border', 'border-color');
        restore('data-h2p-anc-bshadow', 'box-shadow');
        restore('data-h2p-anc-backdrop', 'backdrop-filter');
        el.style.removeProperty('-webkit-backdrop-filter');
      });
      document.querySelectorAll('[data-h2p-hide-vis]').forEach((node) => {
        const el = node as HTMLElement;
        const prev = el.getAttribute('data-h2p-hide-vis') || '';
        if (prev) el.style.visibility = prev;
        else el.style.removeProperty('visibility');
        el.removeAttribute('data-h2p-hide-vis');
      });
    }, targetSelector);
  }
}

/**
 * Renders a cleaned SVG string (e.g. with `<text>` stripped) to a pure alpha-transparent 2x PNG
 * data URL via an offscreen `<canvas>` — guaranteeing ZERO background/text bleed-through from the
 * underlying presentation page and instant rasterization for `<asvg:svgBlip>` dual-layer embedding!
 */
export async function rasterizeCleanSvgToPng(
  page: Page,
  svgMarkup: string,
  widthPx: number,
  heightPx: number
): Promise<string> {
  const outW = Math.max(8, Math.ceil(widthPx * 2));
  const outH = Math.max(8, Math.ceil(heightPx * 2));

  const canvasDataUrl = await page.evaluate(
    async ({ markup, w, h }) => {
      try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(markup, 'image/svg+xml');
        const svgEl = doc.documentElement;
        if (svgEl && svgEl.tagName.toLowerCase() === 'svg') {
          svgEl.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
          svgEl.setAttribute('width', String(w));
          svgEl.setAttribute('height', String(h));
        }
        const serialized = new XMLSerializer().serializeToString(svgEl);
        const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        try {
          const img = new Image();
          img.decoding = 'sync';
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = (err) => reject(err);
            img.src = url;
          });
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) return null;
          ctx.clearRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          return canvas.toDataURL('image/png');
        } finally {
          URL.revokeObjectURL(url);
        }
      } catch {
        return null;
      }
    },
    { markup: svgMarkup, w: outW, h: outH }
  );

  if (canvasDataUrl && canvasDataUrl.startsWith('data:image/png')) {
    return canvasDataUrl;
  }

  // Fallback: render in an isolated blank Playwright page (never overlays the slide DOM!)
  const blankPage = await page.context().newPage();
  try {
    await blankPage.setViewportSize({
      width: Math.max(16, Math.ceil(widthPx)),
      height: Math.max(16, Math.ceil(heightPx)),
    });
    await blankPage.setContent(
      `<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden;">${svgMarkup}</body></html>`
    );
    await blankPage.evaluate(
      ({ w, h }) => {
        const svg = document.querySelector('svg');
        if (svg) {
          svg.setAttribute('width', String(Math.max(4, Math.ceil(w))));
          svg.setAttribute('height', String(Math.max(4, Math.ceil(h))));
          svg.style.display = 'block';
        }
      },
      { w: widthPx, h: heightPx }
    );
    const buf = await blankPage.screenshot({ type: 'png', omitBackground: true });
    return `data:image/png;base64,${buf.toString('base64')}`;
  } finally {
    await blankPage.close();
  }
}
