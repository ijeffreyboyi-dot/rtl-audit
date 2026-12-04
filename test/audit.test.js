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
  assert.equal(r.summary.errors, 3);
  assert.equal(r.summary.warnings, 5);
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
  const { stdout } = await run('node', [cli, fixture('broken.html'), '--json', '--fail-on', 'none']);
  assert.equal(JSON.parse(stdout)[0].summary.errors, 3);
});
