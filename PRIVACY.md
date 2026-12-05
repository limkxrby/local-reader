# Local Reader privacy policy

Applies to version 2.0.0 (in development).

Local Reader stores article text, URLs, titles, dates, tags, reading state, notes, highlights, trash, research collections and saved context packages inside your browser profile using IndexedDB. No account is required. There is no analytics, advertising, telemetry, cloud database, or sync service.

Local Reader reads a page only after you click its toolbar button or choose Save from the page menu. Opening the toolbar button reads the current page on this device to show its length and prepare Copy for AI; nothing is saved unless you choose Save. Copy for AI places text on your clipboard only when you click. Opening an AI assistant opens that website in a new tab; Local Reader does not send it any content, type into it or read it. Custom prompts and AI settings are stored with your library. Pocket CSV files and extracted Omnivore folders are processed locally and never uploaded. Explicit batch downloads contact the websites you selected after requesting optional site access. Those sites see your network request and IP address. Downloads omit sign-in cookies and referrers. Following an original-page link visits that site using your normal browser settings.

Collect tabs is optional. The first time you use it, Chrome asks you to let Local Reader read your browsing history; Local Reader uses this only to list the titles and addresses of open tabs while the Collect tabs panel is open, and never stores that list. A page is read only when you tick it and choose Collect, after Chrome grants access to that site; access added for a collection is removed when it finishes. Collected pages, your edits and Context Builder settings are kept on this device until you remove them or choose Clear all. They are not part of library backups. Research collections and saved context packages are stored on this device and included in backups; a snapshot package contains the full text of its sources. You can remove tab access in the Context Builder settings or in your browser’s extension settings.

Saved reader pages strip scripts and remote media. The database and JSON exports are not encrypted by Local Reader. Anyone with access to your browser profile or backups may be able to read them.

Trash is recoverable: trashed articles remain in storage and backups until the extension/profile is removed. Uninstalling the extension or deleting your browser profile may erase the library. Backups remain wherever you saved them; you control their retention and deletion.

Revoke optional site access through your browser's extension settings. Core saving, reading, import, search and export work without persistent access to every site.

Questions: [project issues](https://github.com/limkxrby/local-reader/issues). Reports there are public. Do not attach private articles, browsing history or backups.
