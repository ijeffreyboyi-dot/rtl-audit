import { RULES } from './checks.js';

const useColor = process.stdout.isTTY && !process.env.NO_COLOR;
const c = (code) => (s) => (useColor ? `\x1b[${code}m${s}\x1b[0m` : String(s));
const red = c(31), yellow = c(33), green = c(32), dim = c(2), bold = c(1), cyan = c(36);

export function formatText(results) {
  const out = [];
  for (const r of results) {
    out.push('');
    out.push(bold(r.url) + (r.forceRtl ? dim('  (forced dir="rtl")') : ''));
    if (r.error) {
      out.push(red('  could not audit: ' + r.error));
      continue;
    }
    if (!r.findings.length) {
      out.push(green('  ✓ no right-to-left problems found'));
      continue;
    }
    r.findings.forEach((f, i) => {
      const sev = f.severity === 'error' ? red('error  ') : yellow('warning');
      out.push(`  ${dim(String(i + 1).padStart(2))} ${sev} ${cyan(f.rule)}  ${f.message}`);
      out.push(`       ${dim(f.selector)}${f.viewports ? dim('  [' + f.viewports.join(', ') + ']') : ''}`);
      if (f.snippet) out.push(`       ${dim('“' + f.snippet + '”')}`);
      if (f.detail) out.push(`       ${dim('fix: ' + f.detail)}`);
    });
  }
  const errors = results.reduce((n, r) => n + (r.summary?.errors || 0), 0);
  const warnings = results.reduce((n, r) => n + (r.summary?.warnings || 0), 0);
  const failed = results.filter((r) => r.error).length;
  out.push('');
  out.push(
    `${errors ? red(errors + ' error' + (errors === 1 ? '' : 's')) : green('0 errors')}, ` +
      `${warnings ? yellow(warnings + ' warning' + (warnings === 1 ? '' : 's')) : '0 warnings'}` +
      (failed ? red(`, ${failed} page${failed === 1 ? '' : 's'} failed to load`) : ''),
  );
  return out.join('\n');
}

export function formatJson(results) {
  return JSON.stringify(
    results.map(({ viewports, ...r }) => ({
      ...r,
      viewports: viewports?.map(({ screenshot, ...v }) => v),
    })),
    null,
    2,
  );
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

export function formatHtml(results) {
  const sections = results
    .map((r) => {
      if (r.error) return `<section><h2>${esc(r.url)}</h2><p class="err">Could not audit: ${esc(r.error)}</p></section>`;
      const rows = r.findings
        .map(
          (f, i) => `<tr class="${f.severity}">
  <td>${i + 1}</td><td><span class="pill">${f.severity}</span></td><td><code>${esc(f.rule)}</code></td>
  <td>${esc(f.message)}${f.snippet ? `<div class="snip" dir="auto">“${esc(f.snippet)}”</div>` : ''}${f.detail ? `<div class="fix">Fix: ${esc(f.detail)}</div>` : ''}</td>
  <td><code class="sel">${esc(f.selector)}</code><div class="vp">${esc((f.viewports || []).join(', '))}</div></td></tr>`,
        )
        .join('');
      const shots = r.viewports
        .filter((v) => v.screenshot)
        .map(
          (v) => `<figure><figcaption>${esc(v.name)} · ${v.width}px · ${v.count} issue${v.count === 1 ? '' : 's'}</figcaption>
  <img alt="${esc(v.name)} screenshot" src="data:image/png;base64,${v.screenshot}"></figure>`,
        )
        .join('');
      return `<section>
<h2>${esc(r.url)}${r.forceRtl ? ' <small>forced dir="rtl"</small>' : ''}</h2>
<p class="sum"><b class="e">${r.summary.errors}</b> errors · <b class="w">${r.summary.warnings}</b> warnings</p>
${r.findings.length ? `<table><thead><tr><th>#</th><th>Severity</th><th>Rule</th><th>Problem</th><th>Where</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="ok">No right-to-left problems found.</p>'}
${shots ? `<div class="shots">${shots}</div>` : ''}
</section>`;
    })
    .join('');

  const rules = Object.entries(RULES)
    .map(([id, r]) => `<li><code>${id}</code> <span class="pill ${r.severity}">${r.severity}</span> ${esc(r.summary)}</li>`)
    .join('');

  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>rtl-audit report</title>
<style>
:root{--e:#e5484d;--w:#d98a00;--ok:#2f9e44;--ink:#1b1d22;--mut:#6b7280;--line:#e5e7eb;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:var(--ink)}
body{margin:0 auto;max-width:1200px;padding:32px 20px;line-height:1.45}
h1{margin:0 0 4px;font-size:26px}h2{font-size:17px;word-break:break-all;margin:36px 0 6px}h2 small{color:var(--mut);font-weight:400}
.lead{color:var(--mut);margin:0 0 24px}.sum{margin:0 0 12px}.e{color:var(--e)}.w{color:var(--w)}.ok{color:var(--ok);font-weight:600}.err{color:var(--e)}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:start;vertical-align:top;padding:8px;border-bottom:1px solid var(--line)}
th{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut)}
.pill{display:inline-block;font-size:11px;font-weight:600;padding:1px 7px;border-radius:99px;color:#fff;background:var(--w)}
tr.error .pill,.pill.error{background:var(--e)}.pill.warning{background:var(--w)}
.snip{color:var(--mut);margin-top:4px}.fix{margin-top:4px;font-size:13px}.sel{font-size:12px;word-break:break-all}.vp{color:var(--mut);font-size:12px;margin-top:2px}
.shots{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:16px;margin-top:20px}
figure{margin:0;border:1px solid var(--line);border-radius:8px;overflow:hidden}figcaption{font-size:12px;color:var(--mut);padding:6px 10px;border-bottom:1px solid var(--line)}
figure img{display:block;width:100%;height:auto}
details{margin-top:40px;color:var(--mut)}ul{padding-inline-start:18px}
</style></head><body>
<h1>rtl-audit report</h1>
<p class="lead">Generated ${esc(new Date().toISOString())}</p>
${sections}
<details><summary>Rules checked</summary><ul>${rules}</ul></details>
</body></html>`;
}
