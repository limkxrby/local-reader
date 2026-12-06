# Local Reader 2.0.0 — permission justifications and privacy-practices draft

Draft for the Chrome Web Store "Privacy practices" tab. Review the dashboard's current
questions in your own account; answer them from the facts below. Nothing has been submitted.

## Single purpose

Turn web pages, PDFs and documentation the user chooses into clean, source-cited context for AI
assistants, and keep that research in a local reading library.

## Permission justifications

**activeTab** — Gives temporary access to the tab the user is on when they open the toolbar
popup or use the page context menu, so Local Reader can read that page (Copy for AI, Save
article, Preview & edit). No access to other tabs.

**scripting** — Runs the extractor bundled in the package (`extractor.js`) in the page the user
chose, to produce readable text. Also checks whether a chosen tab is showing a PDF. No remote
script is downloaded or run.

**contextMenus** — Adds "Save article to Local Reader" to the page menu, and "Open your library" and
"Open Context Builder" to the
toolbar icon menu.

**tabs (optional, requested on first use of Collect tabs)** — Lists the open tabs' titles and
addresses inside the Collect tabs panel so the user can tick which ones to read. Nothing is read
until the user chooses Collect. It can be removed in Local Reader's Settings.

**Host permissions http://\*/\* and https://\*/\* (optional, never granted at install)** — Requested
only for the specific sites the user picks, at the moment they use a feature that needs them:
collecting selected tabs or a PDF tab, collecting pages from one documentation site, or
downloading imported bookmarks. Access added for collecting tabs or documentation is removed
when that collection finishes. Requests send no cookies and no referrer and do not follow
redirects. Declining leaves everything else working.

## Remote code

No. All code is in the package (React, Mozilla Readability, DOMPurify, pdf.js and the pdf.js
worker are bundled). The extension pages' CSP is `script-src 'self'`. Page HTML is sanitised
with DOMPurify and never run.

## Data usage — facts for the disclosure questions

- **Website content** the user chooses (page text, titles, addresses, PDF text) is processed and,
  when the user saves it, stored on the device in IndexedDB. It is not sent to the developer or to
  any server operated for Local Reader.
- **User-created content** (notes, highlights, tags, collections, prompts, pasted AI answers) is
  stored on the device only.
- **No** personally identifiable information, health, financial, authentication, personal
  communications, location or browsing-history data is collected or transmitted. The tab list
  shown by Collect tabs is read only while the panel is open and is not stored.
- **No** analytics, telemetry, advertising, crash reporting, account or sign-in.
- **No** AI service is contacted by the extension. Copy & open copies text to the clipboard and
  opens the assistant's website in a new tab; the user pastes it. Local Reader does not read,
  type into or submit the assistant's page.
- **Network requests** happen only on explicit user action, to the site the user chose: reading a
  PDF tab again from its address, collecting documentation pages, downloading imported
  bookmarks. That site receives a normal request (without cookies or referrer).
- Exports, backups and the clipboard are written only when the user chooses. Exports contain no
  cookies, passwords or browser credentials. Local data and backups are not encrypted by the
  extension.

Suggested certifications (confirm against the dashboard wording): data is not sold to third
parties; not used or transferred for purposes unrelated to the single purpose; not used or
transferred to determine creditworthiness or for lending.

Because website content is handled only on the device, a reasonable reading is that no user data
is "collected" by the developer. If the dashboard's definitions treat on-device handling of
website content as collection, declare only **Website content**, with the
note "Processed and stored locally; never transmitted to the developer."

## Optional companions

The MCP server and the Ollama helper in `companions/` are **not** part of the extension package and
are experimental. Do not mention them in the store listing.
