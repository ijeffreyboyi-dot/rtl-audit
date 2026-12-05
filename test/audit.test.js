import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { audit, launchBrowser, parseViewport, toUrl, formatHtml, formatJson, RULES } from '../src/index.js';

const run = promisify(execFile);
const fixture = (name) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
const cli = fileURLToPath(new URL('../bin/rtl-audit.js', import.meta.url));

let browser;
before(async () => {
  browser = await launchBrowser();
});
after(async () => {
  await browser?.close();
});

const rules = (r) => new Set(r.findings.map((f) => f.rule));

test('broken RTL page triggers every expected rule', async () => {
  const r = await audit(fixture('broken.html'), { browser });
  const found = rules(r);
  for (const rule of [
    'missing-dir',
    'letter-spacing-arabic',
    'rtl-field-in-ltr',
    'italic-arabic',
    'ltr-field-in-rtl',
    'physical-text-align',
    'unisolated-ltr',
    'unmirrored-icon',
  ]) {
    assert.ok(found.has(rule), `expected ${rule}, got ${[...found].join(', ')}`);
  }
  assert.equal(r.summary.errors, 2);
  assert.equal(r.summary.warnings, 6);
});

test('correctly built RTL page has no findings', async () => {
  const r = await audit(fixture('clean.html'), { browser });
  assert.deepEqual(r.findings, [], JSON.stringify(r.findings, null, 2));
});

test('LTR page is clean as-is but --force-rtl exposes the off-canvas menu', async () => {
  const asIs = await audit(fixture('ltr-site.html'), { browser });
  assert.equal(asIs.findings.length, 0);
  const forced = await audit(fixture('ltr-site.html'), { browser, forceRtl: true });
  const overflow = forced.findings.find((f) => f.rule === 'horizontal-overflow');
  assert.ok(overflow, 'expected horizontal-overflow');
  assert.match(overflow.selector, /div\.menu/);
  assert.match(overflow.message, /left edge/);
});

test('same issue at several viewports is reported once', async () => {
  const r = await audit(fixture('broken.html'), { browser, viewports: ['mobile', 'desktop'] });
  const dir = r.findings.filter((f) => f.rule === 'missing-dir');
  assert.equal(dir.length, 1);
  assert.deepEqual(dir[0].viewports, ['mobile', 'desktop']);
});

test('ignore option skips rules', async () => {
  const r = await audit(fixture('broken.html'), { browser, ignore: ['missing-dir', 'unmirrored-icon'] });
  assert.ok(!rules(r).has('missing-dir'));
  assert.ok(!rules(r).has('unmirrored-icon'));
});

test('screenshots and reports', async () => {
  const r = await audit(fixture('broken.html'), { browser, screenshots: true, viewports: ['mobile'] });
  assert.ok(r.viewports[0].screenshot.length > 1000);
  const html = formatHtml([r]);
  assert.match(html, /<!DOCTYPE html>/);
  assert.match(html, /data:image\/png;base64,/);
  assert.ok(!formatJson([r]).includes('base64'), 'JSON must not embed screenshots');
});

