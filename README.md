# Local Reader

A local-first read-later browser extension. Save article text to an offline library with no account, backend, analytics, or subscriptions.

## Two free modes in 2.1.0

Choose **Classic Mode** or **AI Research Mode** in the toolbar popup or the library header. The choice stays in this browser profile and applies across extension tabs. Both modes share one library. Switching modes leaves your saved data intact. Full backups include research data even when you export from Classic.

- **Classic Mode** opens a simpler reading layout. Save the current article, read offline, search, highlight, add notes, and export Markdown. Expand **Edit title and tags** to organize an article. The popup waits for Save before extracting the page.
- **AI Research Mode** includes the Context Builder, prompts, collections, token estimates, AI responses and advanced exports. Switch modes to access saved research at any time. Classic Mode is the default when no preference has been saved.

The original 1.1.0 implementation is preserved at commit `4686122`. The 2.0.0 merge is `3944ad7`. See [release materials](docs/release/2.0.0/) for the historical 2.0 handoff. GitHub builds do not submit updates to the Chrome Web Store.

## Start in the cloud

1. Open this repository on GitHub and choose **Code → Codespaces → Create codespace on main**.
2. The dev container installs dependencies and builds the extension automatically.
3. Run `npm run check` for TypeScript checks, unit tests, and a production build.
4. Run `npm run dev` to rebuild source changes. Restart it after editing files in `public/`.
5. Download the `dist` folder from Codespaces to your computer to test in your browser.

Codespaces is the development environment. The installed extension runs on the user's device; article content is not sent to Codespaces or GitHub. Codespaces usage is subject to your GitHub plan.

## Try the extension

Either build locally with Node.js 24 (`npm ci` then `npm run build`), or download **local-reader-extension** from a successful run under this repository's **Actions** tab.

1. Extract the downloaded build to a folder containing `manifest.json`.
2. Open `chrome://extensions` or `edge://extensions` and enable Developer mode.
3. Choose **Load unpacked** and select that folder (or the local `dist` folder).
4. Pin Local Reader. Open a normal HTTP/HTTPS article and click its toolbar icon to open the popup.
5. Choose **Save this page**. The popup confirms the saved offline copy. Choose **Open library** or a recent article to read it. Disconnect from the network and reload to check offline reading.
6. The extension's Options entry and the icon's **Open your library** context-menu action also open the library.

Restricted browser pages, browser stores, PDFs, and some complex sites cannot be saved to the library. PDFs can be added to the Context Builder instead (see Advanced tools below). Errors appear in the library. A saved copy includes extracted text and links, not media or the entire original page. Clicking a link intentionally visits the original website.

## Included

- Toolbar popup with save status, a save button, library access, and three recent articles; page context-menu saving with minimal permissions.
- Readability extraction, strict HTML sanitization, and text-only offline reading.
- URL-based duplicate handling: saving the same URL updates its saved content. Fragments are ignored; query strings are retained.
- Local library and full-text substring search (all entered words must match).
- Read/unread/archive controls, favorites, tag editing, sorting, and filters. Move items to recoverable Trash and restore them there.
- Selected-text highlights with quote context, editable highlight notes, and article notes. Search includes notes, tags and quoted text. Highlights that cannot be uniquely matched remain in the notes panel.
- Omnivore import from an extracted export folder: metadata JSON, sanitized offline HTML, and highlight Markdown retained as searchable article notes. PDF content remains a bookmark. No network access during import.
- Versioned JSON backup export and atomic restore. Restore skips URLs already present. Files up to 50 MB / 10,000 articles are accepted.
- Pocket CSV import with a preview, quoted-field support, tags, archived status, and favorites. Repeated, invalid, and already-saved URLs are skipped. Imports create bookmarks only; they do not download or contact the linked pages.
- Explicit offline downloads for up to 50 pending bookmarks per batch, with progress, cancellation, individual failure reasons, and retry. Downloaded text preserves imported titles, dates, tags, favorites, and archive state.
- Responsive, keyboard-accessible library and reader.
- Codespaces development configuration and GitHub Actions checks with a downloadable extension build.
- Full JSON backups include notes, annotations, reading state and trash. Version 1 and 2 backups still restore; new exports use version 3.

