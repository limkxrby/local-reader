import { test, expect, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { clipboard, extensionRequests, launch, launchResearch, makePdf, openPopup, paragraph, shots } from './helpers';

// Advanced research tools (Phase 4) in the built extension running in Chromium.

const preview = (page: Page) => page.getByLabel('Exact text that will be copied');
const sourceList = (page: Page) => page.locator('.source-list > li');
const pdfFile = (name: string, buffer: Buffer) => ({ name, mimeType: 'application/pdf', buffer });
const report = makePdf([
  ['Quarterly report', '', 'Revenue grew in every region during the quarter.', 'The (main) driver was local research tools.'],
  ['Second page', '', 'Costs stayed flat. Contact finance@example.org for details.'],
  ['Third page', '', 'Outlook: steady growth.'],
], { title: 'Q3 research report', author: 'Dana Writer', date: 'D:20240115093000Z' });

test('reads PDFs from this computer and from tabs, offline, and reports unreadable files', async ({}, testInfo) => {
  const { context, id, requests, close } = await launchResearch(testInfo, { tabs: true, pages: {
    '/files/brief.pdf': { contentType: 'application/pdf', body: makePdf([['Tab brief', '', 'A PDF opened in a browser tab.']], { title: 'Browser tab brief' }) },
  } });
  try {
    await context.addCookies([{ name: 'session', value: 'SECRET-SESSION', domain: 'example.com', path: '/', secure: true }]);
    const builder = await context.newPage();
    await builder.setViewportSize({ width: 1440, height: 1000 });
    const remote = extensionRequests(builder);
    await builder.goto(`chrome-extension://${id}/context.html`);
    await expect(builder.getByRole('button', { name: 'Add PDF files' })).toBeVisible();

    // Offline: nothing is fetched to read a PDF, including the pdf.js worker.
    await context.setOffline(true);
    const big = makePdf(Array.from({ length: 300 }, (_, i) => [`Page heading ${i + 1}`, '', `${paragraph}${paragraph}`]), { title: 'Long manual' });
    const started = Date.now();
    await builder.getByLabel('Choose PDF files').setInputFiles([
      pdfFile('q3-report.pdf', report), pdfFile('locked.pdf', makePdf([['Secret']], { encrypted: true })),
      pdfFile('scan.pdf', makePdf([[''], ['']], { textless: true })), pdfFile('broken.pdf', Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(4000, 7)])),
      { name: 'notes.pdf', mimeType: 'application/pdf', buffer: Buffer.from('This is not a PDF at all') }, pdfFile('manual.pdf', big),
    ]);
    const note = builder.locator('.notice > span');
    await expect(note).toContainText('Added 2 PDFs.', { timeout: 30_000 });
    console.log(`Read 6 PDF files (one 300 pages) in ${Date.now() - started} ms`);
    await expect(note.locator('li')).toHaveCount(4);
    expect(await note.textContent()).not.toContain('..');
    await expect(note).toContainText('locked.pdf: This PDF is password-protected');
    await expect(note).toContainText('scan.pdf: This PDF has no text layer');
    await expect(note).toContainText('broken.pdf: This PDF could not be read');
    await expect(note).toContainText('notes.pdf: This file is not a PDF');
    await context.setOffline(false);
    await builder.screenshot({ path: join(shots, 'pdf-import.png') });

    await sourceList(builder).filter({ hasText: 'Q3 research report' }).getByRole('button').first().click();
    const detail = builder.getByRole('region', { name: /Selected source/ });
    await expect(detail.getByLabel('Title')).toHaveValue('Q3 research report');
    await expect(detail.getByLabel('Author')).toHaveValue('Dana Writer');
    await expect(detail.getByLabel('Publication date')).toHaveValue('2024-01-15');
    await expect(detail).toContainText('Local file “q3-report.pdf”');
    const content = await detail.getByLabel(/Extracted content/).inputValue();
    expect(content.indexOf('## Page 1')).toBeLessThan(content.indexOf('## Page 2'));
    expect(content.indexOf('## Page 2')).toBeLessThan(content.indexOf('## Page 3'));
    expect(content).toContain('Revenue grew in every region during the quarter. The (main) driver was local research tools.');
    await expect(preview(builder)).toContainText('- Source: local file “q3-report.pdf”');
    await detail.screenshot({ path: join(shots, 'pdf-content.png') });
    // Pages are sections, so single pages can be chosen.
    await detail.getByLabel('Custom sections').check();
    await expect(detail.getByRole('list', { name: 'Sections to include' }).getByRole('listitem')).toHaveCount(3);
    const manual = await (async () => { await sourceList(builder).filter({ hasText: 'Long manual' }).getByRole('button').first().click(); return detail.getByLabel(/Extracted content/).inputValue(); })();
    expect(manual).toContain('## Page 300');

    // A PDF open in a tab is collected without the browser's cookies.
    const tab = await context.newPage();
    await tab.goto('https://example.com/files/brief.pdf').catch(() => undefined);
    await builder.bringToFront();
    await builder.getByRole('button', { name: 'Collect tabs' }).click();
    const dialog = builder.getByRole('dialog', { name: 'Collect open tabs' });
    const row = dialog.getByRole('listitem').filter({ hasText: 'brief.pdf' });
    await expect(row).toContainText('· PDF');
    await row.getByRole('checkbox').check();
    await dialog.getByRole('button', { name: 'Collect 1 tab' }).click();
    await expect(row).toContainText(/Added · ≈[\d,]+ tokens/);
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(sourceList(builder).filter({ hasText: 'Browser tab brief' })).toBeVisible();
    const fromExtension = requests.filter(r => r.url.endsWith('/files/brief.pdf') && r.from.startsWith('chrome-extension://'));
    expect(fromExtension.length).toBeGreaterThan(0);
    expect(fromExtension.every(r => !r.cookie.includes('SECRET-SESSION'))).toBe(true);
    expect(remote.filter(u => !u.endsWith('/files/brief.pdf'))).toEqual([]);

    // The PDF text goes into the export like any other source.
    const output = await preview(builder).textContent();
    expect(output).toContain('[S1] Q3 research report');
    expect(output).toContain('Browser tab brief');
  } finally { await close(); }
});

