# Local Reader 2.0 roadmap

Positioning: **Turn the web into AI-ready knowledge.** Local Reader stays a local-first
Chrome extension: no account, no API key, no servers, no automatic transmission of
content. AI assistants are reached only by the user pasting what Local Reader copied.

Development branch: `dev/local-reader-2.0`. Baseline tag: `baseline-1.1.0`.
Nothing on this branch is published or merged into `main` without owner approval.

---

## Phase 0 — Audit and baseline (complete)

### Repository

| Item | Finding |
| --- | --- |
| Location | `Documents/Codex/2026-11-10/1-privacy-first-local-first-read/work/local-reader` |
| Remote | `github.com/limkxrby/local-reader` (`origin/main` holds only an empty initial commit) |
| Git state before audit | All 1.1.0 code was staged or untracked and never committed. The folder is owned by a different Windows account, so Git needs `-c safe.directory=…` per command. |
| Checkpoint | Commit `Baseline: Local Reader 1.1.0…` on `dev/local-reader-2.0`, tagged `baseline-1.1.0`. `main` untouched. |
| Published parity | A fresh `npm run build` of the baseline is byte-identical to `outputs/local-reader-1.1.0.zip`. |

### Architecture

- Manifest V3. Service worker `background.ts` (capture + context menus), popup (`popup.ts`, plain DOM),
  library/reader page (`library.tsx`, React 19), injected extractor (`extractor.ts`, IIFE).
- Extraction: Mozilla Readability on a cloned DOM with forms/scripts removed, then DOMPurify allow-list
  sanitisation (`sanitize.ts`). Links are rewritten to absolute http(s) only.
- Storage: IndexedDB `local-reader` v1, single `articles` store keyed by URL, via `idb`. Every write is
  validated by `validateArticle`; restores and imports run in one transaction and never overwrite
  existing URLs.
- Backups: JSON `{ format: 'local-reader', version: 1–3, articles }`.
- Build: esbuild-wasm, TypeScript 7 (`tsc --noEmit`), Vitest + jsdom + fake-indexeddb, Playwright e2e that
  loads the unpacked extension in Chromium.

### Existing features

Offline reader, highlights with quote anchoring, highlight notes, article notes, tags, favourite/read/
archive/trash states, search (title, author, text, URL, tags, notes, highlights), Pocket CSV and Omnivore
folder imports, batch offline download for bookmarks (optional host permission per site, cookies omitted),
JSON backup/restore, Markdown export per article and per library view, and **Copy research brief** for a
single saved article.

Overlap with 2.0 proposals: *Copy research brief* is a single-article precursor of Copy for AI;
*Export current view as Markdown* is a precursor of collection export. Neither covers unsaved pages,
token estimates, prompt templates, AI platform shortcuts or multi-source citation IDs.

### Permissions (baseline)

`activeTab`, `scripting`, `contextMenus`; optional host permissions `http://*/*`, `https://*/*`
(requested only for explicit batch downloads). No `storage`, `tabs`, `clipboardWrite` or host permissions.

### Baseline test results (executed 2026-12-05)

| Check | Result |
| --- | --- |
| `npm run typecheck` | pass |
| `vitest run` | 4 files, 15 tests, 15 passed |
| `npm run build` | pass (output identical to published 1.1.0) |
| `playwright test` (real extension in Chromium) | 1 test, 1 passed |

### Concerns found

- **Accessibility:** several 9–11 px labels in the library use low-contrast grey on cream
  (for example `#848b7d` on `#f8f7f2`, about 3.3:1), below WCAG AA for small text.
- **Performance:** the popup loads and validates the entire library (including full article HTML) to show
  three recent items; library search rebuilds a lowercase blob of every article on each keystroke.
  Acceptable for hundreds of articles, slow for thousands.
- **Documentation:** `privacy.html` says "Applies to version 1.0.0".
- **Repository hygiene:** no commit history for 1.0–1.1; release zips live outside the repo.
- No critical blockers were found. The sanitiser, URL validation and transactional restores are sound.

---

## Phase 1 — AI Essentials (complete, commit `4e09aa2`)

Acceptance criteria:

1. From the toolbar popup on an ordinary web page, the user sees title, domain, words, estimated tokens
   and reading time without saving the page.
2. **Copy for AI** copies source-aware Markdown (title, URL, author, publication date, capture date,
   counts, headings/lists/links/tables/code preserved) in one click.
3. **Copy & open** copies, then opens the chosen AI platform in a new tab after the click. Nothing is
   injected or submitted. ChatGPT, Claude, Gemini, Grok, Perplexity and a validated custom URL are
   supported; the choice is remembered locally.
4. **Preview & edit** opens the Context Builder, where content, metadata, objective, prompt template and
   custom instructions can be changed and the exact export is previewed before copying or downloading.
5. Token counts appear in the popup, reader, library list, Context Builder and export preview and are
   always labelled as estimates.
6. A prompt library ships 14 built-in templates; users can create, edit, duplicate, delete and favourite
   prompts, stored locally.
7. Exports use stable `[S1]` identifiers, keep instructions, source content, highlights and notes in
   separate escaped blocks, and end with a source index.
8. Restricted pages, extraction failures and empty pages show a clear message; nothing crashes.
9. Existing data, backups (v1–v3) and all baseline tests keep working. No new permissions or dependencies.

## Phase 2 — AI Context Builder (complete, commit `aa948d9`)

Acceptance criteria:

1. **Collect tabs** (popup and Context Builder) lists open tabs in the current window or all windows with
   title, website and status. Nothing is selected or read until the user ticks tabs and clicks Collect.
   Select-all covers readable tabs only.
2. Restricted pages, extension stores, PDFs, unloaded tabs, repeated addresses and tabs already in the
   sources show a reason and cannot be selected. Failures show a message and can be retried one by one.
3. Permissions stay narrow: the optional `tabs` permission is requested on first use (explained first, and
   removable in Settings); site access is requested for the selected sites at Collect time and removed
   afterwards unless it was already granted. No new required permissions.
4. Extraction runs two tabs at a time, at most 25 per collection, with Stop.
5. The source panel shows each source's citation id, website, estimated tokens and mode, with include/exclude,
   reorder (keyboard accessible), remove with Undo, duplicate flags (same address or same text) and a
   source detail/preview.
6. Content modes per source: full, selected excerpts, custom sections, highlights and notes, metadata only.
   Selection is deterministic and labelled as verbatim user selection, never as a summary. Gaps are marked.
7. Budgets of 4k–128k tokens or custom. The summary shows total, budget use, remaining or overage, the
   largest sources with actions, and all excluded or reduced content. Nothing is cut automatically.
8. Optional, previewed optimisation: repeated paragraphs, boilerplate lines, same-site repeated short text,
   whitespace. Headings, code and tables are never changed. Citations and boundaries are preserved.
9. The workspace persists locally between visits. Existing data, backups and all earlier tests keep working.

Deferred to Phase 3: **Save context package** (it needs the live-reference vs snapshot design of Phase 3).

## Phase 3 — Research Workspaces (complete, commit `13803e6`)

Acceptance criteria:

1. **Collections**: create (with suggested names), rename, describe, archive and unarchive, delete. Each shows
   its name, description, number of sources, estimated total tokens, last-modified date and saved packages.
2. Add existing articles from a picker or from the reader; reorder (keyboard-accessible buttons), move to
   another collection, remove. Removing an article from a collection, or deleting a collection, never deletes
   the article. Search covers titles, text, highlights and notes; filter and sort the sources.
3. **Build AI context** from the selected sources of a collection (up to 50), in collection order, in the
   Context Builder. Export a collection as Markdown.
4. **Context packages** store the source references and order, content modes and chosen passages or sections,
   research objective, prompt template, custom instructions, highlight and note choices, budget and
   optimisation settings, and an optional collection.
5. Two clearly labelled kinds: **live references** (saved articles read again when opened) and **snapshots**
   (exact text stored). A source becomes a live reference only when its text is the unedited library copy;
   otherwise it is kept as a snapshot and the reason is shown before saving.