## AI Essentials (2.0, in development)

Local Reader 2.0 prepares web pages as AI-ready context. Everything runs on this device; no account, API key or AI service is involved. See [LOCAL-READER-2.0-ROADMAP.md](LOCAL-READER-2.0-ROADMAP.md).

- **Copy for AI** from the toolbar popup, without saving the page: clean Markdown with headings, lists, links, tables and code blocks, plus title, URL, author, publication date, capture date, word count and an estimated token count.
- **Copy & open** copies the context, then opens ChatGPT, Claude, Gemini, Grok, Perplexity or a custom assistant (https only; http for localhost) in a new tab. You paste it yourself. Local Reader never injects text, submits prompts or reads the assistant's page. The choice is remembered locally.
- **Context Builder** (`context.html`): preview and edit the extracted content and metadata, add a research objective, prompt template and custom instructions, include or exclude highlights and notes, and see the exact export before copying or downloading Markdown.
- **Prompt library**: 14 built-in templates, plus custom prompts you can create, edit, duplicate, delete and favourite.
- **Source-aware exports**: each source gets a stable `[S1]` identifier. Instructions, source content, highlights and notes sit in separate tagged blocks, and tag-like text inside sources is escaped. This reduces, but does not eliminate, prompt-injection risk.
- Token counts are local estimates (about four characters per token, with CJK handled separately). Each model's tokenizer differs.
- Backups now also include custom prompts, AI settings, collections and context packages. The format stays version 3, so Local Reader 1.x can still restore the articles from them. A damaged backup is rejected as a whole, and records you already have are never overwritten.

### AI Context Builder (2.0, in development)

The Context Builder (`context.html`) turns several pages into one research package.

- **Collect tabs** (popup or Context Builder): lists open tabs in this window or all windows, with title, website and status. Tick the tabs to read, or select all readable ones; nothing is read until you choose Collect. Restricted browser pages, extension stores, PDFs, unloaded tabs and repeated addresses are shown with the reason and cannot be selected. Failed tabs can be retried individually. Pages are read two at a time, up to 25 per collection.
- **Permissions**: listing tabs needs Chrome's optional `tabs` permission, requested on first use and removable in Settings. Reading a tab needs access to its site, requested for the selected sites only when you click Collect, and removed again when the collection finishes (unless you had already granted it).
- **Sources**: up to 50 sources from collected tabs, saved articles (**Add saved**) and **Preview & edit**. Include or exclude each source, reorder with the arrow buttons, remove (with Undo), and see each source's estimated tokens. Sources with the same address or the same text are flagged as duplicates.
- **Content modes** per source: full content, selected excerpts (passages you tick, quoted word for word), custom sections (split at headings), highlights and notes only, or metadata only. Gaps are marked `[…]` and each source states what was included. Nothing is summarised.
- **Token budgets**: 4,000 to 128,000 tokens or a custom value. The summary shows total, remaining capacity or overage, the largest sources with quick actions, and every excluded or reduced source. Content is never cut automatically.
- **Optional optimisation**, previewed before it is applied: removes repeated paragraphs, common boilerplate lines (share and newsletter prompts) and short text repeated across pages of the same site, and tidies whitespace. Headings, code blocks and tables are never changed. Each source lists exactly what is removed.
- The workspace is kept on this device between visits until you remove sources or choose **Clear all**. It is not included in backups; save a context package to keep a set of sources.

### Research Workspaces (2.0, in development)

- **Collections** in the library sidebar group saved articles by project (for example Market Research or Academic Research). Each shows its description, number of sources, estimated tokens, last change and saved packages. Add articles from **Add articles** or from the reader, reorder, move between collections, remove, search titles, text, highlights and notes, filter and sort, export as Markdown, archive and rename. A collection only lists articles: removing one, or deleting the collection, never deletes the article.
- **Build AI context** sends the selected sources of a collection, in order, to the Context Builder.
- **Context packages** (**Save package** in the Context Builder) keep the sources, their order, content modes and chosen passages, objective, prompt template, instructions, budget and optimisation settings, optionally linked to a collection. **Live references** read saved articles again when opened; **Snapshots** store the exact text. Pages that are not saved, were edited, or differ from the library copy are always stored as snapshots, and you are told why.
- Opening a package always shows a review first: live sources whose text, title, highlights or notes changed since saving are flagged, and sources no longer in the library are listed and left out. Nothing is silently replaced.

