# Local Reader

A local-first read-later browser extension. Save article text to an offline library with no account, backend, analytics, or subscriptions.

**Status: MVP 1.0.0 implemented, packaged for testing.** Chrome/Edge Manifest V3, TypeScript, React, Mozilla Readability, DOMPurify, and IndexedDB. Public store submission and native Chrome/Edge release checks remain publisher tasks; see [RELEASE.md](RELEASE.md).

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

Restricted browser pages, browser stores, PDFs, and some complex sites cannot be saved. Errors appear in the library. A saved copy includes extracted text and links, not media or the entire original page. Clicking a link intentionally visits the original website.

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

## Organize and annotate

Open an article to edit its title and tags, favorite it, mark it read/unread, archive it, or move it to Trash. Use the library's Show, Tag and Sort controls to find items. Trash is recoverable and included in backups; this version does not permanently purge individual articles.

Select a passage inside the reader and choose **Save selected highlight**. Add notes to that highlight or to the article, then explicitly save. Highlights retain the quote plus surrounding text; if recapture changes the article, unmatched quotes are kept rather than silently attached to a different passage.

For Omnivore, unzip the original export first and choose **Import Omnivore folder**. The importer follows the metadata/content/highlights layout from the [official export implementation](https://github.com/omnivore-app/omnivore/blob/main/packages/api/src/jobs/export.ts). Review the preview before committing. Exports up to 50 MB and 10,000 items are supported. Missing HTML and PDFs remain bookmarks; the original highlight Markdown appears in Article notes.

## Privacy and durability

Only `activeTab`, `scripting`, and `contextMenus` are required. Batch downloads declare optional HTTP/HTTPS host access and request only the sites in the selected batch, directly from the download button. Browser-granted site permissions persist until revoked in extension settings. Collect tabs uses the optional `tabs` permission, requested on first use, and temporary access to the selected sites, removed when the collection finishes. There is no background crawling, telemetry, remote fonts, or remote code. IndexedDB does not require the `storage` permission. Capturing a page is initiated by the user, and sanitization strips forms, scripts, images, iframes, inline styles, and resource-loading attributes. CSP blocks images and frames; HTTP/HTTPS connections are allowed for explicit downloads.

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

On a fresh Linux environment use `npx playwright install --with-deps chromium`. `tests/e2e/ai.spec.ts` covers the 2.0 AI features in the real extension: popup extraction, clipboard contents, assistant shortcuts, Context Builder editing and export, prompt management, settings validation, unreadable pages and a large page. `tests/e2e/builder.spec.ts` covers tab collection (selection, restricted and duplicate tabs, failures and retry), reordering, exclusion, budgets and overage, content modes, optimisation, persistence, the tab-permission explanation, saved-article sources and a large collected page. `tests/e2e/research.spec.ts` covers collections (create, add from the picker and reader, reorder, search, filter, sort, move, remove, export, archive, rename), building context from a collection, live and snapshot packages with changed and missing sources, and backup round-trips with damaged files. The suites block DNS so no real site is contacted, and write screenshots to `docs/screenshots/phase-3/` (`phase-1/` and `phase-2/` hold earlier records). The test build adds the `tabs` permission and example.com site access in place of the user accepting Chrome's prompts; the prompts themselves are a manual check. The original browser test verifies IndexedDB persistence, offline reload, search, backup restore, Pocket import, batch download failure/retry, and offline reading after downloading. Unit tests cover extraction, sanitization, backups, CSV parsing, bounded downloads, cancellation, metadata preservation, and local writes. The test build grants access to one fixture domain; native permission prompt acceptance/denial and toolbar/context-menu testing in Chrome and Edge remain manual release checks. The distributed manifest has no required host permissions.

## Next milestones

The core MVP is implemented. Future enhancements are optional offline images, carefully scoped redirects, direct ZIP import, PDFs, larger-library search indexing, and encrypted sync. Compatibility with every publisher is not guaranteed; signed-in and script-rendered pages work best with toolbar capture. Before store publication, complete the native permission, Chrome/Edge, real-site and publisher checks in [RELEASE.md](RELEASE.md). Privacy disclosures are in [PRIVACY.md](PRIVACY.md) and the extension's Privacy & data page.

Dependencies retain their respective licenses. No project license has been selected yet.
