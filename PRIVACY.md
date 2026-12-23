# Local Reader privacy policy

Applies to Local Reader 2.0.0, 2.1.0, 2.1.1 and 2.1.2. Updated December 22, 2026.

## Your library and mode preference

Versions 2.1.0 through 2.1.2 include Classic Mode and AI Research Mode. Both use the same library. Switching modes hides or shows research tools and keeps existing data, including saved research. It does not revoke permissions or delete anything.

When you choose a mode, Local Reader saves only the value "classic" or "research" under "local-reader-mode" in the extension’s localStorage in this browser profile. The popup and library use that choice when reopened. Local Reader does not send the preference anywhere, sync it between devices or include it in library backups. Change it in either selector. Clearing the preference restores the Classic Mode default. Version 2.0.0 has no mode selector.

Local Reader stores article text, URLs, titles, dates, tags, reading state, notes, highlights, trash, research collections, saved context packages and AI responses you add inside your browser profile using IndexedDB. No account is required. There is no analytics, advertising, telemetry, cloud database, or sync service.

## Page access and sharing

The popup checks the current tab’s address and title against your library. In Classic Mode, it waits until you choose Save to extract the article. In version 2.0.0 and in AI Research Mode, opening the popup extracts the current page locally to show its length and prepare Copy for AI. Opening the popup alone does not add an article to your library. Save from the page menu also reads and stores the article. Preview & edit can store a local draft. Copy for AI places text on your clipboard only when you click. Opening an AI assistant opens that website in a new tab. Opening the site does not send your article, enter text or read the conversation. Custom prompts and AI settings are stored with your library. Pocket CSV files and extracted Omnivore folders are processed locally and never uploaded. Explicit batch downloads contact the websites you selected after requesting optional site access. Those sites see your network request and IP address. Downloads omit sign-in cookies and referrers. Following an original-page link visits that site using your normal browser settings.

## Optional sources and research tools

Collect tabs is optional. The first time you use it, Chrome asks you to let Local Reader read your browsing history. Local Reader uses this only to list the titles and addresses of open tabs while the Collect tabs panel is open, and never stores that list. A page is read only when you tick it and choose Collect, after Chrome grants access to that site. Access added for a collection is removed when it finishes. Collected pages, your edits and Context Builder settings are kept on this device until you remove them or choose Clear all. They are not part of library backups. Research collections and saved context packages are stored on this device and included in backups. A snapshot package contains the full text of its sources. You can remove tab access in the Context Builder settings or in your browser’s extension settings.

PDF files you add are read on this device by the bundled pdf.js library and are never uploaded. A PDF open in a tab is downloaded again from its address, only when you choose Collect, without cookies or referrer. Collect documentation contacts only the website you enter, after Chrome grants access to it, and only the pages you select. Requests carry no cookies or referrer, redirects are not followed, and access added for the panel is removed when it closes. The website sees those requests and your IP address.

Redaction in the Context Builder runs on this device. It changes only what you copy or download. Saved articles are not changed. It is pattern-based and cannot guarantee that every piece of sensitive information is removed, so check the preview before sharing. Words you ask it to redact stay in the Context Builder on this device and are not saved in packages or backups.

AI responses you paste or import are stored on this device with your library and included in backups. Local Reader does not monitor your conversations. As with other pages, invoking the extension on an assistant page can process visible text. Obsidian exports, JSON and XML files are downloaded to your computer. These exports do not contact Obsidian or any other service.

The optional, experimental companions (an MCP server and an Ollama helper) are separate programs that are not part of the extension. They run only when you start them on your computer. The MCP server reads only the JSON context files you export from the Context Builder and name in its configuration (never your whole library or a backup), and gives those sources to the MCP client you connect it to. If that client uses a cloud AI model, those sources are sent to that service under its terms. The Ollama helper connects only to Ollama on this computer.

## Retention and controls

Saved reader pages strip scripts and remote media. The database and JSON exports are not encrypted by Local Reader. Anyone with access to your browser profile or backups may be able to read them.

You can recover articles from Trash. Trashed articles remain in storage and backups until the extension/profile is removed. Uninstalling the extension or deleting your browser profile may erase the library. Backups remain wherever you saved them. You control their retention and deletion.

Revoke optional site access through your browser's extension settings. Core saving, reading, import, search and export work without persistent access to every site.

For questions, use [project issues](https://github.com/limkxrby/local-reader/issues). Reports there are public. Do not attach private articles, browsing history or backups.