### Advanced tools (2.0 Phase 4, in development)

- **PDF text** (Context Builder → **PDF**, or a PDF tab in **Collect tabs**): text is read on this device with pdf.js; nothing is uploaded. Up to 10 files at a time, 50 MB and 2,000 pages each. The source keeps the title, author and date from the PDF, and the text is split into `## Page N` sections so excerpts and sections can be chosen by page. Layout is approximated: columns, tables and footnotes may come out in reading order only. Password-protected files, damaged files and files without a text layer (scanned images) are refused with a message. There is no text recognition (OCR). A PDF tab is downloaded again from its address without cookies or referrer, and redirects are not followed, so PDFs that need a sign-in or move to another address cannot be collected. PDFs added from this computer are stored only as snapshots, under their file name; the folder path is never recorded.
- **Collect documentation** (Context Builder): enter a documentation page, and Local Reader lists the pages it links to under the same address prefix (you can shorten or lengthen the prefix). Only that website is requested from Chrome, and access added for the panel is removed when it closes. Pages are fetched without cookies or referrer, two at a time, up to 25 per collection and 300 listed links, with Stop and per-page Retry. Redirects are not followed; a page that redirects is reported instead, so no other address is contacted. Script-rendered and signed-in pages may be empty or fail; open those in tabs and use **Collect tabs**.
- **Near-duplicate detection**: besides identical addresses and text, sources that are mostly the same (for example a mirror or an updated copy) are flagged as “N% similar to S2” or “Mostly contained in S2”, and listed in the summary. Addresses are compared without tracking parameters (`utm_*`, `fbclid` and similar). Nothing is excluded or removed automatically; you decide.
- **Export formats**: Markdown (default), JSON and XML. The preview always shows exactly what **Copy** and **Download** produce, in the chosen format. JSON uses `{"format": "local-reader-context", "version": 1}` with instructions, a notice, and one object per source (citation id, title, address, metadata, included parts, coverage, content, highlights, notes). XML uses `<research_context>` with escaped `<document index="…">` elements. Both keep the same source ids as the Markdown export.
- **Obsidian** (optional, nothing is installed or required): **Export for Obsidian** on an article downloads one Markdown note with YAML properties (title, source, author, dates, tags, collections), notes, highlights as callouts, and the text. **Export current view for Obsidian** in the library and **Export for Obsidian** on a collection download a ZIP with one note per article and an index note with `[[links]]`. Unzip it into a vault folder. Images are not included.
- **Redaction** (Context Builder → Redaction, off by default): replaces email addresses, phone numbers, payment card numbers (checksum verified), API keys and tokens, IP addresses, US Social Security numbers and words you list with numbered placeholders such as `[EMAIL 1]`. It applies to the preview, the copy and every download format, before anything leaves the Context Builder. Saved articles, highlights and notes are never changed. **Redaction is pattern-based and cannot guarantee that all sensitive information is removed**: names, addresses, unusual formats and text inside images are not detected, and some ordinary numbers may be over-matched. Check the preview before sharing. The words you list stay in this browser's Context Builder workspace; they are not saved in context packages or backups. Redaction runs entirely on this device.
- **AI response library** (Library → **AI responses**): paste an answer you received from an assistant, or import `.md`/`.txt` files (up to 50 at a time). Record the assistant, the question, a collection and the context package it answers. When a package is linked, its sources at that moment are stored with the response, so `[S1]` citations keep pointing at the same sources even if the package changes later; the detail view says when the package changed or was deleted, and marks citation ids it does not know. Responses are stored as plain text and can be searched, filtered by collection, edited, exported as Markdown and deleted. Local Reader never reads assistant websites; responses are added only by you.
- **Optional companions** (outside the extension, see [companions/README.md](companions/README.md)): an experimental read-only MCP server that lets an MCP client read only the JSON context files you export for it (never the whole library), and an experimental command-line helper that sends a downloaded context file to Ollama on this computer. Neither is included in the extension package, and the extension works without them.

