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
