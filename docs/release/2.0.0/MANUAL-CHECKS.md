# Local Reader 2.0.0 — manual checks before submission

These checks could not be automated (native browser prompts, branded Chrome, assistive technology,
real third-party clients). Use a **new, disposable Chrome profile** (`chrome://settings/manageProfile`
→ Add) with no real research data. Install from the exact candidate: extract
`local-reader-2.0.0.zip` to a folder, open `chrome://extensions`, enable Developer mode,
**Load unpacked**, choose the folder.

| # | Action | Expected result |
| --- | --- | --- |
| 1 | Install as above in Google Chrome (120 or later). | The card shows "Local Reader: Web to AI Context" 2.0.0 with no errors. Details → Site access shows no sites granted. |
| 2 | Open a news article (for example a Wikipedia page). Click the toolbar icon. | The popup shows the title, site, word count and "≈N tokens". |
| 3 | Click **Copy for AI**, paste into a text editor. | Markdown with a `### [S1]` heading and the title, the URL, author/date lines and the article text. |
| 4 | In the popup choose an assistant, click **Copy & open**. | The assistant opens in a new tab. Nothing is typed into it. The clipboard holds the context. |
| 5 | Popup → **Collect tabs…** for the first time. | Chrome asks to "Read your browsing history" (tabs). **Deny** first: the panel explains why it is needed and nothing breaks. Then try again and **Allow**: open tabs are listed. |
| 6 | Tick two normal tabs, click **Collect**. | Chrome asks for access to those sites only. Allow. Both are added. Afterwards `chrome://extensions` → Details → Site access shows no added sites. |
| 7 | Repeat 6 and **Deny** the site prompt. | A clear message; nothing collected; no error page. |
| 8 | Context Builder → **Docs**, enter `https://docs.python.org/3/tutorial/`, **Find pages**. | Chrome asks for docs.python.org only. Allow, pick 3 pages, Collect. Close the panel: site access is removed again. |
| 9 | Open a PDF in a tab (for example an arXiv paper PDF), then Collect tabs → select it. | It is added with `## Page N` sections. |
| 10 | Context Builder → **PDF**, choose a local text PDF and a scanned (image-only) PDF. | The text PDF is added; the scanned one is refused with "no text layer". |
| 11 | Right-click a page → **Save article to Local Reader**. Right-click the toolbar icon → **Open your library**. | The article is saved; the library opens. |
| 12 | Switch the OS to dark mode and back. | Popup, library, Context Builder are readable in both. |
| 13 | Screen reader (NVDA on Windows or VoiceOver on macOS): Tab through the popup, the library and the Context Builder; open and close the Docs dialog. | Every control is announced with a name; dialogs take focus and return it on Escape; status messages ("Copied", "Saved") are announced. |
| 14 | Update path: in another disposable profile install 1.1.0 from the store, save two articles with a highlight and note, then load 2.0.0 over it (or wait for the store update after publishing). | Articles, highlights, notes and trash are unchanged; the Context Builder can add them. (Automated with the same-ID path in `tests/e2e/upgrade.spec.ts`.) |
| 15 | Repeat 1–4 and 6 in Microsoft Edge. | Same results. (Automated smoke test passed in Edge 158.) |
| 16 | Privacy policy URL. | After merging, https://github.com/limkxrby/local-reader/blob/main/PRIVACY.md shows the 2.0 policy (mentions the Context Builder, PDFs and redaction). |

## Optional companions (not part of the release)

- **MCP companion:** configure it in a real MCP client (for example Claude Desktop) with one
  exported context JSON file. Expected: the client lists `list_context`, `search_sources`,
  `get_source`; only the sources in that file are returned; passing a full backup is refused.
  Until this is done, keep the companion labelled experimental.
- **Ollama companion:** needs Ollama and a model installed (not done; requires your approval and a
  model download). Expected: the answer is saved as Markdown and imports into AI responses.

## Known site limitations (documented, not bugs)

- Reddit: new Reddit returns only page chrome to the extractor; old.reddit.com refuses automated
  browsers (HTTP 403). Users can select the text and use Preview & edit.
- X/Twitter and other sign-in walls: reported as "cannot be read".
- Chrome Web Store and browser pages: refused by the browser, reported clearly.
- PDFs without title metadata are named after the file or URL (for example `1706.03762`).