## Backups and database upgrades

- The IndexedDB database is version 4. Each upgrade only adds stores: version 2 added prompts, settings and drafts; version 3 collections and packages; version 4 AI responses. Existing records are not rewritten.
- Backups stay format version 3. Optional keys hold prompts (`prompts`), AI settings (`aiSettings`), collections (`collections`), context packages (`contextPackages`) and AI responses (`aiResponses`). Local Reader 1.x restores the articles from any of these files and ignores the rest; every 1.x and earlier 2.0 backup restores in this version.
- A restore checks the whole file first and writes everything in one transaction: a damaged file, a repeated id or a limit being exceeded changes nothing. Records you already have (same address or id) are kept and not overwritten.
- Not in backups: the Context Builder workspace (sources being prepared, redaction settings and words), and anything from the companions.

## Organize and annotate

Open an article to edit its title and tags, favorite it, mark it read/unread, archive it, or move it to Trash. Use the library's Show, Tag and Sort controls to find items. Trash is recoverable and included in backups; this version does not permanently purge individual articles.

Select a passage inside the reader and choose **Save selected highlight**. Add notes to that highlight or to the article, then explicitly save. Highlights retain the quote plus surrounding text; if recapture changes the article, unmatched quotes are kept rather than silently attached to a different passage.

For Omnivore, unzip the original export first and choose **Import Omnivore folder**. The importer follows the metadata/content/highlights layout from the [official export implementation](https://github.com/omnivore-app/omnivore/blob/main/packages/api/src/jobs/export.ts). Review the preview before committing. Exports up to 50 MB and 10,000 items are supported. Missing HTML and PDFs remain bookmarks; the original highlight Markdown appears in Article notes.

## Privacy and durability

Only `activeTab`, `scripting`, and `contextMenus` are required. Batch downloads declare optional HTTP/HTTPS host access and request only the sites in the selected batch, directly from the download button. Collect documentation requests access to one website when you choose Find pages and removes access it added when its panel closes. PDF reading uses no extra permission: local files are read from the file you choose, and PDF tabs use the same temporary site access as Collect tabs. Browser-granted site permissions persist until revoked in extension settings. Collect tabs uses the optional `tabs` permission, requested on first use, and temporary access to the selected sites, removed when the collection finishes. There is no background crawling, telemetry, remote fonts, or remote code. IndexedDB does not require the `storage` permission. Capturing a page is initiated by the user, and sanitization strips forms, scripts, images, iframes, inline styles, and resource-loading attributes. CSP blocks images and frames; HTTP/HTTPS connections are allowed for explicit downloads.

## Download imported bookmarks

Open the library and choose **Download next … bookmarks**, then accept or decline the browser's site-access prompt. The next 50 bookmarks without text are processed sequentially; each page has a 20-second timeout and a 5 MB response limit. Successful copies are saved immediately. Cancel stops the active request and leaves unfinished bookmarks available for a later batch. Keep this tab open: closing or reloading it ends the batch. Failed items can be retried while the batch panel remains open; after reopening the library they are still pending bookmarks.

Downloads omit cookies and referrers, reject redirects, and parse HTML without running publisher scripts. Sites needing sign-in, redirects, JavaScript rendering, or anti-bot challenges may fail; open those pages normally and save with the toolbar. Images and video are excluded. No server or account is involved in extraction.

Saved data stays in this browser profile. **Uninstalling the extension or deleting the profile can erase it. Export backups regularly.** Storage quotas and disk availability still apply; local does not mean encrypted at rest. JSON backups contain plaintext article content and URLs. Restore sanitizes content again before saving. The reader sanitizes on display too. Pocket CSV files are read in the extension and are not uploaded anywhere.

## Tests

```sh
npm ci
npm run check
npx playwright install chromium
npm run test:e2e
```

On a fresh Linux environment use `npx playwright install --with-deps chromium`. `tests/e2e/phase4.spec.ts` covers PDF files and PDF tabs (offline, with password-protected, damaged, text-less, oversized and non-PDF files), documentation collection (scope, cancellation, redirects, HTTP errors, retry, no cookies), near-duplicate flags, JSON/XML/Markdown export and download equality, redaction in preview, clipboard and downloads, the AI response library with citations, Obsidian notes and ZIP files, backups with responses, and the upgrade of a Phase 3 database; its screenshots are in `docs/screenshots/phase-4/`. `tests/docs-permission.test.ts` checks the documentation collector's site-access request and removal with a stubbed `chrome.permissions`, because Chrome's prompt cannot be accepted in automation. `tests/mcp.test.ts` runs the experimental MCP companion as a real process with a context file made by the extension's JSON exporter, and checks that excluded sources, other files and full backups cannot be read; `tests/companions.test.ts` runs the Ollama helper against a mock Ollama server on 127.0.0.1. `tests/e2e/upgrade.spec.ts` installs the published 1.1.0 package (from `../../outputs/local-reader-1.1.0.zip` or `LOCAL_READER_PREVIOUS_ZIP`; skipped if absent), creates data through its UI, updates it in place to this build under the same extension id and checks every record and feature. `tests/e2e/a11y.spec.ts` checks accessible names, contrast, focus, dialogs and narrow windows in light and dark mode. Opt-in suites: `LOCAL_READER_REAL_WEB=1` (`realworld.spec.ts`, real public sites), `LOCAL_READER_BROWSERS=msedge,chrome` (`browsers.spec.ts`, installed browsers; set `LOCAL_READER_EXTENSION_DIR` to test an extracted release ZIP) and `LOCAL_READER_STORE_KIT=<folder>` (`store-kit.spec.ts`, store screenshots). `tests/e2e/ai.spec.ts` covers the 2.0 AI features in the real extension: popup extraction, clipboard contents, assistant shortcuts, Context Builder editing and export, prompt management, settings validation, unreadable pages and a large page. `tests/e2e/builder.spec.ts` covers tab collection (selection, restricted and duplicate tabs, failures and retry), reordering, exclusion, budgets and overage, content modes, optimisation, persistence, the tab-permission explanation, saved-article sources and a large collected page. `tests/e2e/research.spec.ts` covers collections (create, add from the picker and reader, reorder, search, filter, sort, move, remove, export, archive, rename), building context from a collection, live and snapshot packages with changed and missing sources, and backup round-trips with damaged files. The suites block DNS so no real site is contacted, and write screenshots to `docs/screenshots/phase-4/` (`phase-1/` to `phase-3/` hold earlier records). The test build adds the `tabs` permission and example.com site access in place of the user accepting Chrome's prompts; the prompts themselves are a manual check. The original browser test verifies IndexedDB persistence, offline reload, search, backup restore, Pocket import, batch download failure/retry, and offline reading after downloading. Unit tests cover extraction, sanitization, backups, CSV parsing, bounded downloads, cancellation, metadata preservation, and local writes. The test build grants access to one fixture domain; native permission prompt acceptance/denial and toolbar/context-menu testing in Chrome and Edge remain manual release checks. The distributed manifest has no required host permissions.

## Next milestones

The core MVP is implemented. Future enhancements are optional offline images, carefully scoped redirects, direct ZIP import, larger-library search indexing, and encrypted sync. Compatibility with every publisher is not guaranteed; signed-in and script-rendered pages work best with toolbar capture. Before store publication, complete the native permission, Chrome/Edge, real-site and publisher checks in [RELEASE.md](RELEASE.md). Privacy disclosures are in [PRIVACY.md](PRIVACY.md) and the extension's Privacy & data page.

Dependencies retain their respective licenses; `THIRD_PARTY_NOTICES.txt` in the extension package lists them (React, React DOM, Scheduler: MIT; Readability, pdf.js: Apache-2.0; DOMPurify: MPL-2.0 or Apache-2.0; idb: ISC). No project license has been selected yet.
