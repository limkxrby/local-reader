import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { join } from 'node:path';
import { readFile } from 'node:fs/promises';
import { extensionRequests, launchResearch, openPopup, paragraph, shots } from './helpers';

// Research Workspaces (Phase 3): collections, context packages and full backups.

const doc = (title: string, word: string) => `<html><head><title>${title}</title></head><body><article><h1>${title}</h1>
${`<p>${word} ${paragraph}</p>`.repeat(4)}<h2>Findings</h2><p>The ${word} findings matter. ${paragraph}</p></article></body></html>`;
const pages = { '/pricing': doc('Pricing survey', 'quokka'), '/agents': doc('Agent tooling', 'heron'), '/sizing': doc('Market sizing', 'lynx') };
const titles = ['Pricing survey', 'Agent tooling', 'Market sizing'];

async function saveAll(context: BrowserContext, id: string) {
  for (const path of Object.keys(pages)) {
    const page = await context.newPage();
    await page.goto(`https://example.com${path}`);
    const popup = await openPopup(context, id, page);
    await expect(popup.locator('#status')).toContainText('tokens');
    await popup.getByRole('button', { name: 'Save article' }).click();
    await expect(popup.locator('#status')).toHaveText('Saved for offline reading.');
    await popup.close();
    await page.close();
  }
}

async function openLibrary(context: BrowserContext, id: string) {
  const library = await context.newPage();
  await library.setViewportSize({ width: 1280, height: 860 });
  await library.goto(`chrome-extension://${id}/library.html`);
  await expect(library.getByText('3 saved', { exact: true })).toBeVisible();
  return library;
}

const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Library' });
const sources = (page: Page) => page.getByRole('list', { name: 'Collection sources' }).getByRole('listitem');
const notice = (page: Page) => page.locator('.notice > span');

async function createCollection(library: Page, name: string, description = '') {
  await sidebar(library).getByRole('button', { name: 'New collection' }).click();
  await library.getByLabel('Name', { exact: true }).fill(name);
  if (description) await library.getByLabel('Description (optional)').fill(description);
  await library.getByRole('button', { name: 'Create collection' }).click();
  await expect(library.getByRole('heading', { level: 1, name })).toBeVisible();
}

