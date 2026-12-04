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
  if (m) return { name: v, width: Number(m[1]), height: Number(m[2]) };
  throw new Error(`Unknown viewport "${v}". Use mobile, tablet, desktop or WIDTHxHEIGHT.`);
}

/** Accept a URL or a local HTML file path. */
export function toUrl(target) {
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(target)) return target;
  if (/^localhost(:\d+)?(\/|$)/.test(target)) return 'http://' + target;
  const p = resolve(target);
  if (existsSync(p)) return pathToFileURL(p).href;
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
        await page.goto(url, { waitUntil: 'load', timeout: options.timeout ?? 30000 });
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
            const layer = document.createElement('div');
            layer.setAttribute('data-rtl-audit', '');
            layer.style.cssText = 'position:absolute;inset:0 auto auto 0;width:0;height:0;z-index:2147483647;pointer-events:none';
            findings.forEach((f) => {
              if (!f.box) return;
              const b = document.createElement('div');
              const c = f.severity === 'error' ? '#e5484d' : '#f5a623';
              b.style.cssText = `position:absolute;left:${f.box.x}px;top:${f.box.y}px;width:${Math.max(f.box.width, 6)}px;height:${Math.max(f.box.height, 6)}px;outline:3px solid ${c};background:${c}22;direction:ltr`;
              const tag = document.createElement('span');
              tag.textContent = f.rule;
              const nearRight = f.box.x + 180 > document.documentElement.clientWidth;
              tag.style.cssText = `position:absolute;${nearRight ? 'right' : 'left'}:-3px;top:-20px;background:${c};color:#fff;font:bold 11px/15px system-ui;padding:1px 5px;border-radius:3px;white-space:nowrap`;
              b.appendChild(tag);
              layer.appendChild(b);
            });
            document.body.appendChild(layer);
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
      if (merged.has(key)) merged.get(key).viewports.push(viewport.name);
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
