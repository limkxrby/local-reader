import { test, expect } from '@playwright/test';
import { launch, openPopup } from './helpers';

test('Classic saves and reads offline, persists, and shares notes with AI Research', async ({}, info) => {
  const session = await launch(info);
  try {
    const { context, id } = session;
    const site = await context.newPage();
    await site.goto('https://example.com/article');
    const library = await context.newPage();
    const base = 'chrome-extension://' + id;
    await library.goto(base + '/library.html');
    await expect(library.getByLabel('Reader mode')).toHaveValue('classic');
    await expect(library.getByText('AI responses')).toHaveCount(0);
    const popup = await openPopup(context, id, site);
    await expect(popup.locator('#copy')).toBeHidden();
    await expect(popup.locator('#status')).toHaveText('Save a copy for offline reading.');
    await popup.locator('#save').click();
    await expect(popup.locator('#status')).toHaveText('Saved for offline reading.');
    await context.setOffline(true);
    await library.reload();
    await library.locator('.article-card').first().click();
    await expect(library.locator('.reader-content')).toContainText('Local research works');
    await expect(library.getByText('Copy for AI')).toHaveCount(0);
    await expect(library.locator('.byline')).not.toContainText('tokens');
    await library.getByLabel('Article notes', { exact: true }).fill('Shared across modes');
    await library.getByText('Save article notes').click();
    await expect(library.getByRole('status')).toContainText('Changes saved');
    const url = library.url();
    const restarted = await session.restart();
    const reader = await restarted.context.newPage();
    await reader.goto(url);
    await expect(reader.getByLabel('Reader mode')).toHaveValue('classic');
    const builder = await restarted.context.newPage();
    await builder.goto(base + '/context.html');
    await expect(builder.getByRole('heading', { name: 'Classic Mode' })).toBeVisible();
    await reader.getByLabel('Reader mode').selectOption('research');
    await reader.reload();
    await expect(reader.getByLabel('Reader mode')).toHaveValue('research');
    await expect(builder.getByRole('navigation', {name:'Sections'})).toBeVisible();
    await expect(reader.getByText('Copy for AI')).toBeVisible();
    await expect(reader.getByLabel('Article notes', { exact: true })).toHaveValue('Shared across modes');
  } finally { await session.close(); }
});
