# rtl-audit

**Find right-to-left layout bugs by checking the page your users actually see.**

`rtl-audit` opens a page in a real browser at phone and desktop sizes and reports what breaks in Arabic, Hebrew, Persian and Urdu layouts: content pushed off-screen, letters pulled apart, form fields that type backwards, phone numbers that scramble, arrows pointing the wrong way.

Static linters read your CSS. This tool checks the rendered page, so it also catches bugs caused by third-party components, inherited styles and runtime JavaScript.

![Annotated screenshot from an rtl-audit report](docs/screenshot.png)

```
$ npx rtl-audit https://example.sa

https://example.sa
   1 error   missing-dir  Page is lang="ar" but <html> has no dir attribute.
       html  [mobile, desktop]
       fix: Add dir="rtl" to <html>. CSS direction alone does not flip table columns, form controls or screen-reader order.
   2 warning unisolated-ltr  "+966 50 123 4567" is drawn out of order (its first character appears after its last), because it is not isolated from the right-to-left text around it.
       body > p.contact
       “اتصل بنا على +966 50 123 4567 في أي وقت”
       fix: Wrap it in <bdi> or give it dir="ltr".

1 error, 1 warning
```

## Why

Teams usually translate a site into Arabic or Hebrew, set `dir="rtl"`, and then find layout bugs one at a time from user screenshots. Most of those bugs follow a short list of patterns, and a browser can detect them automatically. `rtl-audit` checks for those patterns so you can find them before users do.

## Install

```bash
npm install --save-dev rtl-audit
# or run it once without installing
npx rtl-audit <url>
```

Needs Node.js 18.18+ and a Chromium browser. It uses Google Chrome or Edge if installed. If neither is, run `npx playwright install chromium`, or point it at any Chromium binary with `--chrome <path>`.

## Usage

```bash
rtl-audit https://example.sa                        # a live site
rtl-audit localhost:3000                            # your dev server
rtl-audit dist/index.html                           # a local file
rtl-audit https://example.com --force-rtl           # preview an LTR site in RTL before translating
rtl-audit localhost:3000 --html rtl-report.html     # report with annotated screenshots
rtl-audit localhost:3000 -v mobile -v 1440x900      # pick viewports
rtl-audit localhost:3000 --ignore unmirrored-icon   # skip rules
rtl-audit localhost:3000 --json > rtl.json          # machine-readable output
```

| Option | Meaning |
| --- | --- |
| `--force-rtl` | Set `dir="rtl" lang="ar"` on the page before checking. Shows what will break once an English site is translated. |
| `-v, --viewport` | `mobile` (390px), `tablet` (820px), `desktop` (1280px) or `WIDTHxHEIGHT`. Repeatable. Default: mobile and desktop. |
| `--html <file>` | Write a self-contained HTML report with annotated screenshots. |
| `--json` | Print JSON instead of text. |
| `--ignore <rules>` | Comma-separated rule ids to skip. |
| `--fail-on <level>` | `error` (default), `warning` or `none`. Controls the exit code for CI. |
| `--chrome <path>` | Path to a Chrome/Chromium binary (or set `RTL_AUDIT_CHROME`). |
| `--timeout <ms>` | Page load timeout. Default 30000. |
| `--list-rules` | Print all rules. |

Exit codes: `0` clean, `1` problems at or above `--fail-on`, `2` a page could not be loaded or bad arguments.

## Rules

| Rule | Severity | What it catches |
| --- | --- | --- |
| `missing-dir` | error | The page is Arabic/Hebrew/Persian/Urdu (by `lang` or by its text), but `<html>` has no `dir` attribute. CSS `direction` alone doesn't flip tables, form controls or screen-reader order. |
| `horizontal-overflow` | error | Elements stick out on the scrollable side, so the page scrolls sideways. A common case is an off-canvas menu hidden with `left: -300px`, which works in LTR and leaks in RTL. Overflow on the side that can't be scrolled to is ignored. |
| `letter-spacing-arabic` | warning | `letter-spacing` on Arabic-script text. Chrome and Firefox ignore it for Arabic, but Safari still spaces the letters apart and breaks their joins. |
| `rtl-field-in-ltr` | error | A text field holding or prompting for RTL text whose direction is `ltr`, so typed text looks scrambled. |
| `physical-text-align` | warning | RTL text forced to `text-align: left` instead of `start`. |
| `italic-arabic` | warning | Arabic text set in italic, which browsers fake by slanting the glyphs. |
| `ltr-field-in-rtl` | warning | Email, phone and URL fields that inherit RTL, so `+`, `@` and `/` jump to the wrong end while typing. |
| `unisolated-ltr` | warning | A phone number, email or URL that the browser actually draws out of order inside RTL text (`+966…` shows up as `966…+`). rtl-audit measures where the first and last characters land, so text that already displays correctly is not reported. |
| `unmirrored-icon` | warning | Arrow, chevron, back or next icons that point the same way in RTL as in LTR. Icons turned up or down, flipped, rotated 180°, or already oriented differently for RTL are not reported. |

Found a bug pattern that isn't listed? [Open an issue](../../issues) with a minimal HTML page that shows it.

## In CI

```yaml
# .github/workflows/rtl.yml
name: RTL audit
on: [pull_request]
jobs:
  rtl:
    runs-on: ubuntu-latest   # Google Chrome is preinstalled
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 22 }
      - run: npm ci && npm run build
      - run: npx serve -l 3000 dist & npx wait-on http://localhost:3000
      - run: npx rtl-audit http://localhost:3000 --html rtl-report.html
      - if: always()
        uses: actions/upload-artifact@v4
        with: { name: rtl-report, path: rtl-report.html }
```

## API

```js
import { audit, formatHtml } from 'rtl-audit';

const result = await audit('http://localhost:3000', {
  viewports: ['mobile', 'desktop'],
  forceRtl: false,
  ignore: [],
  screenshots: true,
});

console.log(result.summary); // { errors: 3, warnings: 5 }
for (const f of result.findings) console.log(f.rule, f.selector, f.message);
```

`audit()` also accepts `browser` (a Playwright browser to reuse across many pages), `executablePath`, `timeout` and `waitMs`. Use it in Playwright or Vitest tests to assert that pages have no RTL errors. TypeScript types are included.

## Limits

- It checks one rendered state per viewport. Menus, modals and other states that only appear after a click aren't seen unless you open them with the API first.
- `unmirrored-icon` relies on names (`arrow-left`, `chevron-right`, `back-icon`, …) in classes, labels or file names, so icons with meaningless names are missed.
- Checks are heuristics tuned to avoid noise. If one fires wrongly on your site, please open an issue.

## Contributing

Bug reports with a small HTML file that reproduces them are the most useful contribution. Every rule has a fixture in `test/fixtures/` and a test in `test/audit.test.js`. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT
