# Changelog

## 0.1.1

Fixes:

- `unisolated-ltr` now measures where the browser draws each phone number, email and URL, and reports only the ones shown out of order. Text that was already isolated or displays correctly is no longer reported, and link text inside RTL paragraphs is checked too.
- `unmirrored-icon` no longer reports icons that are rotated, flipped with `scale`/`rotate`, or already pointed the right way for RTL (for example an arrow turned 180° only in LTR). Each icon is reported once, not once per nested element.
- `horizontal-overflow` ignores pages that clip sideways overflow (`overflow-x: hidden` or `clip`) and no longer blames `position: fixed` elements.
- `letter-spacing-arabic` is now a warning: Chrome and Firefox ignore letter-spacing on Arabic, Safari still breaks the joins.
- Repeated structures (list items, cards) get distinct selectors, and each viewport is listed only once per finding.
- Screenshot highlights stay visible and in place on pages with an offset or positioned `<body>` and on CSS that hides `div`/`span` with `!important`; labels stay inside the page.
- A 404 or other HTTP error page is reported as a failed load instead of being audited.
- `localhost:3000`, `127.0.0.1`, `[::1]` and bare domains are turned into the right URL; `--viewport` and `--timeout` reject bad values with exit code 2.

## 0.1.0

First release: 9 rules, text/JSON/HTML reports with annotated screenshots, `--force-rtl` preview, CI exit codes and a JavaScript API.
