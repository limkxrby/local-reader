# Local Reader 2.0.0 — Phase 5 independent release verification

Date: 2026-12-05. Base: commit `7a5d8bd` (Phase 4) on `dev/local-reader-2.0`. Machine: Windows 11,
Node 24.22.0, Playwright 1.65.0 (Chromium build 1254), Microsoft Edge 158.0.4370.61, Google Chrome
158.0.8127.108. All browser tests used new temporary profiles; no real user data was read.

## Defects found and fixed

| # | Finding (verified) | Severity | Fix |
| --- | --- | --- | --- |
| 1 | pdf.js 6.5 modern build calls `Promise.try` and `Map.prototype.getOrInsertComputed` without fallbacks, so PDF reading fails in Chrome versions that lack them. | Release-blocking for older supported Chrome | Use the pdf.js **legacy** build and worker; set `minimum_chrome_version` 120 (the bundle's build target). |
| 2 | MCP companion read a whole backup (the full library) from an environment variable. | Privacy scope | Rewritten: reads only `local-reader-context` JSON files named on the command line, refuses full backups, error messages show file names only. New `tests/mcp.test.ts`. Labelled experimental, outside the ZIP. |
| 3 | MDN code samples (inside shadow DOM) were dropped: 0 code blocks. | Broken extraction on a major docs site | Code inside open shadow roots is copied before extraction: 22 code blocks. |
| 4 | A PDF opened in a tab at an address without `.pdf` (arXiv `/pdf/…`) could not be collected. | Broken PDF tab collection | Detects `document.contentType === 'application/pdf'`. |
| 5 | Author lines contained junk (Wikipedia "authority control", BBC "2 hours agoName"). | Incorrect metadata | `cleanByline` drops junk and relative timestamps; ordinary names unchanged (unit tests). |
| 6 | Closing a dialog left keyboard focus on the page body. | Accessibility | Focus returns to the button that opened it. |

## Automated test results (this phase, final build)

- `npm ci`: OK. `npm audit`: 0 vulnerabilities (dompurify 3.5.1, pdfjs-dist 6.5.438). An empty
  audit does not mean the code is free of vulnerabilities.
- `npm run typecheck`: pass. `npx vitest run`: **15 files, 104 tests passed**.
- `npx playwright test`: **19 passed, 1 skipped** (the opt-in real-web suite), including the new
  upgrade and accessibility suites.
- From the extracted release ZIP (`LOCAL_READER_EXTENSION_DIR`): browsers smoke test passed in
  Playwright Chromium and **Microsoft Edge 158**; **Google Chrome 158 skipped** because branded Chrome
  ignores `--load-extension` (manual check). The 1.1.0 → 2.0.0 upgrade test passed against the ZIP.
- Store-kit generator: passed (images produced from the built extension).

## Upgrade from the published 1.1.0 package

`tests/e2e/upgrade.spec.ts` installs the published `local-reader-1.1.0.zip`, creates data through
1.1.0's own UI (restore of four articles including archived, trashed, favourite, tagged and
Unicode items; Pocket CSV import; article notes; a highlight with a note), exports a 1.1.0 backup,
then replaces the extension files with 2.0.0 at the same path (same extension id, as a store update
does) and relaunches the same profile. Verified: same id; IndexedDB upgraded to version 4 with all
seven stores; every 1.1.0 article record deep-equal after the update; reader, highlight, notes,
offline reload and Trash work; the Context Builder can add the old articles; the popup works; the
1.1.0 backup restores into a fresh 2.0 profile; a 2.0 backup restores into a fresh 1.1.0 profile.
Settings, collections, prompts, packages and AI responses did not exist in 1.1.0; their
upgrade from earlier 2.0 databases is covered by `phase4.spec.ts` (Phase 3 → version 4).
Not tested: the Chrome Web Store's own update delivery (requires publishing).

## Real-world extraction (opt-in, public pages, final build)

Public pages only; no sign-in, paywall or bot-block was bypassed. Counts are from the exported
Markdown. Results are written to `test-results/real-world/` (not committed).

