#!/usr/bin/env node
import { writeFileSync, readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { audit, launchBrowser, parseViewport } from '../src/audit.js';
import { RULES } from '../src/checks.js';
import { formatText, formatJson, formatHtml } from '../src/report.js';

const HELP = `rtl-audit: find right-to-left layout bugs in a rendered page

Usage
  rtl-audit <url|file.html> [more...] [options]

Options
  --force-rtl          Set dir="rtl" lang="ar" before checking (preview how an
                       LTR site will break once translated)
  -v, --viewport <v>   mobile, tablet, desktop or WIDTHxHEIGHT; repeatable
                       (default: mobile and desktop)
  --html <file>        Write an HTML report with annotated screenshots
  --json               Print JSON instead of text
  --ignore <rules>     Comma-separated rule ids to skip
  --fail-on <level>    error (default), warning or none; sets the exit code
  --chrome <path>      Path to a Chrome/Chromium binary
  --timeout <ms>       Page load timeout (default 30000)
  --list-rules         Show all rules
  --version            Show version
  -h, --help           Show this help

Examples
  rtl-audit https://example.sa
  rtl-audit localhost:3000 --force-rtl --html report.html
  rtl-audit dist/index.html --fail-on warning`;

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      'force-rtl': { type: 'boolean' },
      viewport: { type: 'string', short: 'v', multiple: true },
      html: { type: 'string' },
      json: { type: 'boolean' },
      ignore: { type: 'string' },
      'fail-on': { type: 'string', default: 'error' },
      chrome: { type: 'string' },
      timeout: { type: 'string' },
      'list-rules': { type: 'boolean' },
      version: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
} catch (e) {
  console.error(e.message + '\n\n' + HELP);
  process.exit(2);
}
const { values: o, positionals } = args;

if (o.help) {
  console.log(HELP);
  process.exit(0);
}
if (o.version) {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url)));
  console.log(pkg.version);
  process.exit(0);
}
if (o['list-rules']) {
  for (const [id, r] of Object.entries(RULES)) console.log(`${id.padEnd(22)} ${r.severity.padEnd(8)} ${r.summary}`);
  process.exit(0);
}
if (!positionals.length) {
  console.error(HELP);
  process.exit(2);
}
if (!['error', 'warning', 'none'].includes(o['fail-on'])) {
  console.error('--fail-on must be error, warning or none');
  process.exit(2);
}
try {
  (o.viewport || []).forEach(parseViewport);
} catch (e) {
  console.error(e.message);
  process.exit(2);
}
const timeout = o.timeout === undefined ? undefined : Number(o.timeout);
if (timeout !== undefined && !(Number.isFinite(timeout) && timeout > 0)) {
  console.error('--timeout must be a positive number of milliseconds');
  process.exit(2);
}
const ignore = o.ignore ? o.ignore.split(',').map((s) => s.trim()).filter(Boolean) : [];
const unknown = ignore.filter((r) => !RULES[r]);
if (unknown.length) {
  console.error(`Unknown rule(s): ${unknown.join(', ')}. Run --list-rules to see them.`);
  process.exit(2);
}

let browser;
try {
  browser = await launchBrowser({ executablePath: o.chrome });
} catch (e) {
  console.error(e.message);
  process.exit(2);
}

const results = [];
try {
  for (const target of positionals) {
    try {
      results.push(
        await audit(target, {
          browser,
          forceRtl: o['force-rtl'],
          viewports: o.viewport,
          ignore,
          screenshots: !!o.html,
          timeout,
        }),
      );
    } catch (e) {
      results.push({ target, url: target, error: e.message.split('\n')[0] });
    }
  }
} finally {
  await browser.close();
}

console.log(o.json ? formatJson(results) : formatText(results));
if (o.html) {
  writeFileSync(o.html, formatHtml(results));
  if (!o.json) console.log(`\nHTML report written to ${o.html}`);
}

const errors = results.reduce((n, r) => n + (r.summary?.errors || 0), 0);
const warnings = results.reduce((n, r) => n + (r.summary?.warnings || 0), 0);
const loadFailures = results.some((r) => r.error);
let code = loadFailures ? 2 : 0;
if (!code && o['fail-on'] === 'error' && errors) code = 1;
if (!code && o['fail-on'] === 'warning' && (errors || warnings)) code = 1;
process.exit(code);
