# Contributing

Thanks for helping make right-to-left sites less broken.

## Reporting a bug

Open an issue with:
- a minimal HTML file that shows the problem (or a public URL)
- what rtl-audit reported, and what you expected

## Adding or changing a rule

1. Add a failing example to `test/fixtures/broken.html` (or a new fixture) and make sure `test/fixtures/clean.html` still has a correct version of the same thing.
2. Add the check to `runChecks()` in `src/checks.js`. That function runs inside the browser, so it can't import anything.
3. Register the rule in `RULES` (same file) and document it in the README table.
4. Run `npm test`.

Rules should flag things that are wrong in real RTL pages, with a one-line fix. If a check would be noisy on ordinary sites, make it a warning or leave it out.

## Development

```bash
npm install
npm test                      # needs Chrome, Edge or `npx playwright install chromium`
node bin/rtl-audit.js test/fixtures/broken.html --html /tmp/report.html
```
