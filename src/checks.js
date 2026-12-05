/**
 * In-page checks. `runChecks` is serialized and executed inside the browser
 * page by Playwright, so it must be fully self-contained: no imports, no
 * references to anything outside its own body.
 *
 * @param {{ ignore?: string[], maxPerRule?: number }} options
 * @returns {{ findings: Finding[], meta: object }}
 */
export function runChecks(options = {}) {
  const ignore = new Set(options.ignore || []);
  const maxPerRule = options.maxPerRule ?? 25;

  // Scripts written right-to-left (Hebrew, Arabic, Syriac, Thaana, NKo, ...).
  const RTL_CHAR = /[֐-ࣿיִ-﷿ﹰ-﻿]/;
  const RTL_CHAR_G = /[֐-ࣿיִ-﷿ﹰ-﻿]/g;
  // Arabic-script letters only: these join to each other, so spacing breaks them.
  const ARABIC_CHAR = /[؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-﻿]/;
  const LATIN_CHAR_G = /[A-Za-zÀ-ɏ]/g;
  const RTL_LANG = /^(ar|arc|ckb|dv|fa|he|iw|ks|ku-arab|ps|sd|ug|ur|yi)(-|$)/i;

  const counts = {};
  const findings = [];
  const root = document.documentElement;
  const viewportWidth = root.clientWidth;

  function add(rule, severity, el, message, detail) {
    if (ignore.has(rule)) return;
    counts[rule] = (counts[rule] || 0) + 1;
    if (counts[rule] > maxPerRule) return;
    let box = null;
    if (el && el.getBoundingClientRect) {
      const r = el.getBoundingClientRect();
      box = {
        x: Math.round(r.left + window.scrollX),
        y: Math.round(r.top + window.scrollY),
        width: Math.round(r.width),
        height: Math.round(r.height),
      };
    }
    findings.push({
      rule,
      severity,
      selector: el ? selectorFor(el) : 'html',
      message,
      detail: detail || undefined,
      snippet: el ? snippetFor(el) : undefined,
      box,
    });
  }

  function selectorFor(el) {
    if (!(el instanceof Element)) return '';
    const esc = (v) => (window.CSS && CSS.escape ? CSS.escape(v) : v);
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1) {
      if (node.id && document.querySelectorAll(`#${esc(node.id)}`).length === 1) {
        parts.unshift(`${node.localName}#${esc(node.id)}`);
        break;
      }
      let part = node.localName;
      const cls = [...node.classList].slice(0, 2).map(esc);
      if (cls.length) part += '.' + cls.join('.');
      const parent = node.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.localName === node.localName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      if (node === root || node === document.body) break;
      // Stop as soon as the path is short enough to read and still unique.
      if (parts.length >= 3) {
        try {
          if (document.querySelectorAll(parts.join(' > ')).length === 1) break;
        } catch {
          /* keep climbing */
        }
      }
      node = parent;
    }
    return parts.join(' > ');
  }

  function snippetFor(el) {
    const text = (el.textContent || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '')
      .replace(/\s+/g, ' ')
      .trim();
    return text.length > 80 ? text.slice(0, 77) + '...' : text || undefined;
  }

  function isVisible(el) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && parseFloat(cs.opacity) > 0;
  }

  function ownText(el) {
    let t = '';
    for (const n of el.childNodes) if (n.nodeType === 3) t += n.nodeValue;
    return t;
  }

  const all = [...document.body.querySelectorAll('*')].filter(
    (el) => !['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK'].includes(el.tagName),
  );

  // ---- page-level facts -------------------------------------------------
  const bodyText = document.body.innerText || '';
  const rtlLetters = (bodyText.match(RTL_CHAR_G) || []).length;
  const latinLetters = (bodyText.match(LATIN_CHAR_G) || []).length;
  const rtlShare = rtlLetters + latinLetters ? rtlLetters / (rtlLetters + latinLetters) : 0;
  const lang = root.getAttribute('lang') || '';
  const pageDir = getComputedStyle(document.body).direction;

  // ---- rule: missing-dir -----------------------------------------------
  const declaredDir = root.getAttribute('dir') || document.body.getAttribute('dir');
  if (!declaredDir && (RTL_LANG.test(lang) || rtlShare > 0.5)) {
    add(
      'missing-dir',
      'error',
      null,
      `Page is ${RTL_LANG.test(lang) ? `lang="${lang}"` : `${Math.round(rtlShare * 100)}% right-to-left text`} but <html> has no dir attribute.`,
      'Add dir="rtl" to <html>. CSS direction alone does not flip table columns, form controls or screen-reader order.',
    );
  }

  // ---- rule: horizontal-overflow ---------------------------------------
  const scroller = document.scrollingElement || root;
  const overflowPx = scroller.scrollWidth - viewportWidth;
  const scrollsLeft = getComputedStyle(root).direction === 'rtl' || pageDir === 'rtl';
  // overflow-x: hidden or clip on <html> (or on <body>, which propagates to the viewport) stops sideways scrolling.
  const clipsX = (n) => ['hidden', 'clip'].includes(getComputedStyle(n).overflowX);
  const pageScrollsX = !clipsX(root) && !(getComputedStyle(root).overflowX === 'visible' && clipsX(document.body));
  const isFixed = (n) => {
    for (let p = n; p && p !== root; p = p.parentElement) if (getComputedStyle(p).position === 'fixed') return true;
    return false;
  };
  if (overflowPx > 1 && pageScrollsX) {
    const reported = [];
    for (const el of all) {
      if (reported.some((r) => r.contains(el))) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      const left = r.left + window.scrollX;
      const right = r.right + window.scrollX;
      // Browsers only let you scroll toward the end side: left in RTL, right in LTR.
      const sticksOut = scrollsLeft ? left < -1 : right > viewportWidth + 1;
      if (!sticksOut) continue;
      // Fixed elements never make the page scroll.
      if (isFixed(el)) continue;
      // Skip anything inside a box that clips horizontal overflow.
      let clipped = false;
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const ox = getComputedStyle(p).overflowX;
        if (ox !== 'visible') { clipped = true; break; }
      }
      if (clipped) continue;
      reported.push(el);
      const side = scrollsLeft ? `${Math.round(-left)}px past the left edge` : `${Math.round(right - viewportWidth)}px past the right edge`;
      add(
        'horizontal-overflow',
        'error',
        el,
        `Element sticks out ${side}, so the page scrolls sideways.`,
        'Often caused by left/right offsets, translateX() or margins that were written for LTR. Use inset-inline-start, margin-inline-* or flip the transform under [dir="rtl"].',
      );
    }
    if (!reported.length) {
      add('horizontal-overflow', 'error', null, `Page is ${overflowPx}px wider than the viewport and scrolls sideways.`);
    }
  }

  // ---- per-element rules ------------------------------------------------
  const ICON_HINT = /(arrow|chevron|caret|angle|triangle)[-_ ]?(left|right|back|forward|next|prev(ious)?)|\b(back|forward|next|prev(ious)?)[-_ ]?(arrow|icon|chevron)\b/i;
  const ICON_TAGS = ['svg', 'img', 'i', 'span', 'use'];
  const iconHint = (n) =>
    ['class', 'aria-label', 'alt', 'data-icon', 'src', 'href', 'xlink:href']
      .map((a) => n.getAttribute(a))
      .filter(Boolean)
      .join(' ');
  // The element's own transform, built in CSS order: rotate, then scale, then transform.
  const ownMatrix = (n) => {
    const c = getComputedStyle(n);
    let m = new DOMMatrix();
    if (c.rotate && c.rotate !== 'none') {
      const parts = c.rotate.trim().split(/\s+/);
      const angle = parts.pop();
      const deg = parseFloat(angle) * ({ deg: 1, rad: 180 / Math.PI, turn: 360, grad: 0.9 }[angle.replace(/[-\d.]/g, '')] ?? 1);
      const axis = parts.length === 0 || parts[0] === 'z' ? [0, 0, 1] : parts[0] === 'x' ? [1, 0, 0] : parts[0] === 'y' ? [0, 1, 0] : parts.map(Number);
      m = m.rotateAxisAngle(axis[0], axis[1], axis[2], deg);
    }
    if (c.scale && c.scale !== 'none') {
      const [sx, sy = sx] = c.scale.trim().split(/\s+/).map(parseFloat);
      m = m.scale(sx, sy);
    }
    if (c.transform && c.transform !== 'none') m = m.multiply(new DOMMatrix(c.transform));
    return m;
  };
  // Combined orientation of an icon: three ancestors, the element, and an svg/img inside it.
  const iconMatrix = (el) => {
    const chain = [];
    for (let p = el.parentElement, i = 0; p && i < 3; p = p.parentElement, i++) chain.unshift(p);
    chain.push(el);
    const inner = el.querySelector && el.querySelector('svg, img');
    if (inner) chain.push(inner);
    return chain.reduce((acc, n) => acc.multiply(ownMatrix(n)), new DOMMatrix());
  };

  const iconCandidates = [];
  for (const el of all) {
    if (!isVisible(el)) continue;
    const cs = getComputedStyle(el);
    const text = ownText(el);
    const hasRtlText = RTL_CHAR.test(text);
    const hasArabicText = ARABIC_CHAR.test(text);
    const tag = el.tagName;

    // physical-text-align
    if (hasRtlText && cs.direction === 'rtl' && cs.textAlign === 'left') {
      add(
        'physical-text-align',
        'warning',
        el,
        'Right-to-left text is forced to align left.',
        'Use text-align: start (or end) so alignment follows the writing direction.',
      );
    }

    // letter-spacing-arabic
    if (hasArabicText && cs.letterSpacing !== 'normal' && Math.abs(parseFloat(cs.letterSpacing)) > 0.01) {
      add(
        'letter-spacing-arabic',
        'warning',
        el,
        `Arabic text has letter-spacing: ${cs.letterSpacing}. Chrome and Firefox ignore it for Arabic, but Safari spaces the letters apart and breaks their joins.`,
        'Set letter-spacing: normal for Arabic-script text (for example with :lang(ar) or [dir="rtl"]).',
      );
    }

    // synthetic-italic-arabic
    if (hasArabicText && (cs.fontStyle === 'italic' || cs.fontStyle.startsWith('oblique'))) {
      add(
        'italic-arabic',
        'warning',
        el,
        'Arabic text is set in italic. Arabic has no italic tradition and browsers fake it by slanting the glyphs.',
        'Use weight or colour for emphasis in Arabic, and reset font-style: normal under :lang(ar).',
      );
    }

    // text-transform on Arabic is harmless; uppercase on mixed text is not checked.

    // form controls
    if (tag === 'INPUT' || tag === 'TEXTAREA') {
      const type = (el.getAttribute('type') || 'text').toLowerCase();
      const dirAttr = el.getAttribute('dir');
      const sample = (el.value || '') + ' ' + (el.getAttribute('placeholder') || '');
      if (['email', 'tel', 'url'].includes(type) && cs.direction === 'rtl' && !dirAttr) {
        add(
          'ltr-field-in-rtl',
          'warning',
          el,
          `<input type="${type}"> inherits right-to-left direction, so "+", "@" and "/" jump to the wrong end while typing.`,
          'Add dir="ltr" to email, phone and URL fields (keep the label right-to-left).',
        );
      }
      if (['text', 'search', ''].includes(type) || tag === 'TEXTAREA') {
        if (RTL_CHAR.test(sample) && cs.direction === 'ltr' && dirAttr !== 'auto') {
          add(
            'rtl-field-in-ltr',
            'error',
            el,
            'Field contains right-to-left text but its direction is ltr, so typing Arabic or Hebrew will look scrambled.',
            'Add dir="auto" (or dir="rtl") to the field.',
          );
        }
      }
    }

    // unmirrored-icon: report only the outermost element that names the icon
    if (cs.direction === 'rtl' && ICON_TAGS.includes(el.localName) && ICON_HINT.test(iconHint(el))) {
      let outer = false;
      for (let p = el.parentElement, i = 0; p && i < 3; p = p.parentElement, i++) {
        if (ICON_TAGS.includes(p.localName) && ICON_HINT.test(iconHint(p))) outer = true;
      }
      if (!outer) {
        const m = iconMatrix(el);
        // An icon rotated to point up or down has no left/right direction to mirror.
        if (Math.abs(m.a) >= Math.abs(m.b) && m.a > 0) iconCandidates.push(el);
      }
    }
  }

  // An icon that points the same way in both directions was never mirrored. If the site
  // already turns it for right-to-left (say an arrow rotated 180deg only in LTR), switching
  // the page to LTR changes its orientation, and it is left alone.
  if (iconCandidates.length) {
    const html = document.documentElement;
    const oldDir = html.getAttribute('dir');
    html.setAttribute('dir', 'ltr');
    let ltrSigns;
    try {
      ltrSigns = iconCandidates.map((el) => Math.sign(iconMatrix(el).a));
    } finally {
      if (oldDir === null) html.removeAttribute('dir');
      else html.setAttribute('dir', oldDir);
    }
    iconCandidates.forEach((el, i) => {
      if (ltrSigns[i] <= 0) return;
      add(
        'unmirrored-icon',
        'warning',
        el,
        'Directional icon (arrow/chevron/back/next) is not mirrored in right-to-left layout.',
        'Flip it under [dir="rtl"] with transform: scaleX(-1), or swap to the opposite icon.',
      );
    });
  }

  // ---- rule: unisolated-ltr -------------------------------------------
  // Measure where the browser draws the first and last character of each phone
  // number, URL and email. If the first is drawn to the right of the last, the
  // bidi algorithm has reordered it on screen.
  const LTR_RUN = /\+\d[\d\s().-]{5,}\d|https?:\/\/[^\s<>"'«»]+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
  const SKIP_HOSTS = 'script,style,noscript,template,textarea,code,pre,kbd,samp';
  const flagged = new Set();
  const charRect = (node, i) => {
    const range = document.createRange();
    range.setStart(node, i);
    range.setEnd(node, i + 1);
    return range.getBoundingClientRect();
  };
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let measured = 0;
  for (let t = walker.nextNode(); t && measured < 2000; t = walker.nextNode()) {
    const host = t.parentElement;
    if (!host || flagged.has(host) || host.closest(SKIP_HOSTS) || !isVisible(host)) continue;
    LTR_RUN.lastIndex = 0;
    let m;
    while ((m = LTR_RUN.exec(t.data))) {
      measured++;
      // Sentence punctuation after a URL or email belongs to the sentence, not the run.
      const run = m[0].replace(/[.,;:!?)\]]+$/, '');
      if (run.length < 2) continue;
      const first = charRect(t, m.index);
      const last = charRect(t, m.index + run.length - 1);
      if (!first.width || !last.width) continue;
      // A run that wraps onto another line cannot be compared left to right.
      if (Math.abs(first.top - last.top) > first.height / 2) continue;
      if (first.left > last.left + 0.5) {
        flagged.add(host);
        add(
          'unisolated-ltr',
          'warning',
          host,
          `"${run}" is drawn out of order (its first character appears after its last), because it is not isolated from the right-to-left text around it.`,
          'Wrap it in <bdi> or give it dir="ltr".',
        );
        break;
      }
    }
  }

  return {
    findings,
    meta: {
      url: location.href,
      lang,
      dir: declaredDir || null,
      computedDirection: pageDir,
      rtlShare: Math.round(rtlShare * 100) / 100,
      viewportWidth,
      truncated: Object.fromEntries(Object.entries(counts).filter(([, n]) => n > maxPerRule)),
    },
  };
}

/** Rule metadata for docs, reports and --list-rules. */
export const RULES = {
  'missing-dir': { severity: 'error', summary: 'RTL page without dir="rtl" on <html>' },
  'horizontal-overflow': { severity: 'error', summary: 'Elements pushed off-screen so the page scrolls sideways' },
  'letter-spacing-arabic': { severity: 'warning', summary: 'letter-spacing on Arabic text (Safari breaks the letter joins)' },
  'rtl-field-in-ltr': { severity: 'error', summary: 'Text field with RTL content but left-to-right direction' },
  'physical-text-align': { severity: 'warning', summary: 'RTL text forced to text-align: left' },
  'italic-arabic': { severity: 'warning', summary: 'Faux italic applied to Arabic text' },
  'ltr-field-in-rtl': { severity: 'warning', summary: 'Email/phone/URL field without dir="ltr"' },
  'unisolated-ltr': { severity: 'warning', summary: 'Phone number, email or URL drawn out of order inside RTL text' },
  'unmirrored-icon': { severity: 'warning', summary: 'Arrow/chevron icon not flipped in RTL' },
};