const docPage = (title: string, body: string, nav = '') => `<html><head><title>${title} | Docs</title></head><body>${nav}<main><article><h1>${title}</h1>${body}</article></main></body></html>`;
const nav = `<nav><a href="/docs/guide/start">Start</a><a href="install">Install</a><a href="install-copy?utm_source=feed">Install (mirror)</a><a href="config#options">Config</a>
  <a href="config">Config again</a><a href="moved">Moved page</a><a href="away">Partner page</a><a href="broken">Broken page</a><a href="slow">Slow page</a>
  <a href="/blog/news">Blog</a><a href="https://other.example/docs/guide/x">Other site</a><a href="javascript:alert(1)">Script</a><a href="/docs/guide/files/a.zip">Download</a></nav>`;
const install = `<p>${paragraph}</p><p>Install the command line tool, then check the version. ${paragraph}</p><pre><code>npm install --global local-tool
local-tool --version</code></pre><table><tr><th>Platform</th><th>Command</th></tr><tr><td>Windows</td><td>winget install tool</td></tr></table><p>${paragraph}</p>`;

test('collects documentation pages from one section, without cookies, and handles failures', async ({}, testInfo) => {
  const { context, id, requests, close } = await launchResearch(testInfo, { pages: {
    '/docs/guide/start': docPage('Getting started', `<p>${paragraph}</p>`, nav),
    '/docs/guide/install': docPage('Install', install),
    '/docs/guide/install-copy': docPage('Install (mirror)', `${install}<p>Mirrored by a partner site.</p>`),
    '/docs/guide/config': docPage('Configuration', `<p>Set options in a config file. ${paragraph}</p><pre><code>{ "theme": "dark" }</code></pre>`),
    '/docs/guide/moved': { status: 301, headers: { location: '/docs/guide/config-new' } },
    '/docs/guide/config-new': docPage('Configuration (new)', `<p>The new configuration page. ${paragraph}</p>`),
    '/docs/guide/away': { status: 302, headers: { location: 'https://other.example/landing' } },
    '/docs/guide/broken': { status: 500, body: 'Server error' },
    '/docs/guide/slow': { delay: 4000, body: docPage('Slow page', `<p>${paragraph}</p>`) },
  } });
  try {
    await context.addCookies([{ name: 'session', value: 'SECRET-SESSION', domain: 'example.com', path: '/', secure: true }]);
    const builder = await context.newPage();
    await builder.setViewportSize({ width: 1440, height: 1000 });
    await builder.goto(`chrome-extension://${id}/context.html`);
    await builder.getByRole('button', { name: 'Collect documentation' }).click();
    const dialog = builder.getByRole('dialog', { name: 'Collect documentation' });
    // Unsupported schemes are refused before anything is requested.
    await dialog.getByLabel('Documentation page').fill('ftp://example.com/docs/');
    await dialog.getByRole('button', { name: 'Find pages' }).click();
    await expect(dialog.getByRole('alert')).toContainText('starting with https://');
    await dialog.screenshot({ path: join(shots, 'docs-error.png') });
    await dialog.getByLabel('Documentation page').fill('https://example.com/docs/guide/start');
    await dialog.getByRole('button', { name: 'Find pages' }).click();
    const list = dialog.getByRole('list', { name: 'Documentation pages' });
    const titles = ['Getting started', 'Install', 'Install (mirror)', 'Config', 'Moved page', 'Partner page', 'Broken page', 'Slow page'];
    await expect(list.getByRole('listitem')).toHaveCount(titles.length);
    for (const [i, title] of titles.entries()) await expect(list.getByRole('listitem').nth(i).locator('.tab-title')).toHaveText(title);
    await expect(dialog).not.toContainText('Blog');
    await expect(dialog).not.toContainText('Other site');
    await dialog.screenshot({ path: join(shots, 'docs-collector.png') });

    // Cancel a collection while the slow page is still loading.
    const row = (title: string) => list.getByRole('listitem').filter({ has: builder.locator('.tab-title', { hasText: new RegExp(`^${title.replace(/[()]/g, '\\$&')}$`) }) });
    await row('Slow page').getByRole('checkbox').check();
    await dialog.getByRole('button', { name: 'Collect 1 page' }).click();
    await expect(row('Slow page')).toContainText('Reading…');
    await dialog.getByRole('button', { name: 'Stop' }).click();
    await expect(row('Slow page')).toContainText('Stopped');

    await dialog.getByLabel(/Select the first \d+ pages/).check();
    await row('Slow page').getByRole('checkbox').uncheck();
    await dialog.getByRole('button', { name: 'Collect 7 pages' }).click();
    await expect(row('Install')).toContainText('Added', { timeout: 20_000 });
    // Redirects are reported and never followed: neither target is requested.
    await expect(row('Moved page')).toContainText('redirects to another page');
    await expect(row('Partner page')).toContainText('redirects to another page');
    await expect(row('Broken page')).toContainText('HTTP 500');
    await expect(row('Broken page').getByRole('button', { name: 'Retry Broken page' })).toBeVisible();
    await dialog.screenshot({ path: join(shots, 'docs-results.png') });
    await dialog.getByRole('button', { name: 'Done' }).click();

    // Code blocks and tables survive.
    await expect(sourceList(builder)).toHaveCount(4);
    const output = (await preview(builder).textContent())!;
    expect(output).toContain('npm install --global local-tool\nlocal-tool --version');
    expect(output).toContain('| Windows | winget install tool |');
    expect(output).toContain('<https://example.com/docs/guide/config>');
    // The mirror is flagged as a near duplicate but stays included.
    const mirror = sourceList(builder).filter({ hasText: 'Install (mirror)' });
    await expect(mirror).toContainText(/% similar to S2|Mostly contained in S2/);
    await expect(mirror.getByRole('checkbox')).toBeChecked();
    await expect(builder.locator('.summary-panel')).toContainText(/“Install \(mirror\)” (is \d+% similar to|is mostly contained in) S2/);
    await builder.locator('.sources').screenshot({ path: join(shots, 'duplicates.png') });

    const docRequests = requests.filter(r => r.url.includes('/docs/') && r.from.startsWith('chrome-extension://'));
    expect(docRequests.length).toBeGreaterThan(5);
    expect(docRequests.filter(r => r.cookie)).toEqual([]);
    expect(requests.some(r => r.url.includes('/blog/') || r.url.includes('config-new'))).toBe(false);
  } finally { await close(); }
});

