# Local Reader 2.0.0 — Chrome Web Store listing draft

Draft only. Nothing here has been submitted. Review every field in your own developer dashboard
before submitting; the dashboard's current wording and categories take precedence.

Published version: 1.1.0. Candidate: **2.0.0** (major: new AI context features, a new optional
`tabs` permission and a new name).

## Name (from manifest `name`, max 75 characters)

Local Reader: Web to AI Context

## Summary (from manifest `description`, max 132 characters)

Turn web pages, docs and PDFs into clean, source-cited context for AI. Research library and token budgets, all on your device.

## Category

Productivity (or the closest current category, such as Tools).

## Tagline for graphics

Read. Collect. Connect to AI.

## Detailed description

Read. Collect. Connect to AI.

Local Reader turns the pages you read into clean, source-cited context you can paste into any AI assistant, and keeps your research in a library on your own device. No account, no API key, no AI service built in.

COPY FOR AI
- One click in the toolbar copies the current article as clean Markdown: headings, lists, links, tables and code blocks, with title, address, author, date and an estimated token count.
- Copy & open: copy the context, then open ChatGPT, Claude, Gemini, Grok, Perplexity or your own assistant in a new tab. You paste it yourself; Local Reader never types into or reads the assistant's page.

CONTEXT BUILDER
- Combine saved articles, open tabs you choose, PDFs and documentation pages into one research package.
- Every source gets a stable ID ([S1], [S2], …) with its title and link, so answers can cite what they used.
- Token budgets from 4,000 to 128,000 tokens or a custom value. See the total, what is over budget and the largest sources. Nothing is cut without you deciding.
- Choose full text, selected passages, sections, highlights and notes, or metadata only, per source.
- Optional clean-up of repeated paragraphs and boilerplate, previewed before it is applied.
- 14 prompt templates plus your own; add a research objective and instructions.
- Export as Markdown, JSON or XML. The preview shows exactly what will be copied or downloaded.
- Optional redaction of email addresses, phone numbers, card numbers, keys and words you list. It is pattern-based, so check the preview before sharing; it cannot catch everything.

RESEARCH LIBRARY
- Save articles for offline reading. Search, tag, favourite, archive; recoverable trash.
- Highlight passages and add notes.
- Collections group sources by project; context packages save a set of sources and settings to reuse.
- Keep the AI answers you choose to paste in, linked to the sources they cite.
- Export to Markdown or Obsidian notes; full JSON backups and restore.
- Import Pocket CSV and Omnivore exports.

PDFS AND DOCUMENTATION
- Read text PDFs on this device (up to 50 MB and 2,000 pages each). Scanned PDFs without a text layer are not supported.
- Collect documentation: list the pages under a docs address and add the ones you pick.

LOCAL AND PRIVATE
- Your library stays in this browser profile. No account, analytics, tracking or developer server.
- Nothing is sent to an AI service by Local Reader. You decide what to copy and where to paste it.
- Site access is requested only when you use a feature that needs it, for the sites you chose; access added for collecting tabs or docs is removed afterwards.
- Exports never include cookies or passwords.

GOOD TO KNOW
- Some sites cannot be read: pages behind sign-in walls, script-heavy pages, browser and store pages. Use the page in a tab and Collect tabs, or copy the text yourself.
- Token counts are estimates; each model counts differently.
- Uninstalling the extension or deleting the browser profile removes your library. Export backups regularly.

## Privacy policy URL

https://github.com/limkxrby/local-reader/blob/main/PRIVACY.md

The 2.0 policy is in `PRIVACY.md` on `dev/local-reader-2.0`. It reaches that URL only after the
branch is merged into `main`. Do not submit 2.0 while the URL still shows the 1.x policy.

## Support URL

https://github.com/limkxrby/local-reader/issues

## Release notes (2.0.0)

Local Reader 2.0 adds AI context tools while keeping everything on your device:
- Copy for AI from the toolbar, with token estimates, and Copy & open for popular assistants.
- Context Builder: combine saved articles, open tabs, PDFs and documentation pages into one source-cited package with a token budget.
- Prompt library, research objective and custom instructions.
- Markdown, JSON and XML exports with stable source IDs; optional pattern-based redaction.
- Collections, reusable context packages and an AI response library.
- PDF text reading on this device and documentation collection.
- Obsidian export.
Your existing library, notes, highlights and backups carry over unchanged. New optional permission: tabs (asked for only when you first use Collect tabs).
