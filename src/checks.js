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
    const parts = [];
    let node = el;
    while (node && node.nodeType === 1 && parts.length < 5) {
      if (node.id && /^[A-Za-z][\w-]*$/.test(node.id)) {
        parts.unshift(`${node.localName}#${node.id}`);
        break;
      }
      let part = node.localName;
      const cls = [...node.classList].filter((c) => /^[A-Za-z_-][\w-]*$/.test(c)).slice(0, 2);
      if (cls.length) part += '.' + cls.join('.');
      const parent = node.parentElement;
      if (parent) {
        const same = [...parent.children].filter((c) => c.localName === node.localName);
        if (same.length > 1) part += `:nth-of-type(${same.indexOf(node) + 1})`;
      }
      parts.unshift(part);
      if (node === root || node === document.body) break;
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
  if (overflowPx > 1) {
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
        'error',
        el,
        `Arabic text has letter-spacing: ${cs.letterSpacing}, which pulls joined letters apart.`,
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

    // unisolated-ltr: phone numbers, emails and URLs sitting inside RTL text
    if (hasRtlText && cs.direction === 'rtl') {
      const m =
        text.match(/\+\d[\d\s().-]{6,}\d/) ||
        text.match(/[\w.+-]+@[\w-]+\.[\w.-]+/) ||
        text.match(/https?:\/\/\S+/);
      if (m) {
        add(
          'unisolated-ltr',
          'warning',
          el,
          `"${m[0].trim()}" sits inside right-to-left text without isolation, so its characters can be reordered on screen.`,
          'Wrap it in <bdi> or <span dir="ltr">.',
        );
      }
    }

    // unmirrored-icon
    if (cs.direction === 'rtl' && ['svg', 'img', 'i', 'span', 'use'].includes(el.localName)) {
      const hint = [
        el.getAttribute('class'),
        el.getAttribute('aria-label'),
        el.getAttribute('alt'),
        el.getAttribute('data-icon'),
        el.getAttribute('src'),
        el.getAttribute('href'),
        el.getAttribute('xlink:href'),
      ]
        .filter(Boolean)
        .join(' ');
      if (ICON_HINT.test(hint)) {
        const mirrored = (node) => {
          for (let n = node, i = 0; n && i < 3; n = n.parentElement, i++) {
            const t = getComputedStyle(n).transform;
            if (t && t !== 'none') {
              const mm = t.match(/matrix\(([^,]+),/);
              if (mm && parseFloat(mm[1]) < 0) return true;
            }
            if (getComputedStyle(n).scale && getComputedStyle(n).scale.startsWith('-')) return true;
          }
          return false;
        };
        if (!mirrored(el)) {
          add(
            'unmirrored-icon',
            'warning',
            el,
            'Directional icon (arrow/chevron/back/next) is not mirrored in right-to-left layout.',
            'Flip it under [dir="rtl"] with transform: scaleX(-1), or swap to the opposite icon.',
          );
        }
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
  'letter-spacing-arabic': { severity: 'error', summary: 'letter-spacing on Arabic text breaks letter joining' },
  'rtl-field-in-ltr': { severity: 'error', summary: 'Text field with RTL content but left-to-right direction' },
  'physical-text-align': { severity: 'warning', summary: 'RTL text forced to text-align: left' },
  'italic-arabic': { severity: 'warning', summary: 'Faux italic applied to Arabic text' },
  'ltr-field-in-rtl': { severity: 'warning', summary: 'Email/phone/URL field without dir="ltr"' },
  'unisolated-ltr': { severity: 'warning', summary: 'Phone number, email or URL not isolated inside RTL text' },
  'unmirrored-icon': { severity: 'warning', summary: 'Arrow/chevron icon not flipped in RTL' },
};