test('helpers', () => {
  assert.deepEqual(parseViewport('1024x768'), { name: '1024x768', width: 1024, height: 768 });
  assert.equal(parseViewport('mobile').width, 390);
  assert.throws(() => parseViewport('huge'));
  assert.throws(() => parseViewport('0x600'));
  assert.equal(toUrl('127.0.0.1:3000/app'), 'http://127.0.0.1:3000/app');
  assert.equal(toUrl('example.sa'), 'https://example.sa');
  assert.equal(toUrl('sub.example.co.uk:8443/x'), 'https://sub.example.co.uk:8443/x');
  assert.throws(() => toUrl('missing-page.html'));
  assert.equal(toUrl('https://a.sa'), 'https://a.sa');
  assert.equal(toUrl('localhost:3000'), 'http://localhost:3000');
  assert.match(toUrl(fixture('clean.html')), /^file:\/\//);
  assert.throws(() => toUrl('no/such/file.html'));
  assert.equal(Object.keys(RULES).length, 9);
});

test('CLI exit codes', async () => {
  await run('node', [cli, fixture('clean.html')]);
  await assert.rejects(run('node', [cli, fixture('broken.html')]), (e) => e.code === 1);
  await run('node', [cli, fixture('broken.html'), '--fail-on', 'none']);
  await assert.rejects(run('node', [cli, 'no/such/file.html']), (e) => e.code === 2);
  await assert.rejects(run('node', [cli, fixture('clean.html'), '-v', 'huge']), (e) => e.code === 2 && /Unknown viewport/.test(e.stderr));
  await assert.rejects(run('node', [cli, fixture('clean.html'), '--timeout', 'abc']), (e) => e.code === 2 && /--timeout/.test(e.stderr));
  const { stdout } = await run('node', [cli, fixture('broken.html'), '--json', '--fail-on', 'none']);
  assert.equal(JSON.parse(stdout)[0].summary.errors, 2);
});

const byRule = (r, rule) => r.findings.filter((f) => f.rule === rule);

test('unisolated-ltr flags only text the browser actually draws out of order', async () => {
  const r = await audit(fixture('bidi.html'), { browser, viewports: ['desktop'] });
  const flagged = byRule(r, 'unisolated-ltr').map((f) => f.selector).sort();
  assert.deepEqual(flagged, ['p#phone-link > a', 'p#url-slash']);
});

test('unmirrored-icon ignores rotated, turned and already flipped icons, and reports each icon once', async () => {
  const r = await audit(fixture('icons.html'), { browser, viewports: ['desktop'] });
  assert.deepEqual(byRule(r, 'unmirrored-icon').map((f) => f.selector), ['svg#plain']);
});

test('horizontal-overflow ignores pages that clip sideways overflow', async () => {
  const r = await audit(fixture('overflow-clipped.html'), { browser });
  assert.equal(byRule(r, 'horizontal-overflow').length, 0);
});

test('horizontal-overflow does not blame fixed elements', async () => {
  const r = await audit(fixture('overflow-fixed.html'), { browser, viewports: ['desktop'] });
  assert.deepEqual(byRule(r, 'horizontal-overflow').map((f) => f.selector), ['body > div.wide']);
});

test('repeated structures get distinct selectors and each viewport is listed once', async () => {
  const r = await audit(fixture('repeated.html'), { browser });
  const found = byRule(r, 'letter-spacing-arabic');
  assert.equal(found.length, 2);
  assert.notEqual(found[0].selector, found[1].selector);
  for (const f of found) assert.deepEqual(f.viewports, ['mobile', 'desktop']);
});

test('letter-spacing on Arabic is a warning', async () => {
  const r = await audit(fixture('repeated.html'), { browser, viewports: ['desktop'] });
  assert.ok(byRule(r, 'letter-spacing-arabic').every((f) => f.severity === 'warning'));
});

test('screenshot highlights survive hostile page CSS and line up with the element', async () => {
  const r = await audit(fixture('hostile-css.html'), { browser, screenshots: true, viewports: ['desktop'] });
  const [f] = r.findings;
  assert.ok(f && f.box, 'expected a finding with a box');
  const page = await browser.newPage();
  try {
    const pixel = await page.evaluate(
      async ({ png, x, y }) => {
        const img = new Image();
        img.src = `data:image/png;base64,${png}`;
        await img.decode();
        const canvas = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        return [...ctx.getImageData(x, y, 1, 1).data];
      },
      // A point on the outline: 1px outside the element's top edge, 20px in from its left edge.
      { png: r.viewports[0].screenshot, x: f.box.x + 20, y: f.box.y - 2 },
    );
    // Warning outline colour #f5a623.
    assert.deepEqual(pixel.slice(0, 3), [0xf5, 0xa6, 0x23], `pixel ${pixel}`);
  } finally {
    await page.close();
  }
});

test('an HTTP error page is reported as a failed load, not audited', async () => {
  const { createServer } = await import('node:http');
  const server = createServer((req, res) => {
    res.writeHead(404, { 'content-type': 'text/html' });
    res.end('<html dir="rtl"><body>غير موجود</body></html>');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    await assert.rejects(
      audit(`http://127.0.0.1:${server.address().port}/missing`, { browser, viewports: ['desktop'] }),
      /HTTP 404/,
    );
  } finally {
    server.close();
  }
});
