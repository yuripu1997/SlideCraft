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
      /\b(deck-nav|slide-nav|nav-control|slide-controls|presentation-control|fullscreen-btn|hud|controls)\b|progress-bar/i.test(
        clsAndId
      );

    const hasNavButtons =
      isPositionedAtEdge &&
      btnCount >= 2 &&
      (/prev|next|上一页|下一页|全屏|总览|备注|打印|←|→|⛶|‹|›|\d+\s*\/\s*\d+/.test(txt) ||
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
          ? '.' + el.className.trim().split(/\s+/)[0]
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
