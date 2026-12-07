((sel) => {
        const slideEl = document.querySelector(sel);
        if (!slideEl) {
            throw new Error(`Slide element missing: ${sel}`);
        }
        // Clear stale markers from prior slides in js-state-stepper mode
        document.querySelectorAll('[data-h2p-stage-backdrop]').forEach((n) => n.removeAttribute('data-h2p-stage-backdrop'));
        document.querySelectorAll('[data-h2p-uid]').forEach((n) => n.removeAttribute('data-h2p-uid'));
        const slideRect = slideEl.getBoundingClientRect();
        // Detect cumulative CSS transform scale (e.g. `#stage` 1280x720 scaled by 1.5x to 1920x1080!)
        // getBoundingClientRect() returns scaled screen px, while getComputedStyle() returns UNSCALED CSS px!
        const rawOffsetW = slideEl.offsetWidth || slideRect.width;
        const rawOffsetH = slideEl.offsetHeight || slideRect.height;
        const scaleX = rawOffsetW > 0 ? slideRect.width / rawOffsetW : 1;
        const scaleY = rawOffsetH > 0 ? slideRect.height / rawOffsetH : 1;
        const cssScale = Math.abs(scaleX - 1) > 0.015 || Math.abs(scaleY - 1) > 0.015
            ? (scaleX + scaleY) / 2
            : 1;
        const sc = (val) => Math.round(val * cssScale * 100) / 100;
        let uidCounter = 0;
        const nextUid = (prefix) => `${prefix}_${++uidCounter}`;
        function relBox(r) {
            return {
                x: Math.round((r.left - slideRect.left) * 100) / 100,
                y: Math.round((r.top - slideRect.top) * 100) / 100,
                width: Math.round(r.width * 100) / 100,
                height: Math.round(r.height * 100) / 100,
            };
        }
        function scalePxStr(pxStr) {
            const n = parseFloat(pxStr || '0');
            if (Number.isNaN(n) || n === 0)
                return '0px';
            return `${sc(n)}px`;
        }
        function scaleBorderRadiusStr(radiusStr, boxW, boxH) {
            const trimmed = (radiusStr || '0').trim();
            if (!trimmed || trimmed === '0' || trimmed === '0px')
                return '0px';
            const firstToken = trimmed.split(/\s+/)[0];
            if (firstToken.endsWith('%')) {
                const pct = parseFloat(firstToken) || 0;
                const resolved = (pct / 100) * Math.min(boxW, boxH);
                return `${Math.round(resolved * 100) / 100}px`;
            }
            const px = parseFloat(firstToken) || 0;
            return `${sc(px)}px`;
        }
        // Cached 1x1 canvas color normalizer for modern CSS Color Level 4 (oklch, oklab, color(srgb), color-mix, hsl)
        const colorNormCanvas = document.createElement('canvas');
        colorNormCanvas.width = 1;
        colorNormCanvas.height = 1;
        const colorNormCtx = colorNormCanvas.getContext('2d', { willReadFrequently: true });
        const colorCache = new Map();
        function normColor(raw) {
            if (!raw)
                return 'rgba(0, 0, 0, 0)';
            const trimmed = raw.trim();
            if (trimmed === 'transparent' ||
                trimmed === 'none' ||
                trimmed.startsWith('rgb(') ||
                trimmed.startsWith('rgba(') ||
                trimmed.startsWith('#')) {
                return trimmed;
            }
            const cached = colorCache.get(trimmed);
            if (cached)
                return cached;
            if (colorNormCtx) {
                try {
                    colorNormCtx.clearRect(0, 0, 1, 1);
                    colorNormCtx.fillStyle = 'rgba(0,0,0,0)';
                    colorNormCtx.fillStyle = trimmed;
                    colorNormCtx.fillRect(0, 0, 1, 1);
                    const d = colorNormCtx.getImageData(0, 0, 1, 1).data;
                    const a = Math.round((d[3] / 255) * 1000) / 1000;
                    const out = `rgba(${d[0]}, ${d[1]}, ${d[2]}, ${a})`;
                    colorCache.set(trimmed, out);
                    return out;
                }
                catch (_) { }
            }
            return trimmed;
        }
        function parseOpacity(val, fallback = 1) {
            if (val == null || val === '')
                return fallback;
            const n = parseFloat(val);
            return Number.isNaN(n) ? fallback : Math.max(0, Math.min(1, n));
        }
        function applyTextTransform(txt, tt) {
            if (!tt || tt === 'none')
                return txt;
            if (tt === 'uppercase')
                return txt.toUpperCase();
            if (tt === 'lowercase')
                return txt.toLowerCase();
            if (tt === 'capitalize') {
                return txt.replace(/\b([a-z])/g, (m) => m.toUpperCase());
            }
            return txt;
        }
        function extractRotationDeg(cs) {
            const tf = cs.transform;
            if (!tf || tf === 'none')
                return undefined;
            const m = tf.match(/^matrix\(([^)]+)\)/);
            if (!m)
                return undefined;
            const nums = m[1].split(',').map((v) => parseFloat(v.trim()));
            if (nums.length < 4 || nums.some((n) => Number.isNaN(n)))
                return undefined;
            const deg = (Math.atan2(nums[1], nums[0]) * 180) / Math.PI;
            const norm = ((deg % 360) + 360) % 360;
            if (norm < 0.8 || norm > 359.2)
                return undefined;
            return Math.round(norm * 10) / 10;
        }
        function isInlineMathElement(el) {
            if (el.classList.contains('katex-display'))
                return false;
            const tag = el.tagName.toLowerCase();
            if (el.classList.contains('katex') ||
                tag === 'mjx-container' ||
                tag === 'math') {
                if (el.getAttribute('display') === 'true' || el.getAttribute('display') === 'block') {
                    return false;
                }
                const cs = window.getComputedStyle(el);
                if (cs.display === 'block')
                    return false;
                const mathNode = tag === 'math'
                    ? el
                    : el.querySelector('.katex-mathml math, mjx-assistive-mml math, math');
                return Boolean(mathNode);
            }
            return false;
        }
        function getVisualStyleSummary(cs, boxRect, effectiveOpacity = 1) {
            return {
                backgroundColor: normColor(cs.backgroundColor),
                backgroundImage: cs.backgroundImage,
                backdropFilter: cs.backdropFilter || '',
                webkitBackdropFilter: cs.webkitBackdropFilter || '',
                boxShadow: cs.boxShadow,
                clipPath: cs.clipPath,
                maskImage: cs.maskImage || '',
                filter: cs.filter,
                borderImageSource: cs.borderImageSource,
                borderRadius: scaleBorderRadiusStr(cs.borderRadius, boxRect.width, boxRect.height),
                borderTopWidth: scalePxStr(cs.borderTopWidth),
                borderRightWidth: scalePxStr(cs.borderRightWidth),
                borderBottomWidth: scalePxStr(cs.borderBottomWidth),
                borderLeftWidth: scalePxStr(cs.borderLeftWidth),
                borderTopColor: normColor(cs.borderTopColor),
                borderRightColor: normColor(cs.borderRightColor),
                borderBottomColor: normColor(cs.borderBottomColor),
                borderLeftColor: normColor(cs.borderLeftColor),
                borderTopStyle: cs.borderTopStyle,
                opacity: String(Math.max(0, Math.min(1, effectiveOpacity))),
            };
        }
        function isBgClipText(cs) {
            const clip = cs.backgroundClip ||
                cs.webkitBackgroundClip ||
                '';
            return clip.toLowerCase() === 'text';
        }
        function extractDropShadowFromFilter(filterStr) {
            if (!filterStr || filterStr === 'none')
                return undefined;
            const m = filterStr.match(/drop-shadow\((.+)\)/i);
            return m ? m[1].trim() : undefined;
        }
        function normalizeTextAlign(cs) {
            const a = cs.textAlign.toLowerCase();
            if (a === 'center')
                return 'center';
            if (a === 'right' || a === 'end')
                return 'right';
            if (a === 'justify')
                return 'justify';
            return 'left';
        }
        function hasVisibleBackgroundStyle(cs) {
            const bg = cs.backgroundColor;
            const hasBgColor = Boolean(bg) && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)';
            const hasBgImg = Boolean(cs.backgroundImage) && cs.backgroundImage !== 'none';
            return hasBgColor || hasBgImg;
        }
        function hasOwnBoxVisuals(el) {
            const cs = window.getComputedStyle(el);
            if (isBgClipText(cs))
                return false;
            const hasBg = hasVisibleBackgroundStyle(cs);
            const hasBorder = parseFloat(cs.borderTopWidth) > 0 ||
                parseFloat(cs.borderRightWidth) > 0 ||
                parseFloat(cs.borderBottomWidth) > 0 ||
                parseFloat(cs.borderLeftWidth) > 0;
            const hasShadow = cs.boxShadow && cs.boxShadow !== 'none';
            return Boolean(hasBg || hasBorder || hasShadow);
        }
        function isPureRichTextBlock(el) {
            const rawText = el.textContent || '';
            if (!rawText.trim())
                return false;
            // Standalone pure formula containers (only a single math element and no surrounding text)
            // should remain standalone `math` display elements so alignment & sizing stay exact!
            if (el.classList.contains('katex') ||
                el.classList.contains('katex-display') ||
                el.tagName.toLowerCase() === 'mjx-container' ||
                el.tagName.toLowerCase() === 'math') {
                return false;
            }
            let hasNonMathText = false;
            for (const n of Array.from(el.childNodes)) {
                if (n.nodeType === Node.TEXT_NODE && (n.nodeValue || '').trim()) {
                    hasNonMathText = true;
                    break;
                }
                if (n.nodeType === Node.ELEMENT_NODE &&
                    !isInlineMathElement(n) &&
                    !n.classList.contains('katex-display') &&
                    (n.textContent || '').trim()) {
                    hasNonMathText = true;
                    break;
                }
            }
            if (!hasNonMathText && el.querySelector('.katex, mjx-container, math')) {
                return false;
            }
            function checkDescendantsInline(parent) {
                const childElements = Array.from(parent.children);
                for (const child of childElements) {
                    if (!(child instanceof HTMLElement))
                        return false;
                    const cCs = window.getComputedStyle(child);
                    if (cCs.display === 'none' || cCs.visibility === 'hidden')
                        continue;
                    // Inline KaTeX / MathJax formulas flow directly INSIDE the parent paragraph via inline OMML!
                    if (isInlineMathElement(child)) {
                        continue;
                    }
                    if (child.classList.contains('katex-display') ||
                        child.classList.contains('katex') ||
                        child.tagName.toLowerCase() === 'mjx-container' ||
                        child.tagName.toLowerCase() === 'math' ||
                        child.tagName === 'SVG' ||
                        child.tagName === 'IMG' ||
                        child.tagName === 'TABLE' ||
                        child.tagName === 'PRE' ||
                        child.tagName === 'CANVAS' ||
                        child.tagName === 'IFRAME' ||
                        child.tagName === 'VIDEO' ||
                        child.tagName === 'HR') {
                        return false;
                    }
                    // Block-level children (e.g. `<span class="l1" style="display:block">` or `WAVE<b>05</b>`)
                    // MUST recurse separately so they get pixel-exact separate line boxes instead of collapsing!
                    if (child.tagName !== 'BR' && !cCs.display.startsWith('inline')) {
                        return false;
                    }
                    if (hasOwnBoxVisuals(child)) {
                        return false;
                    }
                    if (!checkDescendantsInline(child)) {
                        return false;
                    }
                }
                return true;
            }
            return checkDescendantsInline(el);
        }
        function collectInlineRunsFromNodes(rootEl, nodesToWalk, preserveWhitespace, effectiveOpacity, isTableCell = false) {
            const runs = [];
            const lineTops = [];
            let minLeft = Infinity;
            let minTop = Infinity;
            let maxRight = -Infinity;
            let maxBottom = -Infinity;
            const rootCs = window.getComputedStyle(rootEl);
            const rootClipGrad = isBgClipText(rootCs) && rootCs.backgroundImage !== 'none'
                ? rootCs.backgroundImage
                : undefined;
            const rootShadow = (rootCs.textShadow && rootCs.textShadow !== 'none'
                ? rootCs.textShadow
                : undefined) || extractDropShadowFromFilter(rootCs.filter);
            function recordVisualRect(r) {
                if (r.width <= 0.2 || r.height <= 0.2)
                    return;
                minLeft = Math.min(minLeft, r.left);
                minTop = Math.min(minTop, r.top);
                maxRight = Math.max(maxRight, r.right);
                maxBottom = Math.max(maxBottom, r.bottom);
                const midY = (r.top + r.bottom) / 2;
                if (!lineTops.some((existingY) => Math.abs(existingY - midY) < r.height * 0.55)) {
                    lineTops.push(midY);
                }
            }
            function pushNewline(nodeOpacity) {
                const last = runs[runs.length - 1];
                if (!last || last.text === '\n')
                    return;
                runs.push({
                    text: '\n',
                    fontFamily: rootCs.fontFamily,
                    fontSizePx: sc(parseFloat(rootCs.fontSize) || 16),
                    fontWeight: parseInt(rootCs.fontWeight, 10) || 400,
                    italic: false,
                    underline: false,
                    strike: false,
                    colorStr: normColor(rootCs.color),
                    opacity: nodeOpacity,
                    letterSpacingPx: 0,
                });
            }
            function walkNodes(node, nodeOpacity) {
                if (node.nodeType === Node.ELEMENT_NODE) {
                    const el = node;
                    if (el.tagName === 'BR') {
                        runs.push({
                            text: '\n',
                            fontFamily: rootCs.fontFamily,
                            fontSizePx: sc(parseFloat(rootCs.fontSize) || 16),
                            fontWeight: parseInt(rootCs.fontWeight, 10) || 400,
                            italic: false,
                            underline: false,
                            strike: false,
                            colorStr: normColor(rootCs.color),
                            opacity: nodeOpacity,
                            letterSpacingPx: 0,
                        });
                        return;
                    }
                    const cs = window.getComputedStyle(el);
                    if (cs.display === 'none' || cs.visibility === 'hidden')
                        return;
                    // Inline KaTeX / MathJax / <math> inside prose OR table cells -> emit single inlineMath run
                    // without ever walking into `.katex-mathml` + `.katex-html` duplicates!
                    const tagLow = el.tagName.toLowerCase();
                    const isMathInsideFlow = isInlineMathElement(el) ||
                        (isTableCell &&
                            (el.classList.contains('katex') ||
                                el.classList.contains('katex-display') ||
                                tagLow === 'mjx-container' ||
                                tagLow === 'math'));
                    if (isMathInsideFlow) {
                        const mOp = nodeOpacity * parseOpacity(cs.opacity, 1);
                        if (mOp <= 0.01)
                            return;
                        const mathNode = tagLow === 'math'
                            ? el
                            : el.querySelector('.katex-mathml math, mjx-assistive-mml math, math');
                        if (mathNode) {
                            const visualNode = el.querySelector('.katex-html, mjx-math') || el;
                            recordVisualRect(visualNode.getBoundingClientRect());
                            const latex = el.getAttribute('data-latex') ||
                                mathNode.querySelector('annotation[encoding="application/x-tex"]')
                                    ?.textContent ||
                                undefined;
                            runs.push({
                                text: latex || 'Formula',
                                fontFamily: 'Cambria Math',
                                fontSizePx: sc(parseFloat(cs.fontSize) || parseFloat(rootCs.fontSize) || 16),
                                fontWeight: 400,
                                italic: true,
                                underline: false,
                                strike: false,
                                colorStr: normColor(cs.color),
                                opacity: mOp,
                                letterSpacingPx: 0,
                                inlineMath: {
                                    mathml: mathNode.outerHTML,
                                    latex,
                                },
                            });
                            return;
                        }
                    }
                    // Inside table cells, block-level children (<div>, <p>, display:block <span>) start a new line
                    const isBlockInCell = isTableCell &&
                        el !== rootEl &&
                        !cs.display.startsWith('inline') &&
                        cs.display !== 'contents';
                    if (isBlockInCell && runs.length > 0) {
                        pushNewline(nodeOpacity);
                    }
                    const childOp = nodeOpacity * (el === rootEl ? 1 : parseOpacity(cs.opacity, 1));
                    if (childOp <= 0.01)
                        return;
                    for (const child of Array.from(el.childNodes)) {
                        walkNodes(child, childOp);
                    }
                    return;
                }
                if (node.nodeType !== Node.TEXT_NODE)
                    return;
                const parentEl = (node.parentElement || rootEl);
                const cs = window.getComputedStyle(parentEl);
                const raw = node.nodeValue || '';
                const collapsed = preserveWhitespace
                    ? raw
                        .replace(/\r\n/g, '\n')
                        .replace(/ /g, '\u00A0')
                        .replace(/\t/g, '\u00A0\u00A0')
                    : raw.replace(/\s+/g, ' ');
                const text = preserveWhitespace ? collapsed : applyTextTransform(collapsed, cs.textTransform);
                if (!preserveWhitespace && !text.trim() && runs.length === 0) {
                    return;
                }
                if (!text)
                    return;
                // Measure exact glyph bounding rects & line count via DOM Range
                const range = document.createRange();
                range.selectNodeContents(node);
                const clientRects = Array.from(range.getClientRects()).filter((r) => r.width > 0.2 && r.height > 0.2);
                for (const r of clientRects) {
                    recordVisualRect(r);
                }
                const clipGrad = isBgClipText(cs) && cs.backgroundImage !== 'none'
                    ? cs.backgroundImage
                    : rootClipGrad;
                const tShadow = (cs.textShadow && cs.textShadow !== 'none' ? cs.textShadow : undefined) ||
                    extractDropShadowFromFilter(cs.filter) ||
                    rootShadow;
                const weightNum = cs.fontWeight === 'bold'
                    ? 700
                    : cs.fontWeight === 'normal'
                        ? 400
                        : parseInt(cs.fontWeight, 10) || 400;
                const deco = `${cs.textDecorationLine || ''} ${cs.textDecoration || ''}`;
                const rawLetterSp = parseFloat(cs.letterSpacing);
                const isSup = Boolean(parentEl.closest('sup')) || cs.verticalAlign === 'super';
                const isSub = !isSup && (Boolean(parentEl.closest('sub')) || cs.verticalAlign === 'sub');
                const nextRun = {
                    text,
                    fontFamily: cs.fontFamily,
                    fontSizePx: sc(parseFloat(cs.fontSize) || 16),
                    fontWeight: weightNum,
                    italic: cs.fontStyle === 'italic' || cs.fontStyle === 'oblique',
                    underline: deco.includes('underline'),
                    strike: deco.includes('line-through'),
                    superscript: isSup || undefined,
                    subscript: isSub || undefined,
                    colorStr: normColor(cs.color),
                    opacity: nodeOpacity,
                    letterSpacingPx: Number.isNaN(rawLetterSp) ? 0 : sc(rawLetterSp),
                    bgClipTextGradientStr: clipGrad,
                    textShadowStr: tShadow,
                    isCode: preserveWhitespace || parentEl.tagName === 'CODE',
                };
                // Merge consecutive identical style runs (never merge across inlineMath runs!)
                const prev = runs[runs.length - 1];
                if (prev &&
                    !prev.inlineMath &&
                    prev.fontFamily === nextRun.fontFamily &&
                    prev.fontSizePx === nextRun.fontSizePx &&
                    prev.fontWeight === nextRun.fontWeight &&
                    prev.italic === nextRun.italic &&
                    prev.underline === nextRun.underline &&
                    prev.strike === nextRun.strike &&
                    Boolean(prev.superscript) === Boolean(nextRun.superscript) &&
                    Boolean(prev.subscript) === Boolean(nextRun.subscript) &&
                    prev.colorStr === nextRun.colorStr &&
                    Math.abs(prev.opacity - nextRun.opacity) < 0.01 &&
                    prev.bgClipTextGradientStr === nextRun.bgClipTextGradientStr &&
                    prev.textShadowStr === nextRun.textShadowStr) {
                    prev.text += nextRun.text;
                }
                else {
                    runs.push(nextRun);
                }
            }
            for (const n of nodesToWalk) {
                walkNodes(n, effectiveOpacity);
            }
            // Trim leading/trailing collapsed space on non-preformatted blocks
            if (!preserveWhitespace && runs.length > 0) {
                if (!runs[0].inlineMath)
                    runs[0].text = runs[0].text.replace(/^\s+/, '');
                const lastIdx = runs.length - 1;
                if (!runs[lastIdx].inlineMath)
                    runs[lastIdx].text = runs[lastIdx].text.replace(/\s+$/, '');
            }
            const validRuns = runs.filter((r) => Boolean(r.inlineMath) || r.text.length > 0);
            const unionRect = minLeft < maxRight && minTop < maxBottom
                ? relBox(new DOMRect(minLeft, minTop, maxRight - minLeft, maxBottom - minTop))
                : null;
            return {
                runs: validRuns,
                unionRect,
                lineCount: Math.max(1, lineTops.length),
            };
        }
        function collectInlineRuns(rootEl, preserveWhitespace, effectiveOpacity, isTableCell = false) {
            return collectInlineRunsFromNodes(rootEl, Array.from(rootEl.childNodes), preserveWhitespace, effectiveOpacity, isTableCell);
        }
        const items = [];
        const groups = [];
        let hasDecorBackdrop = false;
        let hasStageBackdrop = false;
        let paintOrder = 0;
        // Resolve effective slide background (checking ancestors like `#stage` if slide itself is transparent!)
        const slideCs = window.getComputedStyle(slideEl);
        let effectiveBgEl = slideEl;
        if (!hasVisibleBackgroundStyle(slideCs)) {
            let anc = slideEl.parentElement;
            while (anc) {
                const aCs = window.getComputedStyle(anc);
                if (hasVisibleBackgroundStyle(aCs)) {
                    effectiveBgEl = anc;
                    break;
                }
                anc = anc.parentElement;
            }
        }
        const effectiveBgCs = window.getComputedStyle(effectiveBgEl);
        const slideStyleSummary = getVisualStyleSummary(effectiveBgCs, { x: 0, y: 0, width: slideRect.width, height: slideRect.height }, 1);
        // Detect stage-level backdrop siblings (e.g. `.grid`, `.vignette`) and non-interactive
        // stage HUD siblings (e.g. `.brand`, `.pageno`, `.footer`, `.progress` inside `#stage`)!
        const stageForegroundSiblings = [];
        const parentEl = slideEl.parentElement;
        if (parentEl && parentEl !== document.documentElement) {
            const parentRect = parentEl.getBoundingClientRect();
            const parentMatchesSlide = parentEl !== document.body &&
                Math.abs(parentRect.width - slideRect.width) <= slideRect.width * 0.12 &&
                Math.abs(parentRect.height - slideRect.height) <= slideRect.height * 0.12;
            if (parentMatchesSlide) {
                const slideZ = parseInt(slideCs.zIndex, 10) || 0;
                const siblings = Array.from(parentEl.children).filter((n) => n instanceof HTMLElement && n !== slideEl);
                for (const sib of siblings) {
                    if (sib.matches('[data-slide], section.slide, div.slide, .slide, .swiper-slide') ||
                        sib.getAttribute('data-h2p-ui-chrome') === 'true') {
                        continue;
                    }
                    const sCs = window.getComputedStyle(sib);
                    if (sCs.display === 'none' ||
                        sCs.visibility === 'hidden' ||
                        parseFloat(sCs.opacity || '1') <= 0.01) {
                        continue;
                    }
                    const sRect = sib.getBoundingClientRect();
                    if (sRect.width <= 1 || sRect.height <= 1)
                        continue;
                    const overlapsSlide = sRect.right > slideRect.left &&
                        sRect.left < slideRect.right &&
                        sRect.bottom > slideRect.top &&
                        sRect.top < slideRect.bottom;
                    if (!overlapsSlide)
                        continue;
                    const hasText = Boolean((sib.textContent || '').trim());
                    const hasControls = Boolean(sib.querySelector('button, input, select, [role="button"]'));
                    const hasMedia = Boolean(sib.querySelector('img, svg, table, canvas'));
                    const sibZ = parseInt(sCs.zIndex, 10) || 0;
                    if (!hasText &&
                        !hasControls &&
                        !hasMedia &&
                        (sibZ < slideZ ||
                            sCs.pointerEvents === 'none' ||
                            (sRect.width >= slideRect.width * 0.7 && sRect.height >= slideRect.height * 0.5))) {
                        sib.setAttribute('data-h2p-stage-backdrop', 'true');
                        hasStageBackdrop = true;
                    }
                    else if (!hasControls) {
                        // Non-interactive stage chrome (brand header, page number, footer, bottom progress bar)
                        stageForegroundSiblings.push(sib);
                    }
                }
            }
        }
        function emitPseudoElement(el, pseudo, elRect, elCs, groupUid, effectiveOpacity, anim) {
            const pcs = window.getComputedStyle(el, pseudo);
            const rawContent = pcs.content;
            if (!rawContent || rawContent === 'none' || rawContent === 'normal')
                return;
            if (pcs.display === 'none' || pcs.visibility === 'hidden')
                return;
            const pOp = parseOpacity(pcs.opacity, 1) * effectiveOpacity;
            if (pOp <= 0.01)
                return;
            // Skip purely animated moving shimmer pseudo-elements (e.g. `.flowbar .fa::after` infinite dash)
            if (pcs.animationIterationCount === 'infinite')
                return;
            const unquoted = rawContent
                .replace(/^["']|["']$/g, '')
                .replace(/\\"/g, '"')
                .replace(/\\'/g, "'");
            const rawW = parseFloat(pcs.width);
            const rawH = parseFloat(pcs.height);
            const pw = Number.isNaN(rawW) ? 0 : sc(rawW);
            const ph = Number.isNaN(rawH) ? 0 : sc(rawH);
            const bLeft = sc(parseFloat(elCs.borderLeftWidth) || 0);
            const bRight = sc(parseFloat(elCs.borderRightWidth) || 0);
            const bTop = sc(parseFloat(elCs.borderTopWidth) || 0);
            const bBottom = sc(parseFloat(elCs.borderBottomWidth) || 0);
            const padBoxX = elRect.x + bLeft;
            const padBoxY = elRect.y + bTop;
            const padBoxW = Math.max(0, elRect.width - bLeft - bRight);
            const padBoxH = Math.max(0, elRect.height - bTop - bBottom);
            let boxX = padBoxX;
            let boxY = padBoxY;
            let boxW = pw;
            let boxH = ph;
            if (pcs.position === 'absolute' || pcs.position === 'fixed') {
                const hasL = pcs.left && pcs.left !== 'auto';
                const hasR = pcs.right && pcs.right !== 'auto';
                const hasT = pcs.top && pcs.top !== 'auto';
                const hasB = pcs.bottom && pcs.bottom !== 'auto';
                const lVal = hasL ? sc(parseFloat(pcs.left) || 0) : 0;
                const rVal = hasR ? sc(parseFloat(pcs.right) || 0) : 0;
                const tVal = hasT ? sc(parseFloat(pcs.top) || 0) : 0;
                const bVal = hasB ? sc(parseFloat(pcs.bottom) || 0) : 0;
                if (boxW <= 0 && hasL && hasR) {
                    boxW = Math.max(1, padBoxW - lVal - rVal);
                }
                if (boxH <= 0 && hasT && hasB) {
                    boxH = Math.max(1, padBoxH - tVal - bVal);
                }
                if (hasL)
                    boxX = padBoxX + lVal;
                else if (hasR)
                    boxX = padBoxX + padBoxW - boxW - rVal;
                if (hasT)
                    boxY = padBoxY + tVal;
                else if (hasB)
                    boxY = padBoxY + padBoxH - boxH - bVal;
            }
            else {
                // Inline / flex `::before` marker (e.g. `.section-tag::before` 7x7 square)
                if (pseudo === '::before') {
                    boxX = padBoxX + sc(parseFloat(elCs.paddingLeft) || 0);
                    boxY = padBoxY + Math.max(0, (padBoxH - boxH) / 2);
                }
                else {
                    boxX = padBoxX + padBoxW - boxW - sc(parseFloat(elCs.paddingRight) || 0);
                    boxY = padBoxY + Math.max(0, (padBoxH - boxH) / 2);
                }
            }
            if (unquoted.trim().length > 0) {
                // Text pseudo-element (e.g. `.closelist div::before { content: "▸" }`)
                const fontSizePx = sc(parseFloat(pcs.fontSize) || parseFloat(elCs.fontSize) || 14);
                const txtW = Math.max(boxW, fontSizePx * Math.max(1.2, unquoted.trim().length * 0.9));
                const txtH = Math.max(boxH, fontSizePx * 1.25);
                items.push({
                    uid: nextUid('ptxt'),
                    itemType: 'text-block',
                    rect: {
                        x: Math.round(boxX * 100) / 100,
                        y: Math.round(boxY * 100) / 100,
                        width: Math.round(txtW * 100) / 100,
                        height: Math.round(txtH * 100) / 100,
                    },
                    zIndex: ++paintOrder,
                    groupUid,
                    anim,
                    sourceTag: `${el.tagName.toLowerCase()}${pseudo}`,
                    runs: [
                        {
                            text: unquoted.trim(),
                            fontFamily: pcs.fontFamily || elCs.fontFamily,
                            fontSizePx,
                            fontWeight: parseInt(pcs.fontWeight, 10) || 400,
                            italic: pcs.fontStyle === 'italic',
                            underline: false,
                            strike: false,
                            colorStr: pcs.color || elCs.color,
                            opacity: pOp,
                            letterSpacingPx: 0,
                        },
                    ],
                    align: 'left',
                    valign: 'middle',
                    lineHeightPx: fontSizePx * 1.2,
                    measuredLineCount: 1,
                });
                return;
            }
            // Decorative box pseudo-element (`content: ""` — e.g. accent stripes, timeline rails, bullets)
            if (boxW < 1 || boxH < 1)
                return;
            const pRect = {
                x: Math.round(boxX * 100) / 100,
                y: Math.round(boxY * 100) / 100,
                width: Math.round(boxW * 100) / 100,
                height: Math.round(boxH * 100) / 100,
            };
            const hasBg = hasVisibleBackgroundStyle(pcs);
            const hasBorder = parseFloat(pcs.borderTopWidth) > 0 ||
                parseFloat(pcs.borderRightWidth) > 0 ||
                parseFloat(pcs.borderBottomWidth) > 0 ||
                parseFloat(pcs.borderLeftWidth) > 0;
            if (!hasBg && !hasBorder)
                return;
            items.push({
                uid: nextUid('pbox'),
                itemType: 'container-box',
                rect: pRect,
                zIndex: ++paintOrder,
                groupUid,
                anim,
                sourceTag: `${el.tagName.toLowerCase()}${pseudo}`,
                effectiveOpacity: pOp,
                styleSummary: getVisualStyleSummary(pcs, pRect, pOp),
                isPseudoBox: true,
            });
        }
        function shouldCreateCardGroup(el, boxRect) {
            if (el === slideEl)
                return false;
            // OOXML <p:grpSp> cannot contain <p:graphicFrame> (tables or native charts)!
            if (el.querySelector('table, [_echarts_instance_], canvas')) {
                return false;
            }
            // Explicit Morph anchor wrapper with children -> keep together as a Morph group
            if (el.getAttribute('data-morph-id') && el.children.length > 0) {
                return true;
            }
            // Visual card / panel / badge container (has its own box visuals + child content)
            if (hasOwnBoxVisuals(el) &&
                el.children.length > 0 &&
                boxRect.width < slideRect.width * 0.88 &&
                boxRect.height < slideRect.height * 0.88 &&
                boxRect.width >= 48 &&
                boxRect.height >= 28) {
                return true;
            }
            return false;
        }
        function visitElement(el, activeGroupUid, parentOpacity, inheritedAnim) {
            if (el.getAttribute('data-h2p-ui-chrome') === 'true')
                return;
            const cs = window.getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden')
                return;
            const ownOpacity = parseFloat(cs.opacity || '1');
            const effectiveOpacity = parentOpacity * (Number.isNaN(ownOpacity) ? 1 : ownOpacity);
            if (effectiveOpacity <= 0.01)
                return;
            const domRect = el.getBoundingClientRect();
            const rect = relBox(domRect);
            // Detect pure blurred background decorative orbs (e.g. .orb-decor)
            if (el !== slideEl &&
                /blur\(\s*(\d+)/i.test(cs.filter || '') &&
                !(el.textContent || '').trim() &&
                el.querySelectorAll('img, svg, table, canvas').length === 0) {
                const blurAmt = parseInt(RegExp.$1, 10) || 0;
                if (blurAmt >= 16) {
                    el.setAttribute('data-h2p-decor-backdrop', 'true');
                    hasDecorBackdrop = true;
                    return;
                }
            }
            const morphId = el.getAttribute('data-morph-id') || undefined;
            const ownAnim = el
                .__html2ppt_anim__;
            const effectiveAnim = ownAnim || inheritedAnim;
            // 1. Check ECharts / Chart.js live instance BEFORE generic container handling
            const winAny = window;
            let echartsOpt = el.__html2ppt_chart_opt__;
            if (!echartsOpt && el.getAttribute('_echarts_instance_') && winAny.echarts) {
                try {
                    const inst = winAny.echarts.getInstanceByDom(el);
                    if (inst && typeof inst.getOption === 'function') {
                        echartsOpt = inst.getOption();
                    }
                }
                catch (_) { }
            }
            if (echartsOpt && rect.width > 20 && rect.height > 20) {
                const uid = nextUid('chart');
                el.setAttribute('data-h2p-uid', uid);
                items.push({
                    uid,
                    itemType: 'chart',
                    rect,
                    zIndex: ++paintOrder,
                    groupUid: activeGroupUid,
                    morphId,
                    anim: activeGroupUid ? undefined : effectiveAnim,
                    sourceTag: el.tagName.toLowerCase(),
                    chartData: { lib: 'echarts', rawOption: echartsOpt },
                });
                return;
            }
            if (el.tagName === 'CANVAS') {
                const chartJsCfg = el.__html2ppt_chartjs_cfg__ ||
                    (winAny.Chart && typeof winAny.Chart.getChart === 'function'
                        ? winAny.Chart.getChart(el)?.config
                        : undefined);
                if (chartJsCfg) {
                    const uid = nextUid('chart');
                    el.setAttribute('data-h2p-uid', uid);
                    items.push({
                        uid,
                        itemType: 'chart',
                        rect,
                        zIndex: ++paintOrder,
                        groupUid: activeGroupUid,
                        morphId,
                        anim: activeGroupUid ? undefined : effectiveAnim,
                        sourceTag: 'canvas',
                        chartData: { lib: 'chartjs', rawOption: chartJsCfg },
                    });
                    return;
                }
                try {
                    const dataUrl = el.toDataURL('image/png');
                    const uid = nextUid('canvas');
                    items.push({
                        uid,
                        itemType: 'image',
                        rect,
                        zIndex: ++paintOrder,
                        groupUid: activeGroupUid,
                        morphId,
                        anim: activeGroupUid ? undefined : effectiveAnim,
                        sourceTag: 'canvas',
                        imageData: { dataUrl, borderRadiusPx: 0, objectFit: 'contain' },
                    });
                }
                catch (_) { }
                return;
            }
            // 2. Check standalone KaTeX / MathJax / <math> formula subtree
            const isMathContainer = el.classList.contains('katex-display') ||
                el.classList.contains('katex') ||
                el.tagName.toLowerCase() === 'mjx-container' ||
                el.tagName.toLowerCase() === 'math' ||
                (el.hasAttribute('data-latex') && Boolean(el.querySelector('.katex, math')));
            if (isMathContainer) {
                const mathNode = el.tagName.toLowerCase() === 'math'
                    ? el
                    : el.querySelector('.katex-mathml math, mjx-assistive-mml math, math');
                if (mathNode) {
                    const visualNode = el.querySelector('.katex-html, mjx-math') || el;
                    const vRect = relBox(visualNode.getBoundingClientRect());
                    const latex = el.getAttribute('data-latex') ||
                        mathNode.querySelector('annotation[encoding="application/x-tex"]')
                            ?.textContent ||
                        undefined;
                    const uid = nextUid('math');
                    el.setAttribute('data-h2p-uid', uid);
                    items.push({
                        uid,
                        itemType: 'math',
                        rect: vRect.width > 2 ? vRect : rect,
                        zIndex: ++paintOrder,
                        groupUid: activeGroupUid,
                        morphId,
                        anim: activeGroupUid ? undefined : effectiveAnim,
                        sourceTag: 'math',
                        mathData: {
                            latex,
                            mathml: mathNode.outerHTML,
                            fontSizePx: sc(parseFloat(cs.fontSize) || 24),
                            colorStr: normColor(cs.color),
                            align: normalizeTextAlign(cs),
                        },
                    });
                    return;
                }
            }
            // 3. Check <svg> (Resolve currentColor & CSS styles + opacity + rotation + Semantic Text Peeling)
            if (el.tagName.toLowerCase() === 'svg') {
                if (rect.width < 2 && rect.height < 2)
                    return;
                const svgEl = el;
                const clone = svgEl.cloneNode(true);
                clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
                if (!clone.getAttribute('viewBox')) {
                    clone.setAttribute('viewBox', `0 0 ${Math.max(1, Math.round(rect.width))} ${Math.max(1, Math.round(rect.height))}`);
                }
                if (effectiveOpacity < 0.99) {
                    const existingOp = parseOpacity(clone.getAttribute('opacity'), 1);
                    clone.setAttribute('opacity', String(Math.round(existingOp * effectiveOpacity * 1000) / 1000));
                }
                const inheritedColor = normColor(cs.color || '#ffffff');
                if (clone.getAttribute('stroke') === 'currentColor') {
                    clone.setAttribute('stroke', inheritedColor);
                }
                if (clone.getAttribute('fill') === 'currentColor') {
                    clone.setAttribute('fill', inheritedColor);
                }
                // Inline computed stroke/fill/currentColor on all SVG graphic descendants so standalone SVG matches CSS!
                const liveShapes = Array.from(svgEl.querySelectorAll('path, circle, rect, line, polyline, polygon, ellipse, g'));
                const cloneShapes = Array.from(clone.querySelectorAll('path, circle, rect, line, polyline, polygon, ellipse, g'));
                for (let i = 0; i < Math.min(liveShapes.length, cloneShapes.length); i++) {
                    const liveChild = liveShapes[i];
                    const cloneChild = cloneShapes[i];
                    const cCs = window.getComputedStyle(liveChild);
                    const childColor = normColor(cCs.color || inheritedColor);
                    if (cloneChild.getAttribute('stroke') === 'currentColor') {
                        cloneChild.setAttribute('stroke', childColor);
                    }
                    else if (!cloneChild.getAttribute('stroke') && cCs.stroke && cCs.stroke !== 'none') {
                        cloneChild.setAttribute('stroke', normColor(cCs.stroke));
                    }
                    if (cloneChild.getAttribute('fill') === 'currentColor') {
                        cloneChild.setAttribute('fill', childColor);
                    }
                    if (!cloneChild.getAttribute('stroke-width') &&
                        cCs.stroke &&
                        cCs.stroke !== 'none' &&
                        cCs.strokeWidth) {
                        cloneChild.setAttribute('stroke-width', cCs.strokeWidth);
                    }
                }
                // Extract <text> nodes into native editable labels and strip from vector clone
                const liveTexts = Array.from(svgEl.querySelectorAll('text'));
                const cloneTexts = Array.from(clone.querySelectorAll('text'));
                const extractedLabels = [];
                for (let i = 0; i < liveTexts.length; i++) {
                    const tNode = liveTexts[i];
                    const txt = (tNode.textContent || '').trim();
                    if (txt) {
                        const tCs = window.getComputedStyle(tNode);
                        const tRect = relBox(tNode.getBoundingClientRect());
                        const anchor = (tNode.getAttribute('text-anchor') || '').toLowerCase();
                        const align = anchor === 'middle' ? 'center' : anchor === 'end' ? 'right' : 'left';
                        extractedLabels.push({
                            rect: tRect,
                            text: txt,
                            fontFamily: tCs.fontFamily,
                            fontSizePx: sc(parseFloat(tCs.fontSize) || 16),
                            fontWeight: parseInt(tCs.fontWeight, 10) || 600,
                            colorStr: tNode.getAttribute('fill') && tNode.getAttribute('fill') !== 'currentColor'
                                ? normColor(tNode.getAttribute('fill'))
                                : tCs.fill && tCs.fill !== 'none'
                                    ? normColor(tCs.fill)
                                    : inheritedColor,
                            align,
                        });
                    }
                    cloneTexts[i]?.remove();
                }
                const uid = nextUid('svg');
                el.setAttribute('data-h2p-uid', uid);
                items.push({
                    uid,
                    itemType: 'svg',
                    rect,
                    zIndex: ++paintOrder,
                    groupUid: activeGroupUid,
                    morphId,
                    anim: activeGroupUid ? undefined : effectiveAnim,
                    sourceTag: 'svg',
                    effectiveOpacity,
                    rotationDeg: extractRotationDeg(cs),
                    svgData: {
                        cleanSvgMarkup: clone.outerHTML,
                        extractedLabels,
                    },
                });
                return;
            }
            // 4. Check <img> (2x exact object-fit: cover|contain cropping, border-radius clipping, opacity & SVG upscaling)
            if (el.tagName === 'IMG') {
                const imgEl = el;
                if (rect.width >= 2 && rect.height >= 2 && imgEl.complete && imgEl.naturalWidth > 0) {
                    let dataUrl = imgEl.src;
                    const isSvgImg = /\.svg(\?|$)/i.test(imgEl.src) || imgEl.src.startsWith('data:image/svg+xml');
                    const fit = (cs.objectFit || 'fill');
                    const borderRadiusPx = parseFloat(scaleBorderRadiusStr(cs.borderRadius, rect.width, rect.height)) || 0;
                    const needsCanvasComposite = isSvgImg ||
                        fit === 'cover' ||
                        fit === 'contain' ||
                        borderRadiusPx > 0.5 ||
                        effectiveOpacity < 0.99 ||
                        (!dataUrl.startsWith('data:image/png') && !dataUrl.startsWith('data:image/jpeg'));
                    if (needsCanvasComposite) {
                        try {
                            const dpr = 2;
                            const cw = Math.max(4, Math.min(3840, Math.ceil(rect.width * dpr)));
                            const ch = Math.max(4, Math.min(2160, Math.ceil(rect.height * dpr)));
                            const c = document.createElement('canvas');
                            c.width = cw;
                            c.height = ch;
                            const ctx = c.getContext('2d');
                            if (ctx) {
                                ctx.clearRect(0, 0, cw, ch);
                                ctx.globalAlpha = Math.max(0, Math.min(1, effectiveOpacity));
                                if (borderRadiusPx > 0.5) {
                                    const r = Math.min(cw / 2, ch / 2, borderRadiusPx * dpr);
                                    ctx.beginPath();
                                    ctx.moveTo(r, 0);
                                    ctx.arcTo(cw, 0, cw, ch, r);
                                    ctx.arcTo(cw, ch, 0, ch, r);
                                    ctx.arcTo(0, ch, 0, 0, r);
                                    ctx.arcTo(0, 0, cw, 0, r);
                                    ctx.closePath();
                                    ctx.clip();
                                }
                                const natW = imgEl.naturalWidth || cw;
                                const natH = imgEl.naturalHeight || ch;
                                const natRatio = natW / natH;
                                const boxRatio = cw / ch;
                                if (fit === 'cover') {
                                    let sx = 0, sy = 0, sw = natW, sh = natH;
                                    if (natRatio > boxRatio) {
                                        sw = natH * boxRatio;
                                        sx = (natW - sw) / 2;
                                    }
                                    else {
                                        sh = natW / boxRatio;
                                        sy = (natH - sh) / 2;
                                    }
                                    ctx.drawImage(imgEl, sx, sy, sw, sh, 0, 0, cw, ch);
                                }
                                else if (fit === 'contain') {
                                    let dw = cw, dh = ch, dx = 0, dy = 0;
                                    if (natRatio > boxRatio) {
                                        dh = cw / natRatio;
                                        dy = (ch - dh) / 2;
                                    }
                                    else {
                                        dw = ch * natRatio;
                                        dx = (cw - dw) / 2;
                                    }
                                    ctx.drawImage(imgEl, 0, 0, natW, natH, dx, dy, dw, dh);
                                }
                                else {
                                    ctx.drawImage(imgEl, 0, 0, cw, ch);
                                }
                                dataUrl = c.toDataURL('image/png');
                            }
                        }
                        catch (_) { }
                    }
                    const uid = nextUid('img');
                    el.setAttribute('data-h2p-uid', uid);
                    items.push({
                        uid,
                        itemType: 'image',
                        rect,
                        zIndex: ++paintOrder,
                        groupUid: activeGroupUid,
                        morphId,
                        anim: activeGroupUid ? undefined : effectiveAnim,
                        sourceTag: 'img',
                        effectiveOpacity,
                        rotationDeg: extractRotationDeg(cs),
                        imageData: {
                            dataUrl,
                            borderRadiusPx,
                            objectFit: fit === 'contain' || fit === 'cover' ? fit : 'fill',
                        },
                    });
                }
                return;
            }
            // 5. Check <table> (Native PowerPoint Table with true grid column-edge widths & full bg/math support)
            if (el.tagName === 'TABLE') {
                const tableEl = el;
                const trList = Array.from(tableEl.querySelectorAll('tr')).filter((tr) => window.getComputedStyle(tr).display !== 'none');
                if (trList.length > 0) {
                    const rowHeightsPx = trList.map((tr) => Math.max(18, tr.getBoundingClientRect().height));
                    // Compute TRUE CSS column boundaries across ALL rows/cells (handles arbitrary rowspan + colspan!)
                    const rawEdges = [];
                    for (const tr of trList) {
                        for (const cell of Array.from(tr.cells)) {
                            const cr = cell.getBoundingClientRect();
                            if (cr.width > 1) {
                                rawEdges.push(cr.left, cr.right);
                            }
                        }
                    }
                    rawEdges.sort((a, b) => a - b);
                    const colEdges = [];
                    for (const x of rawEdges) {
                        if (colEdges.length === 0 || x - colEdges[colEdges.length - 1] > 3) {
                            colEdges.push(x);
                        }
                    }
                    const colWidthsPx = [];
                    for (let i = 0; i < colEdges.length - 1; i++) {
                        const w = Math.round((colEdges[i + 1] - colEdges[i]) * 100) / 100;
                        if (w >= 8)
                            colWidthsPx.push(w);
                    }
                    if (colWidthsPx.length === 0) {
                        colWidthsPx.push(Math.max(24, rect.width));
                    }
                    const tableBg = normColor(cs.backgroundColor);
                    const isOpaqueBg = (bgStr) => Boolean(bgStr) && bgStr !== 'transparent' && bgStr !== 'rgba(0, 0, 0, 0)' && !bgStr.endsWith(', 0)');
                    const rows = trList.map((tr) => {
                        const trBg = normColor(window.getComputedStyle(tr).backgroundColor);
                        const secEl = tr.parentElement;
                        const secBg = secEl && /^(THEAD|TBODY|TFOOT)$/.test(secEl.tagName)
                            ? normColor(window.getComputedStyle(secEl).backgroundColor)
                            : 'rgba(0, 0, 0, 0)';
                        return Array.from(tr.cells).map((cell) => {
                            const cCs = window.getComputedStyle(cell);
                            const { runs } = collectInlineRuns(cell, false, effectiveOpacity, true);
                            const ownBg = normColor(cCs.backgroundColor);
                            const cellBg = isOpaqueBg(ownBg)
                                ? ownBg
                                : isOpaqueBg(trBg)
                                    ? trBg
                                    : isOpaqueBg(secBg)
                                        ? secBg
                                        : isOpaqueBg(tableBg)
                                            ? tableBg
                                            : 'rgba(0, 0, 0, 0)';
                            const vAlignRaw = cCs.verticalAlign.toLowerCase();
                            const valign = vAlignRaw === 'top' ? 'top' : vAlignRaw === 'bottom' ? 'bottom' : 'middle';
                            return {
                                runs,
                                align: normalizeTextAlign(cCs),
                                valign,
                                bgColorStr: cellBg,
                                borderTop: {
                                    width: sc(parseFloat(cCs.borderTopWidth) || 0),
                                    color: normColor(cCs.borderTopColor),
                                    style: cCs.borderTopStyle,
                                },
                                borderBottom: {
                                    width: sc(parseFloat(cCs.borderBottomWidth) || 0),
                                    color: normColor(cCs.borderBottomColor),
                                    style: cCs.borderBottomStyle,
                                },
                                borderLeft: {
                                    width: sc(parseFloat(cCs.borderLeftWidth) || 0),
                                    color: normColor(cCs.borderLeftColor),
                                    style: cCs.borderLeftStyle,
                                },
                                borderRight: {
                                    width: sc(parseFloat(cCs.borderRightWidth) || 0),
                                    color: normColor(cCs.borderRightColor),
                                    style: cCs.borderRightStyle,
                                },
                                paddingPx: {
                                    top: sc(parseFloat(cCs.paddingTop) || 5),
                                    right: sc(parseFloat(cCs.paddingRight) || 8),
                                    bottom: sc(parseFloat(cCs.paddingBottom) || 5),
                                    left: sc(parseFloat(cCs.paddingLeft) || 8),
                                },
                                colSpan: cell.colSpan || 1,
                                rowSpan: cell.rowSpan || 1,
                            };
                        });
                    });
                    const uid = nextUid('table');
                    el.setAttribute('data-h2p-uid', uid);
                    items.push({
                        uid,
                        itemType: 'table',
                        rect,
                        zIndex: ++paintOrder,
                        morphId,
                        anim: effectiveAnim,
                        sourceTag: 'table',
                        effectiveOpacity,
                        tableData: { colWidthsPx, rowHeightsPx, rows },
                    });
                }
                return;
            }
            // 6. Check <pre> Syntax-Highlighted Code Block
            if (el.tagName === 'PRE') {
                if (hasOwnBoxVisuals(el)) {
                    const boxUid = nextUid('box');
                    el.setAttribute('data-h2p-uid', boxUid);
                    items.push({
                        uid: boxUid,
                        itemType: 'container-box',
                        rect,
                        zIndex: ++paintOrder,
                        groupUid: activeGroupUid,
                        sourceTag: 'pre',
                        effectiveOpacity,
                        styleSummary: getVisualStyleSummary(cs, rect, effectiveOpacity),
                    });
                }
                const { runs, unionRect, lineCount } = collectInlineRuns(el, true, effectiveOpacity);
                if (runs.length > 0) {
                    const padLeft = sc(parseFloat(cs.paddingLeft) || 0);
                    const padTop = sc(parseFloat(cs.paddingTop) || 0);
                    const padRight = sc(parseFloat(cs.paddingRight) || 0);
                    const padBottom = sc(parseFloat(cs.paddingBottom) || 0);
                    const innerRect = unionRect || {
                        x: rect.x + padLeft,
                        y: rect.y + padTop,
                        width: Math.max(20, rect.width - padLeft - padRight),
                        height: Math.max(20, rect.height - padTop - padBottom),
                    };
                    const rawLh = parseFloat(cs.lineHeight);
                    const lineHeightPx = Number.isNaN(rawLh)
                        ? sc((parseFloat(cs.fontSize) || 18) * 1.6)
                        : sc(rawLh);
                    items.push({
                        uid: nextUid('code'),
                        itemType: 'text-block',
                        rect: innerRect,
                        zIndex: ++paintOrder,
                        groupUid: activeGroupUid,
                        morphId,
                        anim: activeGroupUid ? undefined : effectiveAnim,
                        sourceTag: 'pre',
                        runs,
                        align: 'left',
                        valign: 'top',
                        lineHeightPx,
                        measuredLineCount: lineCount,
                        isCodeBlock: true,
                    });
                }
                return;
            }
            // 7. Determine logical card grouping for composite containers
            let currentGroupUid = activeGroupUid;
            let createdGroupHere = false;
            if (!activeGroupUid && shouldCreateCardGroup(el, rect)) {
                currentGroupUid = nextUid('grp');
                createdGroupHere = true;
                groups.push({
                    groupUid: currentGroupUid,
                    rect,
                    morphId,
                    anim: effectiveAnim,
                    label: typeof el.className === 'string' && el.className.trim()
                        ? el.className.trim().split(/\s+/)[0]
                        : el.tagName.toLowerCase(),
                });
            }
            // If this element created a group, the group itself carries `effectiveAnim` — children do NOT double-animate!
            const animForSelf = createdGroupHere || activeGroupUid ? undefined : effectiveAnim;
            // 8. Phase A: Emit container visual box (native shape or hybrid shell candidate)
            let emittedBoxOnSelf = false;
            const isVisibleThinBar = (rect.width >= 1 && rect.height >= 6) || (rect.height >= 1 && rect.width >= 6);
            if (el !== slideEl && !isBgClipText(cs) && ((rect.width >= 2 && rect.height >= 2) || isVisibleThinBar)) {
                const styleSummary = getVisualStyleSummary(cs, rect, effectiveOpacity);
                const hasVisibleBg = hasVisibleBackgroundStyle(cs);
                const hasBorder = parseFloat(cs.borderTopWidth) > 0 ||
                    parseFloat(cs.borderRightWidth) > 0 ||
                    parseFloat(cs.borderBottomWidth) > 0 ||
                    parseFloat(cs.borderLeftWidth) > 0;
                const hasShadow = cs.boxShadow && cs.boxShadow !== 'none';
                const hasBackdrop = (cs.backdropFilter && cs.backdropFilter !== 'none') ||
                    Boolean(cs.webkitBackdropFilter);
                if (hasVisibleBg || hasBorder || hasShadow || hasBackdrop) {
                    const boxUid = nextUid('box');
                    el.setAttribute('data-h2p-uid', boxUid);
                    emittedBoxOnSelf = true;
                    items.push({
                        uid: boxUid,
                        itemType: 'container-box',
                        rect,
                        zIndex: ++paintOrder,
                        groupUid: currentGroupUid,
                        morphId: createdGroupHere ? undefined : morphId,
                        anim: animForSelf,
                        sourceTag: el.tagName.toLowerCase(),
                        effectiveOpacity,
                        rotationDeg: extractRotationDeg(cs),
                        styleSummary,
                    });
                }
            }
            // 8B. Emit `::before` pseudo-element (e.g. `.boss::before`, `.comp li::before`, `.timeline::before`, `.slide::before`)
            if (el !== slideEl || !hasStageBackdrop) {
                emitPseudoElement(el, '::before', rect, cs, currentGroupUid, effectiveOpacity, el === slideEl ? undefined : animForSelf);
            }
            // 9. Phase B: Emit pure rich-text block OR recurse into mixed/element children
            if (el !== slideEl && isPureRichTextBlock(el)) {
                const { runs, unionRect, lineCount } = collectInlineRuns(el, false, effectiveOpacity);
                if (runs.length > 0 && unionRect) {
                    const align = normalizeTextAlign(cs);
                    const fontSizePx = sc(parseFloat(cs.fontSize) || 16);
                    const rawLh = parseFloat(cs.lineHeight);
                    const lineHeightPx = Number.isNaN(rawLh) ? fontSizePx * 1.3 : sc(rawLh);
                    // If this leaf element had BOTH its own pill/button/chip box AND text (and isn't already grouped),
                    // group the box + text together so buttons/chips drag and animate as a single unit!
                    let leafGroupUid = currentGroupUid;
                    if (emittedBoxOnSelf && !leafGroupUid) {
                        leafGroupUid = nextUid('grp');
                        const prevBoxIdx = items.length - 1;
                        const prevBox = items[prevBoxIdx];
                        if (prevBox && prevBox.itemType === 'container-box') {
                            prevBox.groupUid = leafGroupUid;
                            prevBox.morphId = undefined;
                            prevBox.anim = undefined;
                        }
                        groups.push({
                            groupUid: leafGroupUid,
                            rect,
                            morphId,
                            anim: effectiveAnim,
                            label: el.tagName.toLowerCase(),
                        });
                    }
                    items.push({
                        uid: nextUid('txt'),
                        itemType: 'text-block',
                        rect: unionRect,
                        zIndex: ++paintOrder,
                        groupUid: leafGroupUid,
                        morphId: !emittedBoxOnSelf && !createdGroupHere ? morphId : undefined,
                        anim: !emittedBoxOnSelf && !leafGroupUid ? effectiveAnim : undefined,
                        sourceTag: el.tagName.toLowerCase(),
                        runs,
                        align,
                        valign: lineCount >= 2 ? 'top' : 'middle',
                        lineHeightPx,
                        measuredLineCount: lineCount,
                    });
                }
                emitPseudoElement(el, '::after', rect, cs, currentGroupUid, effectiveOpacity, animForSelf);
                return;
            }
            // Mixed or layout container: propagate `effectiveAnim` to direct visible children when NOT grouped!
            const shouldPropagateAnim = !createdGroupHere && !activeGroupUid && Boolean(effectiveAnim);
            const visibleElementChildren = Array.from(el.children).filter((c) => {
                if (!(c instanceof HTMLElement))
                    return false;
                const cCs = window.getComputedStyle(c);
                return cCs.display !== 'none' && cCs.visibility !== 'hidden';
            });
            const shouldMicroStagger = shouldPropagateAnim &&
                visibleElementChildren.length >= 3 &&
                visibleElementChildren.every((c) => hasOwnBoxVisuals(c));
            // Mixed or layout container:
            // Per CSS 2.1 §9.2.1.1 (Anonymous Block Boxes), in normal-flow containers (non-flex/grid),
            // contiguous runs of inline nodes (#text, <sup>, <sub>, <strong>, <span>, <br>, inline math)
            // that sit adjacent to block children belong to ONE unified inline paragraph rather than
            // shattering into overlapping per-node floating textboxes!
            const parentIsFlexOrGrid = cs.display.includes('flex') || cs.display.includes('grid');
            function isAnonymousInlineFlowNode(node) {
                if (parentIsFlexOrGrid)
                    return false;
                if (node.nodeType === Node.TEXT_NODE)
                    return true;
                if (node.nodeType !== Node.ELEMENT_NODE)
                    return false;
                const cEl = node;
                if (cEl.getAttribute('data-h2p-ui-chrome') === 'true')
                    return false;
                if (cEl.tagName === 'BR')
                    return true;
                const cCs = window.getComputedStyle(cEl);
                if (cCs.display === 'none' || cCs.visibility === 'hidden')
                    return true;
                if (parseOpacity(cCs.opacity, 1) <= 0.01)
                    return true;
                if (isInlineMathElement(cEl))
                    return true;
                if (!cCs.display.startsWith('inline'))
                    return false;
                if (hasOwnBoxVisuals(cEl))
                    return false;
                if (cEl.classList.contains('katex-display') ||
                    cEl.tagName === 'SVG' ||
                    cEl.tagName === 'IMG' ||
                    cEl.tagName === 'TABLE' ||
                    cEl.tagName === 'PRE' ||
                    cEl.tagName === 'CANVAS' ||
                    cEl.tagName === 'IFRAME' ||
                    cEl.tagName === 'VIDEO' ||
                    cEl.tagName === 'HR') {
                    return false;
                }
                return isPureRichTextBlock(cEl);
            }
            const inlineBuffer = [];
            function flushInlineBuffer() {
                if (inlineBuffer.length === 0)
                    return;
                const slice = inlineBuffer.splice(0, inlineBuffer.length);
                const { runs, unionRect, lineCount } = collectInlineRunsFromNodes(el, slice, false, effectiveOpacity);
                if (runs.length > 0 && unionRect) {
                    const fontSizePx = sc(parseFloat(cs.fontSize) || 16);
                    const rawLh = parseFloat(cs.lineHeight);
                    items.push({
                        uid: nextUid('txt'),
                        itemType: 'text-block',
                        rect: unionRect,
                        zIndex: ++paintOrder,
                        groupUid: currentGroupUid,
                        anim: shouldPropagateAnim ? effectiveAnim : undefined,
                        sourceTag: `${el.tagName.toLowerCase()}#inline`,
                        runs,
                        align: normalizeTextAlign(cs),
                        valign: lineCount >= 2 ? 'top' : 'middle',
                        lineHeightPx: Number.isNaN(rawLh) ? fontSizePx * 1.3 : sc(rawLh),
                        measuredLineCount: lineCount,
                    });
                }
            }
            let elementChildIdx = 0;
            for (const childNode of Array.from(el.childNodes)) {
                if (isAnonymousInlineFlowNode(childNode)) {
                    inlineBuffer.push(childNode);
                    continue;
                }
                flushInlineBuffer();
                if (childNode.nodeType === Node.TEXT_NODE) {
                    const rawTxt = (childNode.nodeValue || '').replace(/\s+/g, ' ').trim();
                    const txt = applyTextTransform(rawTxt, cs.textTransform);
                    if (txt) {
                        const range = document.createRange();
                        range.selectNodeContents(childNode);
                        const r = range.getBoundingClientRect();
                        if (r.width > 0.5 && r.height > 0.5) {
                            const fontSizePx = sc(parseFloat(cs.fontSize) || 16);
                            const rawLh = parseFloat(cs.lineHeight);
                            const lineCount = Math.max(1, range.getClientRects().length);
                            items.push({
                                uid: nextUid('txt'),
                                itemType: 'text-block',
                                rect: relBox(r),
                                zIndex: ++paintOrder,
                                groupUid: currentGroupUid,
                                anim: shouldPropagateAnim ? effectiveAnim : undefined,
                                sourceTag: '#text',
                                runs: [
                                    {
                                        text: txt,
                                        fontFamily: cs.fontFamily,
                                        fontSizePx,
                                        fontWeight: parseInt(cs.fontWeight, 10) || 400,
                                        italic: cs.fontStyle === 'italic',
                                        underline: false,
                                        strike: false,
                                        colorStr: normColor(cs.color),
                                        opacity: effectiveOpacity,
                                        letterSpacingPx: Number.isNaN(parseFloat(cs.letterSpacing))
                                            ? 0
                                            : sc(parseFloat(cs.letterSpacing)),
                                    },
                                ],
                                align: normalizeTextAlign(cs),
                                valign: lineCount >= 2 ? 'top' : 'middle',
                                lineHeightPx: Number.isNaN(rawLh) ? fontSizePx * 1.3 : sc(rawLh),
                                measuredLineCount: lineCount,
                            });
                        }
                    }
                }
                else if (childNode.nodeType === Node.ELEMENT_NODE) {
                    const childEl = childNode;
                    let childInheritedAnim;
                    if (shouldPropagateAnim && effectiveAnim) {
                        const staggerBump = shouldMicroStagger ? Math.min(360, elementChildIdx * 45) : 0;
                        childInheritedAnim = {
                            ...effectiveAnim,
                            delayMs: effectiveAnim.delayMs + staggerBump,
                        };
                        elementChildIdx++;
                    }
                    visitElement(childEl, currentGroupUid, effectiveOpacity, childInheritedAnim);
                }
            }
            flushInlineBuffer();
            // 8C. Emit `::after` pseudo-element (e.g. `.stat::after` top colored accent stripe)
            if (el !== slideEl || !hasStageBackdrop) {
                emitPseudoElement(el, '::after', rect, cs, currentGroupUid, effectiveOpacity, el === slideEl ? undefined : animForSelf);
            }
        }
        // Visit slide content
        visitElement(slideEl, undefined, 1, undefined);
        // Visit persistent non-interactive stage chrome siblings (e.g. `.brand`, `.pageno`, `.footer`, `.progress`)
        for (const sib of stageForegroundSiblings) {
            visitElement(sib, undefined, 1, undefined);
        }
        return {
            cssScale,
            slideStyleSummary,
            hasDecorBackdrop,
            hasStageBackdrop,
            items,
            groups,
        };
    })
