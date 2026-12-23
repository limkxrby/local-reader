import { test, expect, type Page } from '@playwright/test';
import { join } from 'node:path';
import { clipboard, extensionRequests, launchResearch, openPopup, shots, storedDraft } from './helpers';

// AI Context Builder (Phase 2) checks against the built extension in Chromium.

const line = (topic: string, i: number) => `${topic} observation ${i}: participants who kept local copies of articles returned to them while writing, and linked each claim to a specific saved passage.`;
const section = (topic: string, extra = '') => `<h2>${topic}</h2>${Array.from({ length: 15 }, (_, i) => `<p>${line(topic, i + 1)}</p>`).join('')}${extra}`;
const second = `<html><head><title>Second study | Example News</title></head><body><article><h1>Second study on offline reading</h1>
<p>This second study examines how researchers reuse saved articles over several months.</p>
${section('Background')}${section('Survey')}
${section('Findings', '<p>Share this article</p><p>The methodology note applies to every finding in this report.</p><p>The methodology note applies to every finding in this report.</p>')}
${section('Limitations')}</article></body></html>`;
const retryBody = `<article><h1>Retry study</h1>${Array.from({ length: 6 }, (_, i) => `<p>Late content paragraph ${i + 1} arrived after the page finished its first render, which is common on script-heavy sites.</p>`).join('')}</article>`;

const preview = (page: Page) => page.getByLabel('Exact text that will be copied');