test('switches export formats, redacts before copying and downloading, and keeps saved text unchanged', async ({}, testInfo) => {
  const sensitive = `<html><head><meta charset="utf-8"><title>Customer interview</title></head><body><article><h1>Customer interview</h1>
    <p>${paragraph} Reach Jane at jane.doe@example.org or +44 20 7946 0958.</p><p>Card 4111 1111 1111 1111 was used. ${paragraph}</p>
    <pre><code>export API_KEY=sk-proj-abcdefghijklmnopqrstuvwx1234</code></pre><p>Project Falcon is confidential. Ünïcode “quotes” &amp; &lt;tags&gt;. ${paragraph}</p></article></body></html>`;
  const { context, id, close } = await launchResearch(testInfo, { pages: { '/interview': sensitive } });
  try {
    const page = await context.newPage();
    await page.goto('https://example.com/interview');
    const popup = await openPopup(context, id, page);
    await expect(popup.locator('#status')).toContainText('tokens');
    await popup.getByRole('button', { name: 'Save article' }).click();
    await expect(popup.locator('#status')).toHaveText('Saved for offline reading.');
    await popup.close();

    const builder = await context.newPage();
    await builder.setViewportSize({ width: 1440, height: 1100 });
    await builder.goto(`chrome-extension://${id}/context.html`);
    await builder.getByRole('button', { name: 'Add saved articles' }).click();
    await builder.getByRole('dialog').getByRole('checkbox').first().check();
    await builder.getByRole('button', { name: 'Add 1 article' }).click();
    await builder.getByLabel('Research objective (optional)').fill('Summarise what jane.doe@example.org said about Project Falcon');

    // JSON and XML previews parse, and the copy and download are exactly the preview.
    const format = builder.getByLabel('Export format');
    await format.selectOption('json');
    await expect(preview(builder)).toHaveText(/^\s*\{/);
    const json = JSON.parse((await preview(builder).textContent())!);
    expect(json.sources[0]).toMatchObject({ id: 'S1', title: 'Customer interview', url: 'https://example.com/interview' });
    expect(json.sources[0].content).toContain('```\nexport API_KEY=');
    expect(json.objective).toContain('Project Falcon');
    await builder.locator('.preview').screenshot({ path: join(shots, 'export-json.png') });
    await format.selectOption('xml');
    await expect(preview(builder)).toHaveText(/^\s*</);
    const xml = (await preview(builder).textContent())!;
    const parsed = await builder.evaluate(text => { const d = new DOMParser().parseFromString(text, 'application/xml'); return { error: !!d.querySelector('parsererror'), id: d.querySelector('document')?.getAttribute('id'), content: d.querySelector('document_content')?.textContent }; }, xml);
    expect(parsed).toMatchObject({ error: false, id: 'S1' });
    expect(parsed.content).toContain('Ünïcode “quotes” & <tags>');
    await builder.locator('.preview').screenshot({ path: join(shots, 'export-xml.png') });
    await expect(builder.getByRole('button', { name: 'Download XML' })).toBeVisible();

    // Redaction: patterns plus a custom phrase, applied to the preview, the copy and the download.
    await format.selectOption('markdown');
    await builder.getByLabel('Redact sensitive information').check();
    await builder.getByLabel('Always redact these words or phrases (one per line)').fill('Project Falcon');
    const redacted = builder.locator('.redaction');
    await expect(redacted).toContainText(/\(\d+ items redacted\)/);
    await redacted.getByText(/Show what is redacted/).click();
    await redacted.screenshot({ path: join(shots, 'redaction-controls.png') });
    const out = (await preview(builder).textContent())!;
    for (const secret of ['jane.doe@example.org', '7946 0958', '4111 1111 1111 1111', 'sk-proj-abcdefghijklmnopqrstuvwx1234', 'Project Falcon']) expect(out).not.toContain(secret);
    expect(out).toContain('[EMAIL 1] said about [REDACTED 1]');
    await builder.locator('.preview').screenshot({ path: join(shots, 'redacted-preview.png') });
    await builder.getByRole('button', { name: 'Copy context' }).click();
    await expect(builder.locator('.toast')).toContainText('Copied');
    expect(await clipboard(context)).toBe(out);
    await builder.bringToFront();
    for (const kind of ['json', 'xml', 'markdown'] as const) {
      await format.selectOption(kind);
      // Wait for the preview to render the chosen format before comparing bytes.
      await expect(preview(builder)).toHaveText(kind === 'json' ? /^\s*\{/ : kind === 'xml' ? /^\s*</ : /^\s*#/);
      const shown = (await preview(builder).textContent())!;
      const [download] = await Promise.all([builder.waitForEvent('download'), builder.getByRole('button', { name: /^Download (Markdown|JSON|XML)$/ }).click()]);
      expect(download.suggestedFilename()).toMatch(new RegExp(`\\.${kind === 'markdown' ? 'md' : kind}$`));
      const file = await readFile((await download.path())!, 'utf8');
      expect(file).toBe(shown);
      expect(file).not.toContain('jane.doe@example.org');
    }

    // Saving a package keeps the format but not the redaction words; the saved article is unchanged.
    await builder.getByRole('button', { name: 'Save package' }).click();
    const save = builder.getByRole('dialog', { name: /Save/ });
    await save.getByLabel(/name/i).first().fill('Interview package');
    await save.getByRole('button', { name: /^Save/ }).click();
    await expect(builder.locator('.toast')).toContainText('Saved the package');
    const stored = await builder.evaluate(() => new Promise<string>(done => {
      const open = indexedDB.open('local-reader');
      open.onsuccess = () => { const db = open.result; const r = db.transaction('packages').objectStore('packages').getAll(); r.onsuccess = () => { db.close(); done(JSON.stringify(r.result)); }; };
    }));
    expect(stored).toContain('"format":"markdown"');
    // No redaction settings or word list is stored. The user's own objective and any snapshot
    // keep their original, unredacted text (redaction applies only to what is copied or downloaded).
    expect(stored).not.toMatch(/"redact"|"terms"/);
    const packages = JSON.parse(stored) as { settings: { objective: string }; sources: { source?: { content: string } }[] }[];
    expect(packages.every(p => !('redact' in p.settings))).toBe(true);
    const authored = packages.flatMap(p => [p.settings.objective, ...p.sources.map(x => x.source?.content ?? '')]).join('');
    expect(stored.split('Project Falcon').length - 1).toBe(authored.split('Project Falcon').length - 1);
    const library = await context.newPage();
    await library.goto(`chrome-extension://${id}/library.html`);
    const [backupDownload] = await Promise.all([library.waitForEvent('download'), library.getByRole('button', { name: 'Export backup', exact: true }).click()]);
    const backup = await readFile((await backupDownload.path())!, 'utf8');
    expect(backup).toContain('jane.doe@example.org'); // the saved article itself is unchanged
    expect(backup).not.toMatch(/"terms"|Project Falcon"\]/);
    await library.getByRole('button', { name: /Customer interview/ }).click();
    await expect(library.locator('.reader-content')).toContainText('jane.doe@example.org');

    await builder.bringToFront();
    await builder.emulateMedia({ colorScheme: 'dark' });
    await builder.screenshot({ path: join(shots, 'builder-redaction-dark.png') });
  } finally { await close(); }
});

const seed = (articles: object[]) => ({
  format: 'local-reader', version: 3, exportedAt: '2026-12-01T00:00:00Z', articles,
  collections: [{ id: 'col-1', name: 'Market Research', description: 'Pricing work', articleUrls: articles.map((a: any) => a.url), createdAt: 1, updatedAt: 1, archived: false }],
  contextPackages: [{ id: 'pkg-1', name: 'Pricing package', collectionId: 'col-1', storage: 'live', createdAt: 1, updatedAt: 1,
    settings: { objective: 'Compare', promptId: 'none', customInstructions: '', includeHighlights: true, includeNotes: true, budget: 0, optimize: { enabled: false } },
    sources: articles.map((a: any) => ({ kind: 'reference', url: a.url, title: a.title, included: true, mode: 'full', selected: [], selectedKeys: [], fingerprint: 'x' })) }],
});
const saved = (n: number, title: string) => ({ url: `https://example.com/saved/${n}`, title, byline: 'Dana', published: '2025-06-01', savedAt: 1_700_000_000_000 + n,
  content: `<h2>Part</h2><p>${title} body text.</p><pre><code>run --fast</code></pre>`, text: `${title} body text.`, tags: ['market research'], notes: 'Note text',
  annotations: [{ id: `h${n}`, quote: `${title} body`, prefix: '', suffix: '', note: 'Key', createdAt: 1 }] });

test('keeps AI responses with their citations, exports Obsidian notes and restores everything', async ({}, testInfo) => {
  const { context, id, close, restart } = await launchResearch(testInfo);
  let ctx = context, extId = id;
  try {
    let library = await ctx.newPage();
    await library.setViewportSize({ width: 1280, height: 900 });
    await library.goto(`chrome-extension://${extId}/library.html`);
    await library.getByLabel('Restore backup file').setInputFiles({ name: 'seed.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(seed([saved(1, 'Pricing survey'), saved(2, 'Pricing survey'), saved(3, '日本語の調査: plans?')]))) });
    await expect(library.locator('.notice')).toContainText('Restored 3 articles and 1 collection, 1 context package');

    // Empty state, then a pasted response with hostile markup and citations.
    await library.getByRole('button', { name: /AI responses/ }).click();
    await expect(library.getByRole('heading', { name: 'No AI responses yet' })).toBeVisible();
    await library.screenshot({ path: join(shots, 'responses-empty.png') });
    await library.getByRole('button', { name: 'Add response' }).click();
    await library.getByLabel('Response', { exact: true }).fill('Prices differ [S1]. The second survey agrees [S2]. Unknown [S9].\n<img src=x onerror="document.title=\'pwned\'"><script>document.title="pwned"</script>');
    await library.getByLabel('Title (optional)').fill('Pricing answer');
    await library.getByLabel('Assistant (optional)').fill('Claude');
    await library.getByLabel('Collection (optional)').selectOption({ label: 'Market Research' });
    await library.getByLabel('Context package it answers (optional)').selectOption({ label: 'Pricing package' });
    await library.getByRole('button', { name: 'Save response' }).click();
    await expect(library.locator('.notice')).toContainText('Saved “Pricing answer”');
    // A Markdown file with front matter and a recorded source list, as the Ollama companion writes.
    await library.getByLabel('Choose response files').setInputFiles({ name: 'ollama-answer.md', mimeType: 'text/markdown',
      buffer: Buffer.from('---\ntitle: "Local model answer"\nassistant: "Ollama (llama3.2)"\ndate: 2026-12-04T10:00:00Z\nS1: "Field notes | https://example.com/field"\n---\n\nFrom my notes [S1].\n') });
    await expect(library.locator('.notice')).toContainText('Imported 1 AI response');
    await library.getByLabel('Search responses').fill('local model');
    await expect(library.getByRole('list', { name: 'AI responses' }).getByRole('listitem')).toHaveCount(1);
    await library.getByLabel('Search responses').fill('');
    await library.screenshot({ path: join(shots, 'responses-library.png') });

    await library.getByRole('button', { name: 'Pricing answer' }).click();
    const detail = library.getByRole('article');
    await expect(detail.locator('.response-text')).toContainText('<script>document.title="pwned"</script>');
    await expect(detail.locator('img')).toHaveCount(0);
    expect(await library.title()).not.toBe('pwned');
    const cited = detail.locator('.cited li');
    await expect(cited.nth(0)).toContainText('S1Pricing survey');
    await expect(cited.nth(1)).toContainText('S2Pricing survey');
    await expect(cited.nth(2)).toContainText('S9Not in the recorded sources');
    await library.screenshot({ path: join(shots, 'response-detail.png') });

    // Persists after a real browser restart.
    ({ context: ctx, id: extId } = await restart());
    library = await ctx.newPage();
    await library.setViewportSize({ width: 1280, height: 900 });
    await library.goto(`chrome-extension://${extId}/library.html?responses=`);
    await expect(library.getByRole('list', { name: 'AI responses' }).getByRole('listitem')).toHaveCount(2);

    // Deleting the package keeps the recorded citations.
    await library.getByRole('button', { name: /Market Research/ }).first().click();
    await expect(library.getByRole('list', { name: 'AI responses in this collection' })).toContainText('Pricing answer');
    library.once('dialog', d => void d.accept());
    await library.getByRole('button', { name: 'Delete package Pricing package' }).click();
    await expect(library.locator('.notice')).toContainText('Package deleted');
    await library.getByRole('button', { name: 'Pricing answer' }).click();
    await expect(library.getByRole('article')).toContainText('The linked context package was deleted');
    await expect(library.locator('.cited li').nth(0)).toContainText('S1Pricing survey');
    // Editing and deleting.
    await library.getByRole('button', { name: 'Edit' }).click();
    await library.getByLabel('Title (optional)').fill('Pricing answer (edited)');
    await library.getByRole('button', { name: 'Save response' }).click();
    await expect(library.getByRole('heading', { name: 'Pricing answer (edited)' })).toBeVisible();

    // Obsidian: one article, then the collection as a ZIP that extracts with the system tool.
    await library.getByRole('button', { name: 'Market Research' }).first().click();
    const [zipDownload] = await Promise.all([library.waitForEvent('download'), library.getByRole('button', { name: 'Export for Obsidian' }).click()]);
    expect(zipDownload.suggestedFilename()).toBe('Market Research.zip');
    await expect(library.locator('.notice')).toContainText('Obsidian export started: 3 notes');
    await library.screenshot({ path: join(shots, 'obsidian-export.png') });
    const dir = await mkdtemp(join(tmpdir(), 'lr-obsidian-'));
    try {
      await writeFile(join(dir, 'vault.zip'), await readFile((await zipDownload.path())!));
      if (process.platform === 'win32') execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath vault.zip -DestinationPath .'], { cwd: dir });
      else execFileSync('unzip', ['-q', 'vault.zip'], { cwd: dir });
      const files = (await readdir(join(dir, 'Market Research'))).sort();
      expect(files).toEqual(['Market Research.md', 'Pricing survey (2).md', 'Pricing survey.md', '日本語の調査 plans.md']);
      const index = await readFile(join(dir, 'Market Research', 'Market Research.md'), 'utf8');
      expect(index).toContain('- [[Pricing survey]]\n- [[Pricing survey (2)]]\n- [[日本語の調査 plans]]');
      const note = await readFile(join(dir, 'Market Research', 'Pricing survey.md'), 'utf8');
      expect(note).toMatch(/^---\ntitle: "Pricing survey"\nsource: "https:\/\/example.com\/saved\/1"\nauthor: "Dana"\npublished: 2025-06-01\nsaved: \d{4}-\d{2}-\d{2}\ntags:\n {2}- "market-research"\ncollections:\n {2}- "Market Research"\n---\n/);
      expect(note).toContain('> [!quote]\n> Pricing survey body\n\nKey');
      expect(note).toContain('```\nrun --fast\n```');
    } finally { await rm(dir, { recursive: true, force: true }); }
    await library.getByRole('button', { name: 'Pricing survey', exact: true }).first().click();
    const [md] = await Promise.all([library.waitForEvent('download'), library.getByRole('button', { name: 'Export for Obsidian' }).click()]);
    expect(md.suggestedFilename()).toBe('Pricing survey.md');
    // The whole library view as well.
    await library.getByRole('button', { name: /All articles/ }).click();
    const [all] = await Promise.all([library.waitForEvent('download'), library.getByRole('button', { name: 'Export current view for Obsidian' }).click()]);
    expect(all.suggestedFilename()).toBe('Local Reader.zip');

    // Backup with responses, restored into a fresh profile.
    const [backupDownload] = await Promise.all([library.waitForEvent('download'), library.getByRole('button', { name: 'Export backup', exact: true }).click()]);
    const backup = JSON.parse(await readFile((await backupDownload.path())!, 'utf8'));
    expect(backup.aiResponses.map((r: { title: string }) => r.title).sort()).toEqual(['Local model answer', 'Pricing answer (edited)']);
    expect(backup.aiResponses.find((r: { title: string }) => r.title === 'Local model answer').sources).toEqual([{ id: 'S1', title: 'Field notes', url: 'https://example.com/field' }]);
    const fresh = await launchResearch(testInfo);
    try {
      const other = await fresh.context.newPage();
      await other.goto(`chrome-extension://${fresh.id}/library.html`);
      await other.getByLabel('Restore backup file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
      await expect(other.locator('.notice')).toContainText('Restored 3 articles and 1 collection, 2 AI responses');
      // A damaged response list is rejected and nothing is added.
      await other.getByLabel('Restore backup file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ ...backup, articles: [{ ...backup.articles[0], url: 'https://example.com/new' }], aiResponses: [{ id: 'x' }] })) });
      await expect(other.locator('.notice')).toContainText('invalid AI response');
      await expect(other.locator('.notice')).toContainText('Nothing was changed');
      await expect(other.getByText('3 saved', { exact: true })).toBeVisible();
      await other.getByRole('button', { name: /AI responses/ }).click();
      await expect(other.getByRole('list', { name: 'AI responses' }).getByRole('listitem')).toHaveCount(2);
      await other.emulateMedia({ colorScheme: 'dark' });
      await other.screenshot({ path: join(shots, 'responses-dark.png') });
    } finally { await fresh.close(); }
  } finally { await close(); }
});

test('upgrades a Phase 3 database to version 4 and keeps the library working', async ({}, testInfo) => {
  const { context, id, close } = await launch(testInfo);
  try {
    const page = await context.newPage();
    await page.setViewportSize({ width: 1280, height: 900 });
    // An extension page that does not open the database, used to create the old version first.
    await page.goto(`chrome-extension://${id}/privacy.html`);
    await page.evaluate(([article]) => new Promise<void>((done, fail) => {
      const open = indexedDB.open('local-reader', 3);
      open.onupgradeneeded = () => {
        const db = open.result;
        db.createObjectStore('articles', { keyPath: 'url' }).add(article);
        db.createObjectStore('prompts', { keyPath: 'id' }).add({ id: 'p1', name: 'Phase 3 prompt', body: 'Body', createdAt: 1, updatedAt: 1 });
        db.createObjectStore('settings', { keyPath: 'key' }).add({ key: 'ai', value: { preferredPlatform: 'claude' } });
        db.createObjectStore('drafts', { keyPath: 'id' });
        db.createObjectStore('collections', { keyPath: 'id' }).add({ id: 'c1', name: 'Old collection', description: '', articleUrls: [article.url], createdAt: 1, updatedAt: 1, archived: false });
        db.createObjectStore('packages', { keyPath: 'id' });
      };
      open.onsuccess = () => { open.result.close(); done(); };
      open.onerror = () => fail(open.error);
    }), [{ ...saved(9, 'Phase 3 article'), state: 'unread', favorite: false, source: 'saved', deleted: false }]);
    await page.goto(`chrome-extension://${id}/library.html`);
    await page.getByLabel('Reader mode').selectOption('research');
    await expect(page.getByText('1 saved', { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /AI responses/ })).toContainText('0');
    await page.getByRole('navigation', { name: 'Library' }).getByRole('button', { name: /Old collection/ }).click();
    await page.getByRole('button', { name: 'Phase 3 article', exact: true }).click();
    await expect(page.locator('.reader-content')).toContainText('Phase 3 article body text.');
    await expect(page.locator('mark, .highlight').first()).toBeVisible();
    const version = await page.evaluate(() => new Promise<number>(done => { const r = indexedDB.open('local-reader'); r.onsuccess = () => { done(r.result.version); r.result.close(); }; }));
    expect(version).toBe(4);
    await page.goto(`chrome-extension://${id}/context.html#prompts`);
    await expect(page.getByRole('heading', { name: 'Phase 3 prompt' })).toBeVisible();
  } finally { await close(); }
});