| Page type | Result |
| --- | --- |
| Wikipedia (Readability) | 10,739 words, ≈20k tokens, 16 headings, 4 tables; no junk author |
| News: BBC article | 967 words; author and date found |
| News: Guardian article | 1,688 words, copied (the harness's clipboard read failed this run; it passed earlier) |
| Blog: martinfowler.com | 5,511 words, 16 headings, author found |
| GitHub README | 1,090 words, 6 code blocks |
| GitHub Docs | 1,546 words, 3 code blocks |
| MDN (API docs) | 3,705 words, 22 code blocks (was 0 before fix 3) |
| Chrome developer docs | 2,188 words, 19 code blocks |
| Python stdtypes (very large) | 34,590 words, ≈66k tokens, 13 tables, 172 code blocks, copy in ≈0.2 s |
| arXiv abstract / HTML paper | 340 / 3,559 words, authors found |
| Text PDF (arXiv, 15 pages, 2.2 MB) | Read locally in ≈1.8 s, ≈10k tokens; title falls back to the file name (no PDF title metadata) |
| Large PDF (RFC 9110, 194 pages, 2.9 MB) | Read locally in ≈0.6 s |
| PDF in a tab (arXiv `/pdf/`) | Collected, ≈10k tokens (was refused before fix 4) |
| Docs collector (Python tutorial) | 17 pages found, 5 added in ≈2.1 s, 103 code blocks |
| Reddit | **Limitation:** new Reddit yields only page chrome (36 words); old.reddit refuses automated browsers (403) |
| X / sign-in walls | Reported "cannot be read" (no bypass) |
| Chrome Web Store | Refused by the browser, reported clearly |

## Privacy and security (verified by inspection and tests)

- No telemetry, analytics, accounts or remote code. URLs in the bundle are XML namespaces, the
  assistant sites opened on click (ChatGPT, Claude, Gemini, Grok, Perplexity), documentation links
  and placeholders. No `eval`/`new Function`; the only `Function("return this")` is an unreachable
  core-js fallback inside pdf.js and is blocked by the `script-src 'self'` CSP anyway.
- `fetch` is used only by bookmark downloads, documentation collection and PDF tabs: no
  credentials, no referrer, `redirect` not followed, size and time limits; tests confirm no
  cookies are sent and redirects are reported.
- No automatic AI submission: Copy & open only copies and opens a tab (tested). The background
  worker has no network code and checks `sender.id` on messages.
- All page HTML passes DOMPurify (allow-list) with link rewriting; CSP forbids images, frames and
  inline scripts on extension pages.
- Temporary site access for Collect tabs and documentation is removed afterwards (unit test with
  stubbed `chrome.permissions`; native prompts are a manual check).
- Redaction applies to preview, copy and JSON/XML/Markdown downloads (tested); it is pattern-based
  and documented as not guaranteed.
- Exports and backups cannot contain cookies or saved passwords: the extension has no `cookies`
  permission and no code reads them (inspection). Its PDF and documentation requests were tested
  not to carry a session cookie set for the site.
- PDF limits: 10 files, 50 MB, 2,000 pages; encrypted, damaged, text-less and non-PDF files refused
  (tested).

## Accessibility and browsers

`tests/e2e/a11y.spec.ts`: 10 views in light and dark mode, accessible names, WCAG AA text contrast,
visible focus while tabbing, dialog focus in/out (Docs, Collect tabs, Packages), overflow at 360
and 400 px — 0 findings. Accepted: at 320 px the Context Builder header is 5 px too wide. Not
tested: screen readers, high-contrast mode, branded Chrome (manual checks).

## Package

`local-reader-2.0.0.zip` — 28 entries (26 files), 770,228 bytes; SHA-256
`1b9cbc7d39afbb3b2301c9ca2207e891cf24a8a049c35ce95d34a402e1e18f0a`. Manifest V3, version 2.0.0,
`minimum_chrome_version` 120. Contains `extractor.js`, `pdf.worker.min.mjs` (legacy) and
`THIRD_PARTY_NOTICES.txt` (React, Scheduler, Readability, DOMPurify, idb, pdf.js). No source maps,
tests, fixtures, companions, `node_modules` or secrets. A rebuild produces different file dates,
so the checksum identifies this specific ZIP only.

## Verdicts

- Core extension: **PASS** (automated); final submission depends on the manual checks.
- Ollama companion: **EXPERIMENTAL** (mock-tested only; not in the package).
- MCP companion: **EXPERIMENTAL** (protocol-tested as a real process; no real MCP client tested;
  not in the package).
- Store package: **READY for owner review**; submission is gated on `MANUAL-CHECKS.md`, in
  particular branded Chrome, native permission prompts and the privacy policy URL showing the 2.0
  policy after merge.

## Final release correction (after Phase 5)

The privacy page in the package and `PRIVACY.md` said "Applies to version 2.0.0 (in
development)"; changed to "Applies to version 2.0.0." This changed the package, so it was rebuilt
(new SHA-256 above; the Phase 5 candidate `a8a3f29b…` is superseded) and re-tested from the
extracted ZIP: unit tests 104/104, browsers smoke test in Chromium and Edge, the 1.1.0 upgrade
test and the accessibility suite all passed.