6. Opening a package always shows a review first. A live source whose title, text, highlights or notes changed
   is reported as changed, a removed or trashed source as unavailable (left out); chosen passages are found
   again by content and lost ones are counted. Nothing is silently substituted.
7. **Backups** include collections and context packages next to articles, highlights, notes, prompts and AI
   settings. The format stays version 3 with optional keys, so 1.x and earlier 2.0 backups still restore.
   Malformed files and repeated ids are rejected with a message; a failed restore changes nothing; existing
   records always win over backup copies.
8. Database version 3 only adds the collections and packages stores; version 1 and 2 data upgrades unchanged.
9. The Research Library uses the 2.0 visual language (shared theme with the Context Builder), with dark mode,
   a narrow-window layout and accessible contrast. No new dependencies or permissions.

## Phase 4 — Advanced tools (implemented, awaiting owner review)

Acceptance criteria:

1. **PDF extraction** from files on this computer (up to 10 at a time) and from PDF tabs in Collect tabs, on the
   device with pdf.js (lazy-loaded, no WebAssembly, no font loading, no XFA). Title, author and date come from
   the PDF; text is split into `## Page N` sections. Limits: 50 MB, 2,000 pages. Password-protected, damaged,
   non-PDF and text-less files show a clear message. No OCR. PDF tabs are downloaded without cookies or referrer,
   http(s) only, without following redirects. Local files are stored only as snapshots under their file name.
2. **Documentation collector**: lists pages linked from a start page under an address prefix (same website only,
   http(s) only, no credentials in addresses, file downloads skipped, tracking parameters ignored). Site access
   for that one website is requested on Find pages and removed when the panel closes unless it was already
   granted. Up to 25 pages per run, two at a time, with Stop and Retry. Requests omit cookies and referrer and
   never follow redirects, so no other address is contacted.
3. **Near-duplicate detection** (MinHash over five-word shingles): similar (≥ 50 %) and mostly contained (≥ 80 %)
   sources are flagged in the source list and summary. Nothing is excluded or removed automatically.
4. **Exports**: Markdown, JSON (`local-reader-context` v1) and XML (`<research_context>`), with the same source
   ids. The preview is exactly what is copied or downloaded. The chosen format is saved in context packages.
5. **Obsidian** (optional): one note per article with YAML properties, highlight callouts and notes; ZIP files
   for the library view and for collections, with an index note. ZIP files use UTF-8 names (with the Info-ZIP
   Unicode path field) and extract with standard tools.
6. **Redaction** (off by default): email, phone, payment card (Luhn), secrets, IP addresses, US SSN and custom
   words, replaced with numbered placeholders before copying or downloading in every format. Saved articles are
   unchanged; custom words are not stored in packages or backups. The interface states that pattern-based
   redaction cannot guarantee removal of all sensitive information.
7. **AI response library**: paste or import Markdown/text answers, link a collection and a context package, search,
   filter, edit, export and delete. The linked package's sources are recorded with the response, so citations are
   never remapped when the package later changes; changed or deleted packages and unknown citation ids are shown.
   No automated reading of assistant websites.
8. **Database version 4** adds only the `responses` store; collections being deleted unlink their responses.
   Backups stay version 3 with an optional `aiResponses` key; older backups restore unchanged.
9. **Companions** outside the extension package: a read-only stdio MCP server over JSON context files the user exports for it (Phase 5: full backups refused; no network,
   no file access beyond those files, no commands) and an Ollama CLI restricted to loopback addresses.
10. No new required or optional permissions. The only new dependency is pdfjs-dist (Apache-2.0). DOMPurify is
    upgraded to 3.5.1, which resolves the npm audit advisory (the affected `SAFE_FOR_TEMPLATES` option was
    never used).

Manual checks still needed before release: Chrome's site-access prompts for the documentation collector and PDF
tabs (automated tests grant access in the test build), real documentation sites and real PDFs, a real Ollama model,
a real MCP client such as Claude Desktop, Microsoft Edge, and a screen reader pass.

## Branding (proposal, not applied)

Store name *Local Reader: Web to AI Context*, tagline *Read. Collect. Connect to AI.* The manifest
name and description stay unchanged until the owner approves a listing update.