test('collects selected tabs into a research package with budgets, content modes and optimisation', async ({}, testInfo) => {
  const { context, id, close } = await launchResearch(testInfo, { tabs: true, pages: {
    '/second': second, '/retry': '<html><head><title>Retry study</title></head><body><div id="app"></div></body></html>',
  } });
  try {
    for (const path of ['/article', '/second', '/article#again', '/retry', '/empty']) await (await context.newPage()).goto(`https://example.com${path}`);
    const retryTab = context.pages().find(p => p.url().endsWith('/retry'))!;
    await (await context.newPage()).goto('about:blank');

    const builder = await context.newPage();
    await builder.setViewportSize({ width: 1440, height: 1000 });
    const remote = extensionRequests(builder);
    await builder.goto(`chrome-extension://${id}/context.html?collect=1`);
    const dialog = builder.getByRole('dialog', { name: 'Collect open tabs' });
    await expect(dialog).toBeVisible();
    const rows = dialog.getByRole('list', { name: 'Open tabs' }).getByRole('listitem');
    const row = (text: string, nth = 0) => rows.filter({ hasText: text }).nth(nth);

    // Nothing is selected or read until the user chooses.
    await expect(row('Field guide')).toBeVisible();
    await expect(dialog.getByRole('checkbox', { checked: true })).toHaveCount(0);
    await expect(row('Field guide', 1)).toContainText('Same address as another tab.');
    await expect(row('Field guide', 1).getByRole('checkbox')).toBeDisabled();
    await expect(rows.filter({ hasText: 'Browser and extension pages cannot be read.' }).first()).toBeVisible();
    await dialog.getByLabel(/Select all readable tabs \(4\)/).check();
    await dialog.screenshot({ path: join(shots, 'multi-tab-selection.png') });

    const started = Date.now();
    await dialog.getByRole('button', { name: 'Collect 4 tabs' }).click();
    await expect(row('Field guide')).toContainText(/Added · ≈[\d,]+ tokens/);
    await expect(row('Second study')).toContainText(/Added · ≈[\d,]+ tokens/);
    await expect(row('Retry study')).toContainText(/No readable article/);
    await expect(row('Empty')).toContainText(/No readable article/);
    console.log(`Collected 4 tabs (2 failures) in ${Date.now() - started} ms`);
    await dialog.screenshot({ path: join(shots, 'multi-tab-results.png') });

    // The page finishes loading its content; an individual retry then succeeds.
    await retryTab.evaluate(html => { document.getElementById('app')!.innerHTML = html; }, retryBody);
    await row('Retry study').getByRole('button', { name: 'Retry Retry study' }).click();
    await expect(row('Retry study')).toContainText('Added');
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(dialog).toBeHidden();

    // Sources: three collected, reorderable with the keyboard.
    const items = builder.locator('.source-list > li');
    await expect(items).toHaveCount(3);
    for (let i = 0; i < 3 && !(await items.first().textContent())!.includes('Retry study'); i++) {
      await builder.getByRole('button', { name: 'Move Retry study up' }).focus();
      await builder.keyboard.press('Enter');
    }
    await expect(items.first()).toContainText('Retry study');
    await expect(items.first()).toContainText(/S1/);
    await expect(builder.getByRole('button', { name: 'Move Retry study up' })).toBeDisabled();

    // Exclude a source: it loses its citation number and leaves the export.
    await builder.getByLabel('Include Retry study').uncheck();
    await expect(builder.locator('.reduced')).toContainText('Excluded: Retry study');
    await expect(preview(builder)).not.toContainText('Late content paragraph');
    await expect(preview(builder)).toContainText('### [S1] ');

    // Budget: the overage is reported, the largest sources are named, and nothing is cut.
    await builder.getByLabel('Target token budget').selectOption('custom');
    await builder.getByLabel('Custom budget (tokens)').fill('2000');
    const over = builder.getByRole('alert').filter({ hasText: 'over budget' });
    await expect(over).toBeVisible();
    await expect(over.locator('.largest li').first()).toContainText('Second study on offline reading');
    await expect(preview(builder)).toContainText(line('Limitations', 15));
    await expect(builder.getByRole('meter', { name: 'Token budget used' })).toHaveAttribute('aria-valuenow', '100');
    await builder.locator('.summary-panel').screenshot({ path: join(shots, 'token-budget-over.png') });

    // Custom sections: keep only Findings from the largest source.
    await over.locator('.largest li').first().getByRole('button', { name: 'Choose sections' }).click();
    const sections = builder.getByRole('list', { name: 'Sections to include' });
    for (const name of ['Background', 'Survey', 'Limitations']) await sections.getByLabel(new RegExp(name)).uncheck();
    await expect(over).toBeHidden();
    await expect(builder.locator('.summary')).toContainText('Remaining');
    await expect(preview(builder)).toContainText('#### Selected sections');
    await expect(preview(builder)).toContainText('Selected sections: ');
    await expect(preview(builder)).toContainText('[…]');
    await expect(preview(builder)).not.toContainText(line('Limitations', 15));
    await expect(preview(builder)).toContainText(line('Findings', 15));
    await builder.screenshot({ path: join(shots, 'context-builder-sections.png') });

    // Optimisation is optional and previewed before it changes anything.
    await expect(preview(builder)).toContainText('Share this article');
    await expect(builder.locator('.removed summary')).toHaveText(/Optimisation would remove 2 paragraphs/);
    await builder.getByLabel(/Optimise content/).check();
    await expect(preview(builder)).not.toContainText('Share this article');
    await expect.poll(async () => ((await preview(builder).textContent())!.match(/The methodology note applies/g) ?? []).length).toBe(1);
    await expect(builder.locator('.removed summary')).toHaveText(/Optimisation removed 2 paragraphs/);
    // Two lines in this source, plus the five repeated paragraphs of the field guide.
    await expect(builder.locator('.reduced')).toContainText('Optimisation removed 7 repeated or boilerplate paragraphs.');

    // Selected excerpts from the first article, verbatim.
    await builder.locator('.source-pick', { hasText: 'A field guide to local research' }).click();
    await builder.getByRole('radio', { name: 'Selected excerpts' }).check();
    const passages = builder.getByRole('list', { name: 'Passages to include' });
    await passages.getByLabel(/Save sources/).check();
    await passages.getByLabel(/npm run build/).check();
    await expect(builder.locator('.picker-head')).toContainText(/^2 of \d+ passages selected/);
    await expect(preview(builder)).toContainText('#### Selected excerpts');
    await expect(preview(builder)).toContainText('quoted word for word and chosen by the user');
    await expect(preview(builder)).toContainText('- Save sources\n- Cite them with [identifiers](https://example.com/cite)');
    await expect(preview(builder)).not.toContainText('Local research works best');
    await builder.screenshot({ path: join(shots, 'context-builder.png') });
    await builder.locator('.preview').screenshot({ path: join(shots, 'export-preview.png') });

    // The copied text is exactly the preview: citations, boundaries and source index intact.
    await builder.getByRole('button', { name: 'Copy context' }).click();
    await expect(builder.getByRole('status').filter({ hasText: 'Copied' })).toBeVisible();
    const copied = await clipboard(context);
    expect(copied).toBe(await preview(builder).textContent());
    expect(copied).toContain('Prepared locally with Local Reader. 2 sources.');
    expect(copied).toMatch(/## Source index\n\n- \[S1\] .+\n- \[S2\] .+/);
    expect(copied.match(/^<source id="S\d">$/gm)).toHaveLength(2);
    for (const leaked of ['SECRET-TOKEN-123', 'me@private.test', 'Accept all cookies']) expect(copied).not.toContain(leaked);

    // The workspace survives a reload; removal can be undone.
    // Edits are saved shortly after they happen; wait for that save, then reload.
    await expect.poll(async () => {
      const saved = (await storedDraft(builder, 'workspace')) as { value?: { budget: number; sources: { selected: number[] }[] } } | undefined;
      return saved?.value && [saved.value.sources.length, saved.value.budget, saved.value.sources.some(s => s.selected.length === 2)];
    }).toEqual([3, 2000, true]);
    await builder.reload();
    await expect(items).toHaveCount(3);
    await expect(builder.getByLabel('Target token budget')).toHaveValue('custom');
    await expect(builder.getByLabel('Custom budget (tokens)')).toHaveValue('2000');
    await expect(builder.getByLabel(/Optimise content/)).toBeChecked();
    await expect(items.filter({ hasText: 'Second study' })).toContainText('Custom sections');
    await builder.getByRole('button', { name: 'Remove Retry study' }).click();
    await expect(items).toHaveCount(2);
    await builder.getByRole('button', { name: 'Undo' }).click();
    await expect(items).toHaveCount(3);
    await expect(items.first()).toContainText('Retry study');
    expect(remote).toEqual([]);

    await builder.emulateMedia({ colorScheme: 'dark' });
    await builder.screenshot({ path: join(shots, 'context-builder-dark.png') });
    await builder.emulateMedia({ colorScheme: 'light' });
    await builder.setViewportSize({ width: 820, height: 1000 });
    await builder.screenshot({ path: join(shots, 'context-builder-narrow.png') });
  } finally { await close(); }
});

test('asks before listing tabs and explains the access it needs', async ({}, testInfo) => {
  const { context, id, close } = await launchResearch(testInfo);
  try {
    const page = await context.newPage();
    await page.goto('https://example.com/article');
    const popup = await openPopup(context, id, page);
    await expect(popup.locator('#status')).toContainText('tokens');
    await popup.bringToFront();
    const opened = context.waitForEvent('page');
    await popup.getByRole('button', { name: 'Collect tabs…' }).click();
    const builder = await opened;
    await builder.setViewportSize({ width: 1280, height: 800 });
    await builder.bringToFront();
    const dialog = builder.getByRole('dialog', { name: 'Collect open tabs' });
    await expect(dialog).toContainText('read your browsing history');
    await expect(dialog.getByRole('button', { name: 'Allow tab access' })).toBeVisible();
    await expect(dialog.getByRole('list', { name: 'Open tabs' })).toHaveCount(0);
    await builder.screenshot({ path: join(shots, 'collect-tabs-permission.png') });
    await builder.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(builder.getByRole('heading', { name: 'Build AI-ready context' })).toBeVisible();

    await builder.getByRole('button', { name: 'Add saved articles' }).click();
    await expect(builder.getByRole('dialog', { name: 'Add saved articles' })).toContainText('no saved articles');
    await builder.getByRole('button', { name: 'Cancel' }).click();

    await builder.getByRole('button', { name: 'Settings' }).click();
    await expect(builder.getByText('Tab access is off.')).toBeVisible();
    await expect(builder.getByRole('button', { name: 'Remove tab access' })).toHaveCount(0);
  } finally { await close(); }
});

test('adds saved articles and keeps a large collected page responsive', async ({}, testInfo) => {
  const { context, id, close } = await launchResearch(testInfo, { tabs: true });
  try {
    // A saved article with a note, added from the library picker.
    const page = await context.newPage();
    await page.goto('https://example.com/article');
    const popup = await openPopup(context, id, page);
    await expect(popup.locator('#status')).toContainText('tokens');
    await popup.getByRole('button', { name: 'Save article' }).click();
    await expect(popup.locator('#status')).toHaveText('Saved for offline reading.');
    await popup.close();

    const large = await context.newPage();
    await large.goto('https://example.com/large');
    const builder = await context.newPage();
    await builder.setViewportSize({ width: 1440, height: 1000 });
    await builder.goto(`chrome-extension://${id}/context.html`);
    await builder.getByRole('button', { name: 'Add saved articles' }).click();
    const saved = builder.getByRole('dialog', { name: 'Add saved articles' });
    await saved.getByLabel(/A field guide to local research/).check();
    await saved.getByRole('button', { name: 'Add 1 article' }).click();
    await expect(builder.locator('.source-list > li')).toHaveCount(1);

    // The same address in an open tab is recognised as already added.
    await builder.getByRole('button', { name: 'Collect tabs' }).click();
    const dialog = builder.getByRole('dialog', { name: 'Collect open tabs' });
    await expect(dialog.getByRole('listitem').filter({ hasText: 'Field guide' }).filter({ hasText: 'Already in your sources.' })).toHaveCount(1);
    await dialog.getByRole('button', { name: 'Cancel' }).click();

    // A ~190,000-word page: collected, estimated and previewed without freezing the page.
    await builder.getByRole('button', { name: 'Collect tabs' }).click();
    const largeRow = dialog.getByRole('listitem').filter({ hasText: 'Field guide' }).filter({ hasNotText: 'Already' }).first();
    await largeRow.getByRole('checkbox').check();
    const started = Date.now();
    await dialog.getByRole('button', { name: 'Collect 1 tab' }).click();
    await expect(largeRow).toContainText(/Added · ≈[\d,]+ tokens/, { timeout: 30_000 });
    const collected = Date.now() - started;
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(preview(builder)).toContainText('Appendix', { timeout: 30_000 });
    const ready = Date.now() - started;
    const typed = Date.now();
    await builder.getByLabel('Research objective (optional)').fill('Check responsiveness');
    await expect(preview(builder)).toContainText('Check responsiveness', { timeout: 30_000 });
    const update = Date.now() - typed;
    const tokens = Number((await builder.locator('.summary div').nth(1).locator('strong').textContent())!.replace(/[^\d]/g, ''));
    expect(tokens).toBeGreaterThan(200_000);
    console.log(`Large tab: collected in ${collected} ms, export ready in ${ready} ms, objective edit reflected in ${update} ms, ≈${tokens} tokens`);
    testInfo.annotations.push({ type: 'performance', description: `Large tab collected in ${collected} ms; export ready in ${ready} ms; edit reflected in ${update} ms` });

    // The excerpt picker lists every passage of the large page.
    await builder.locator('.source-pick', { hasText: 'A field guide' }).last().click();
    const pickStarted = Date.now();
    await builder.getByRole('radio', { name: 'Selected excerpts' }).check();
    await expect(builder.locator('.picker-head')).toContainText(/0 of 1,5\d\d passages selected/);
    console.log(`Large tab: excerpt picker ready in ${Date.now() - pickStarted} ms`);
    await expect(builder.locator('.summary')).toContainText('Sources');
  } finally { await close(); }
});
