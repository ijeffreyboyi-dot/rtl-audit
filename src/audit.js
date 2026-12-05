import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { runChecks } from './checks.js';

export const VIEWPORTS = {
  mobile: { name: 'mobile', width: 390, height: 844 },
  tablet: { name: 'tablet', width: 820, height: 1180 },
  desktop: { name: 'desktop', width: 1280, height: 800 },
};

/** Turn "mobile", "desktop" or "1024x768" into a viewport object. */
export function parseViewport(v) {
  if (typeof v === 'object') return v;
  if (VIEWPORTS[v]) return VIEWPORTS[v];
  const m = /^(\d+)x(\d+)$/.exec(String(v));
  if (m && Number(m[1]) > 0 && Number(m[2]) > 0) return { name: v, width: Number(m[1]), height: Number(m[2]) };
  throw new Error(`Unknown viewport "${v}". Use mobile, tablet, desktop or WIDTHxHEIGHT.`);
}

/** Accept a URL or a local HTML file path. */
export function toUrl(target) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) return target;
  if (/^(localhost|127(\.\d{1,3}){3}|0\.0\.0\.0|\[::1\])(:\d+)?([/?#]|$)/i.test(target)) return 'http://' + target;
  const p = resolve(target);
  if (existsSync(p)) return pathToFileURL(p).href;
  // A bare host such as example.sa or 10.0.0.5:8080, but not a missing local .html file.
  if (!/\.x?html?$/i.test(target) && /^([a-z0-9-]+\.)+[a-z0-9-]{2,}(:\d+)?([/?#]|$)/i.test(target)) {
    return 'https://' + target;
  }
  throw new Error(`"${target}" is not a URL and no such file exists.`);
}

export async function launchBrowser({ executablePath } = {}) {
  const path = executablePath || process.env.RTL_AUDIT_CHROME || process.env.CHROME_PATH;
  if (path) return chromium.launch({ executablePath: path });
  const errors = [];
  for (const opts of [{}, { channel: 'chrome' }, { channel: 'msedge' }]) {
    try {
      return await chromium.launch(opts);
    } catch (e) {
      errors.push(e.message.split('\n')[0]);
    }
  }
  throw new Error(
    'Could not start a browser. Install Google Chrome, run "npx playwright install chromium", ' +
      'or pass --chrome <path-to-chrome>.\n  ' + errors.join('\n  '),
  );
}

/**
 * Audit one page.
 * @param {string} target URL or path to a local .html file
 * @param {object} [options]
 * @param {boolean} [options.forceRtl] set dir="rtl" lang="ar" before checking (preview a translation)
 * @param {Array<string|object>} [options.viewports] default: mobile and desktop
 * @param {string[]} [options.ignore] rule ids to skip
 * @param {boolean} [options.screenshots] capture an annotated full-page PNG per viewport
 * @param {number} [options.waitMs] extra settle time after load (default 300)
 * @param {number} [options.timeout] navigation timeout in ms (default 30000)
 * @param {import('playwright-core').Browser} [options.browser] reuse an open browser
 * @param {string} [options.executablePath] Chrome/Chromium binary
 */
export async function audit(target, options = {}) {
  const url = toUrl(target);
  const viewports = (options.viewports?.length ? options.viewports : ['mobile', 'desktop']).map(parseViewport);
  const ownBrowser = !options.browser;
  const browser = options.browser || (await launchBrowser(options));
  const perViewport = [];
  let meta = null;

  try {
    for (const vp of viewports) {
      const context = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
      const page = await context.newPage();
      try {
        const response = await page.goto(url, { waitUntil: 'load', timeout: options.timeout ?? 30000 });
        // A 404 or 500 page is not the page the user meant to audit; report it as a failed load.
        if (response && response.status() >= 400) {
          throw new Error(`server answered HTTP ${response.status()} for ${url}`);
        }
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
        if (options.forceRtl) {
          await page.evaluate(() => {
            document.documentElement.setAttribute('dir', 'rtl');
            document.documentElement.setAttribute('lang', 'ar');
          });
        }
        await page.waitForTimeout(options.waitMs ?? 300);
        const result = await page.evaluate(runChecks, { ignore: options.ignore || [], maxPerRule: options.maxPerRule ?? 25 });
        meta = meta || result.meta;
        let screenshot;
        if (options.screenshots) {
          await page.evaluate((findings) => {
            // Custom element names and !important inline styles, so the page's own CSS
            // (even rules marked !important) cannot hide or restyle the overlay.
            const css = (el, rules) => {
              for (const [k, v] of Object.entries(rules)) el.style.setProperty(k, String(v), 'important');
            };
            const base = { all: 'initial', display: 'block', position: 'absolute', 'pointer-events': 'none', direction: 'ltr' };
            const pageWidth = Math.max(document.documentElement.scrollWidth, document.documentElement.clientWidth);
            const layer = document.createElement('rtl-audit-layer');
            css(layer, { ...base, left: '0px', top: '0px', width: '0px', height: '0px', 'z-index': 2147483647 });
            findings.forEach((f) => {
              if (!f.box) return;
              const c = f.severity === 'error' ? '#e5484d' : '#f5a623';
              const box = document.createElement('rtl-audit-box');
              css(box, {
                ...base,
                left: `${f.box.x}px`,
                top: `${f.box.y}px`,
                width: `${Math.max(f.box.width, 6)}px`,
                height: `${Math.max(f.box.height, 6)}px`,
                outline: `3px solid ${c}`,
                'background-color': `${c}22`,
              });
              const label = document.createElement('rtl-audit-label');
              label.textContent = f.rule;
              css(label, {
                ...base,
                top: `${Math.max(f.box.y - 19, 0)}px`,
                'background-color': c,
                color: '#fff',
                font: 'bold 11px/15px system-ui, sans-serif',
                padding: '1px 5px',
                'border-radius': '3px',
                'white-space': 'nowrap',
              });
              layer.append(box, label);
              // Keep the label inside the page: start at the box's left edge, clamped to the page width.
              const left = Math.min(Math.max(f.box.x, 0), Math.max(pageWidth - label.offsetWidth - 2, 0));
              css(label, { left: `${left}px` });
            });
            // Attach to <html>: a positioned or offset <body> would shift every box.
            document.documentElement.appendChild(layer);
            // Labels are measured after the layer is in the document.
            for (const label of layer.querySelectorAll('rtl-audit-label')) {
              const box = label.previousElementSibling;
              const x = parseFloat(box.style.getPropertyValue('left'));
              css(label, { left: `${Math.min(Math.max(x, 0), Math.max(pageWidth - label.offsetWidth - 2, 0))}px` });
            }
          }, result.findings);
          screenshot = (await page.screenshot({ fullPage: true, type: 'png' })).toString('base64');
        }
        perViewport.push({ viewport: vp, findings: result.findings, screenshot });
      } finally {
        await context.close();
      }
    }
  } finally {
    if (ownBrowser) await browser.close();
  }

  // Merge the same issue seen at several viewports into one finding.
  const merged = new Map();
  for (const { viewport, findings } of perViewport) {
    for (const f of findings) {
      const key = `${f.rule}|${f.selector}`;
      if (merged.has(key)) {
        const seen = merged.get(key).viewports;
        if (!seen.includes(viewport.name)) seen.push(viewport.name);
      }
      else merged.set(key, { ...f, viewports: [viewport.name] });
    }
  }
  const findings = [...merged.values()].sort(
    (a, b) => (a.severity === b.severity ? a.rule.localeCompare(b.rule) : a.severity === 'error' ? -1 : 1),
  );

  return {
    target,
    url,
    forceRtl: !!options.forceRtl,
    meta,
    findings,
    viewports: perViewport.map(({ viewport, findings, screenshot }) => ({
      ...viewport,
      count: findings.length,
      findings,
      screenshot,
    })),
    summary: {
      errors: findings.filter((f) => f.severity === 'error').length,
      warnings: findings.filter((f) => f.severity === 'warning').length,
    },
  };
}