test('organises saved articles into collections and builds AI context from them', async ({}, testInfo) => {
  const { context, id, close } = await launchResearch(testInfo, { pages });
  try {
    await saveAll(context, id);
    const library = await openLibrary(context, id);
    const remote = extensionRequests(library);
    await expect(sidebar(library)).toContainText('Group articles by project.');

    // A suggested name fills the form; the empty collection explains what to do next.
    await sidebar(library).getByRole('button', { name: 'New collection' }).click();
    await library.getByRole('button', { name: 'Market Research', exact: true }).click();
    await expect(library.getByLabel('Name', { exact: true })).toHaveValue('Market Research');
    await library.getByLabel('Description (optional)').fill('Pricing and demand for the launchResearch.');
    await library.screenshot({ path: join(shots, 'collection-new.png') });
    await library.getByRole('button', { name: 'Create collection' }).click();
    await expect(library.getByRole('heading', { level: 1, name: 'Market Research' })).toBeVisible();
    await expect(library.getByRole('heading', { name: 'No articles yet' })).toBeVisible();
    await expect(library.locator('.collection-head .stats')).toContainText('0 sources');
    await library.screenshot({ path: join(shots, 'collection-empty.png') });

    // Add two existing articles from the picker.
    await library.getByRole('button', { name: 'Add articles' }).click();
    const picker = library.getByRole('dialog', { name: 'Add articles to “Market Research”' });
    await picker.getByLabel(/Pricing survey/).check();
    await picker.getByLabel(/Market sizing/).check();
    await picker.getByRole('button', { name: 'Add 2 to collection' }).click();
    await expect(sources(library)).toHaveCount(2);
    await expect(library.locator('.collection-head .stats')).toContainText(/2 sources · ≈[\d,]+ tokens \(estimate\) · updated .+ · 0 saved packages/);
    await expect(sidebar(library).getByRole('button', { name: /^Market Research/ })).toContainText('2');

    // A second collection; the third article is added to both from the reader.
    await createCollection(library, 'AI and Automation');
    await sidebar(library).getByRole('button', { name: /^All articles/ }).click();
    await library.getByRole('heading', { name: 'Agent tooling' }).click();
    await library.getByLabel('Add to collection').selectOption({ label: 'AI and Automation' });
    await expect(library.getByRole('button', { name: 'Remove from AI and Automation' })).toBeVisible();
    await library.getByLabel('Add to collection').selectOption({ label: 'Market Research' });
    await expect(library.getByRole('button', { name: 'Remove from Market Research' })).toBeVisible();
    await library.screenshot({ path: join(shots, 'reader-collections.png') });

    // Order, search, filter and sort inside a collection.
    await sidebar(library).getByRole('button', { name: /^Market Research/ }).click();
    await expect(sources(library)).toHaveCount(3);
    await expect(sources(library).locator('.item-title')).toHaveText(['Pricing survey', 'Market sizing', 'Agent tooling']);
    await library.getByRole('button', { name: 'Move Agent tooling up' }).click();
    await expect(sources(library).locator('.item-title')).toHaveText(['Pricing survey', 'Agent tooling', 'Market sizing']);
    await library.getByLabel('Search this collection').fill('lynx');
    await expect(sources(library).locator('.item-title')).toHaveText(['Market sizing']);
    await expect(library.getByRole('button', { name: 'Move Market sizing up' })).toHaveCount(0);
    await library.getByLabel('Search this collection').fill('');
    await library.getByLabel('Filter collection').selectOption('annotated');
    await expect(library.getByText('No sources match.')).toBeVisible();
    await library.getByLabel('Filter collection').selectOption('all');
    await library.getByLabel('Sort collection').selectOption('title');
    await expect(sources(library).locator('.item-title')).toHaveText(['Agent tooling', 'Market sizing', 'Pricing survey']);
    await library.getByLabel('Sort collection').selectOption('order');
    await library.screenshot({ path: join(shots, 'collection.png') });

    // Move one article to the other collection, remove another; neither is deleted.
    await library.getByLabel('Move Pricing survey to another collection').selectOption({ label: 'AI and Automation' });
    await expect(notice(library)).toContainText('Moved to “AI and Automation”.');
    await library.getByRole('button', { name: 'Remove Market sizing from collection' }).click();
    await expect(notice(library)).toContainText('The article is still in your library.');
    await expect(sources(library).locator('.item-title')).toHaveText(['Agent tooling']);
    await sidebar(library).getByRole('button', { name: /^AI and Automation/ }).click();
    await expect(sources(library).locator('.item-title')).toHaveText(['Agent tooling', 'Pricing survey']);
    await sidebar(library).getByRole('button', { name: /^All articles/ }).click();
    await expect(library.getByText('3 saved', { exact: true })).toBeVisible();
    await expect(library.locator('.article-card')).toHaveCount(3);

    // Export the collection as Markdown.
    await sidebar(library).getByRole('button', { name: /^AI and Automation/ }).click();
    const [download] = await Promise.all([library.waitForEvent('download'), library.getByRole('button', { name: 'Export Markdown' }).click()]);
    expect(download.suggestedFilename()).toMatch(/^ai-and-automation-\d{4}-\d{2}-\d{2}\.md$/);
    const markdown = await readFile((await download.path())!, 'utf8');
    expect(markdown).toMatch(/^# AI and Automation\n/);
    expect(markdown).toContain('2 articles.');
    expect(markdown.indexOf('Agent tooling')).toBeLessThan(markdown.indexOf('Pricing survey'));

    // Build AI context from the selected sources, in collection order.
    await library.getByLabel('Select all shown').check();
    await expect(library.locator('.build-bar')).toContainText(/2 selected · ≈[\d,]+ tokens/);
    await library.getByRole('button', { name: 'Build AI context (2)' }).click();
    await library.waitForURL(/context\.html/);
    await expect(library.locator('.source-list > li')).toHaveCount(2);
    await expect(library.locator('.source-list .source-title')).toHaveText(['S1Agent tooling', 'S2Pricing survey']);
    await expect(library.locator('.preview pre')).toContainText('heron');
    expect(remote).toEqual([]);
  } finally { await close(); }
});

test('saves context packages as live references or snapshots and reports changed and missing sources', async ({}, testInfo) => {
  const { context, id, close } = await launchResearch(testInfo, { pages });
  try {
    await saveAll(context, id);
    const library = await openLibrary(context, id);
    await createCollection(library, 'Market Research');
    await library.getByRole('button', { name: 'Add articles' }).click();
    const picker = library.getByRole('dialog', { name: /Add articles to/ });
    for (const title of ['Pricing survey', 'Market sizing']) await picker.getByLabel(new RegExp(title)).check();
    await picker.getByRole('button', { name: 'Add 2 to collection' }).click();
    await library.getByLabel('Select all shown').check();
    await library.getByRole('button', { name: 'Build AI context (2)' }).click();
    const builder = library;
    await builder.waitForURL(/context\.html/);
    await expect(builder.locator('.source-list > li')).toHaveCount(2);

    // Choose excerpts for one source and set an objective, then save as live references.
    await builder.getByLabel('Research objective (optional)').fill('Size the market');
    await builder.locator('.source-list .source-pick').filter({ hasText: 'Market sizing' }).click();
    await builder.getByLabel('Selected excerpts', { exact: true }).check();
    await builder.locator('.picker label').filter({ hasText: 'The lynx findings matter.' }).getByRole('checkbox').check();
    await builder.getByRole('button', { name: 'Save package' }).click();
    const save = builder.getByRole('dialog', { name: 'Save context package' });
    await expect(save.getByLabel('Package name')).toHaveValue('Size the market');
    await save.getByLabel('Package name').fill('Launch pricing');
    await save.getByLabel('Collection (optional)').selectOption({ label: 'Market Research' });
    await expect(save.getByLabel('Live references')).toBeChecked();
    await expect(save.locator('.plan')).toContainText('2 sources: 2 live references, 0 snapshots.');
    await save.screenshot({ path: join(shots, 'package-save.png') });
    await save.getByRole('button', { name: 'Save package' }).click();
    await expect(builder.getByRole('status').filter({ hasText: 'Saved the package “Launch pricing”' })).toBeVisible();
    await expect(builder.getByText('Opened from the package “Launch pricing”.')).toBeVisible();

    // A second, separate package stores exact snapshots.
    await builder.getByRole('button', { name: 'Save package' }).click();
    await save.getByLabel('Replace the saved package “Launch pricing”').uncheck();
    await save.getByLabel('Package name').fill('Frozen evidence');
    await save.getByLabel('Snapshot').check();
    await expect(save.locator('.plan')).toContainText('0 live references, 2 snapshots.');
    await save.getByRole('button', { name: 'Save package' }).click();
    await expect(builder.getByRole('status').filter({ hasText: 'Saved the package “Frozen evidence”' })).toBeVisible();

    // Change one saved article in the library: the collection flags the live package.
    await builder.goto(`chrome-extension://${id}/library.html`);
    await sidebar(builder).getByRole('button', { name: /^All articles/ }).click();
    await builder.getByRole('heading', { name: 'Market sizing' }).click();
    await builder.getByLabel('Article notes').fill('New evidence from the March call.');
    await builder.getByRole('button', { name: 'Save article notes' }).click();
    await expect(notice(builder)).toContainText('Changes saved on this device.');
    await sidebar(builder).getByRole('button', { name: /^Market Research/ }).click();
    const packageList = builder.getByRole('list', { name: 'Packages in this collection' });
    // The snapshot package kept the collection chosen for the first one.
    await expect(packageList.getByRole('listitem')).toHaveCount(2);
    const livePackage = packageList.getByRole('listitem').filter({ hasText: 'Launch pricing' });
    await expect(livePackage).toContainText('Live references · 2 sources');
    await expect(livePackage).toContainText('1 changed since saved');
    await expect(packageList.getByRole('listitem').filter({ hasText: 'Frozen evidence' })).not.toContainText('changed');
    await expect(builder.locator('.collection-head .stats')).toContainText('2 saved packages');
    await builder.screenshot({ path: join(shots, 'collection-packages.png') });

    // Opening it explains the change before anything loads; the excerpt choice is kept.
    await livePackage.getByRole('link', { name: 'Open in Context Builder' }).click();
    const review = builder.getByRole('dialog', { name: 'Open “Launch pricing”' });
    await expect(review.getByRole('alert')).toHaveText(/1 source has changed in your library since this package was saved/);
    await expect(review.getByRole('listitem').filter({ hasText: 'Market sizing' })).toContainText('Live: changed since saved; the latest version will be used');
    await expect(review.getByRole('listitem').filter({ hasText: 'Pricing survey' })).toContainText('Live: unchanged since saved');
    await review.screenshot({ path: join(shots, 'package-review-changed.png') });
    await review.getByRole('button', { name: /^(Replace current sources|Open package)$/ }).click();
    await expect(builder.getByRole('status').filter({ hasText: 'Opened “Launch pricing”.' })).toBeVisible();
    await expect(builder.getByLabel('Research objective (optional)')).toHaveValue('Size the market');
    await expect(builder.locator('.preview pre')).toContainText('New evidence from the March call.');
    await expect(builder.locator('.preview pre')).toContainText('#### Selected excerpts');
    await expect(builder.locator('.preview pre')).toContainText('The lynx findings matter.');

    // A source moved to trash is reported as unavailable and left out.
    await builder.goto(`chrome-extension://${id}/library.html`);
    await sidebar(builder).getByRole('button', { name: /^All articles/ }).click();
    await builder.getByRole('heading', { name: 'Pricing survey' }).click();
    await builder.getByRole('button', { name: 'Move to trash' }).click();
    await expect(builder.getByRole('button', { name: 'Restore from trash' })).toBeVisible();
    await builder.goto(`chrome-extension://${id}/context.html`);
    await builder.getByRole('button', { name: 'Packages' }).click();
    const list = builder.getByRole('dialog', { name: 'Saved context packages' });
    await expect(list.getByRole('listitem')).toHaveCount(2);
    await list.getByRole('button', { name: 'Open Launch pricing' }).click();
    await expect(review.getByRole('alert')).toContainText('1 source is no longer available and will be left out.');
    await expect(review.getByRole('listitem').filter({ hasText: 'Pricing survey' })).toContainText('No longer in your library');
    await review.screenshot({ path: join(shots, 'package-review-missing.png') });
    await review.getByRole('button', { name: 'Cancel' }).click();

    // The snapshot package still has the exact text it was saved with.
    await builder.getByRole('button', { name: 'Packages' }).click();
    await list.getByRole('button', { name: 'Open Frozen evidence' }).click();
    const frozen = builder.getByRole('dialog', { name: 'Open “Frozen evidence”' });
    await expect(frozen.getByRole('alert')).toHaveCount(0);
    await expect(frozen.getByRole('listitem').filter({ hasText: 'Snapshot: exact saved text' })).toHaveCount(2);
    await frozen.getByRole('button', { name: 'Replace current sources' }).click();
    await expect(builder.locator('.source-list > li')).toHaveCount(2);
    await expect(builder.locator('.preview pre')).not.toContainText('New evidence from the March call.');
    await expect(builder.locator('.preview pre')).toContainText('quokka');
  } finally { await close(); }
});

test('backs up and restores collections and packages, rejects damaged backups, and archives collections', async ({}, testInfo) => {
  const { context, id, close } = await launchResearch(testInfo, { pages });
  try {
    await saveAll(context, id);
    const library = await openLibrary(context, id);
    await createCollection(library, 'Academic Research', 'Papers for the literature review.');
    await library.getByRole('button', { name: 'Add articles' }).click();
    const picker = library.getByRole('dialog', { name: /Add articles to/ });
    await picker.getByLabel(/Agent tooling/).check();
    await picker.getByRole('button', { name: 'Add 1 to collection' }).click();
    await expect(sources(library)).toHaveCount(1);
    await library.getByLabel('Select all shown').check();
    await library.getByRole('button', { name: 'Build AI context (1)' }).click();
    await library.waitForURL(/context\.html/);
    await library.getByRole('button', { name: 'Save package' }).click();
    const save = library.getByRole('dialog', { name: 'Save context package' });
    await save.getByLabel('Package name').fill('Review sources');
    await save.getByLabel('Collection (optional)').selectOption({ label: 'Academic Research' });
    await save.getByRole('button', { name: 'Save package' }).click();
    await expect(library.getByRole('status').filter({ hasText: 'Saved the package' })).toBeVisible();

    // The backup carries collections and packages next to articles, prompts and settings.
    await library.goto(`chrome-extension://${id}/library.html`);
    const [download] = await Promise.all([library.waitForEvent('download'), library.getByRole('button', { name: 'Export backup', exact: true }).click()]);
    const backup = JSON.parse(await readFile((await download.path())!, 'utf8'));
    expect(backup).toMatchObject({ format: 'local-reader', version: 3 });
    expect(backup.articles).toHaveLength(3);
    expect(backup.collections).toHaveLength(1);
    expect(backup.collections[0]).toMatchObject({ name: 'Academic Research', description: 'Papers for the literature review.' });
    expect(backup.contextPackages).toHaveLength(1);
    expect(backup.contextPackages[0]).toMatchObject({ name: 'Review sources', storage: 'live' });
    expect(backup.contextPackages[0].sources[0]).toMatchObject({ kind: 'reference', url: 'https://example.com/agents' });
    expect(backup.contextPackages[0].sources[0].source).toBeUndefined();
    const text = JSON.stringify(backup);
    for (const leaked of ['cookie', 'password', 'token"']) expect(text.toLowerCase()).not.toContain(leaked);

    // A damaged backup is rejected with a clear message and changes nothing.
    const damaged = { ...backup, collections: [backup.collections[0], backup.collections[0]] };
    await library.getByLabel('Restore backup file').setInputFiles({ name: 'damaged.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(damaged)) });
    await expect(notice(library)).toHaveText('This backup repeats a collection id. Nothing was changed.');
    await library.screenshot({ path: join(shots, 'restore-error.png') });
    await library.getByLabel('Restore backup file').setInputFiles({ name: 'broken.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"local-reader",') });
    await expect(notice(library)).toHaveText('This file is not valid JSON. Choose a Local Reader backup. Nothing was changed.');
    await expect(sidebar(library).getByRole('button', { name: /^Academic Research/ })).toHaveCount(1);

    // Delete the collection (its articles and package stay), then restore it from the backup.
    await sidebar(library).getByRole('button', { name: /^Academic Research/ }).click();
    library.once('dialog', dialog => void dialog.accept());
    await library.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(notice(library)).toContainText('Collection deleted. Its articles are still in your library.');
    await expect(library.getByText('3 saved', { exact: true })).toBeVisible();
    await library.getByLabel('Restore backup file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) });
    await expect(notice(library)).toHaveText('Restored 0 articles and 1 collection. Existing items were kept.');
    await sidebar(library).getByRole('button', { name: /^Academic Research/ }).click();
    await expect(sources(library).locator('.item-title')).toHaveText(['Agent tooling']);
    // The package was kept when the collection was deleted, so the backup's copy was not added twice.
    await expect(library.getByRole('list', { name: 'Packages in this collection' })).toHaveCount(0);

    // Archive: the collection leaves the main list but keeps its articles.
    await library.getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(notice(library)).toContainText('Collection archived. Its articles are unchanged.');
    await expect(library.locator('.collection-head .eyebrow')).toHaveText('Collection · Archived');
    const archived = sidebar(library).locator('details.archived');
    await expect(archived.locator('summary')).toHaveText('Archived (1)');
    await expect(sidebar(library).locator('.nav-empty')).toBeVisible();
    await library.screenshot({ path: join(shots, 'collection-archived.png') });
    await library.getByRole('button', { name: 'Unarchive' }).click();
    await expect(archived).toHaveCount(0);

    // Rename.
    await library.getByRole('button', { name: 'Rename' }).click();
    await library.getByLabel('Collection name').fill('Literature review');
    await library.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(library.getByRole('heading', { level: 1, name: 'Literature review' })).toBeVisible();

    // Dark mode and a narrow window.
    await library.emulateMedia({ colorScheme: 'dark' });
    await library.screenshot({ path: join(shots, 'collection-dark.png') });
    await sidebar(library).getByRole('button', { name: /^All articles/ }).click();
    await library.screenshot({ path: join(shots, 'library-dark.png') });
    await library.emulateMedia({ colorScheme: 'light' });
    await library.setViewportSize({ width: 420, height: 860 });
    await expect(library.getByRole('heading', { name: 'Library', exact: true })).toBeVisible();
    await library.screenshot({ path: join(shots, 'library-narrow.png'), fullPage: true });

    // The privacy page shares the library stylesheet and mentions collections and packages.
    await library.setViewportSize({ width: 1280, height: 860 });
    await library.goto(`chrome-extension://${id}/privacy.html`);
    await expect(library.getByText(/research collections, saved context packages/)).toBeVisible();
    await library.screenshot({ path: join(shots, 'privacy.png') });
  } finally { await close(); }
});
