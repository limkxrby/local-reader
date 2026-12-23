import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { cp, mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { shots } from './helpers';

// The real update path for existing users: install the exact package published to the
// Chrome Web Store (1.1.0), create data through its own interface, then replace the files
// in the same folder with this build and restart the browser on the same profile. Chrome
// keeps the same extension id and IndexedDB, as it does for a store update.
const previous = resolve(process.env.LOCAL_READER_PREVIOUS_ZIP ?? '../../outputs/local-reader-1.1.0.zip');
const paragraph = 'Offline libraries give readers a lasting home for their research. The unusual keyword marmalade makes this article easy to find. Keeping a complete text copy means the passage remains available when the network disappears. ';
const article = (url: string, title: string, extra: object = {}) => ({ url, title, byline: 'Dana Reed', content: `<h2>Findings</h2><p>${paragraph}</p><p>Second paragraph about ${title}.</p>`, text: `Findings ${paragraph} Second paragraph about ${title}.`, savedAt: 1_700_000_000_000, tags: [], state: 'unread', favorite: false, source: 'saved', ...extra });

function unzip(zip: string, into: string) {
  if (process.platform === 'win32') execFileSync('powershell', ['-NoProfile', '-Command', `Expand-Archive -LiteralPath '${zip}' -DestinationPath '${into}' -Force`]);
  else execFileSync('unzip', ['-q', zip, '-d', into]);
}

async function open(profile: string, extension: string) {
  const context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium', headless: true, acceptDownloads: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--host-resolver-rules=MAP * ~NOTFOUND'],
  });
  const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
  return { context, id: new URL(worker.url()).host, version: (await worker.evaluate(() => chrome.runtime.getManifest().version)) as string };
}

const dump = (page: Page) => page.evaluate(() => new Promise<{ version: number; stores: string[]; articles: unknown[] }>((done, fail) => {
  const request = indexedDB.open('local-reader');
  request.onerror = () => fail(request.error);
  request.onsuccess = () => {
    const db = request.result;
    const all = db.transaction('articles').objectStore('articles').getAll();
    all.onsuccess = () => { done({ version: db.version, stores: [...db.objectStoreNames], articles: all.result }); db.close(); };
  };
}));

async function backupFrom(page: Page, name: RegExp) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name }).first().click()]);
  return readFile((await download.path())!, 'utf8');
}

test('updates from the published 1.1.0 package without losing articles, highlights, notes or trash', async ({}, testInfo) => {
  test.skip(!existsSync(previous), `Published package not found at ${previous}`);
  test.setTimeout(180_000);
  const root = await mkdtemp(join(process.platform === 'win32' ? 'C:/Users/ako/Documents/Codex' : tmpdir(), 'local-reader-upgrade-'));
  const extension = join(root, 'extension');
  const profile = join(root, 'profile');
  const contexts: BrowserContext[] = [];
  try {
    await mkdir(extension, { recursive: true });
    unzip(previous, extension);

    // 1. The published version, with data created through its own interface.
    const old = await open(profile, extension);
    contexts.push(old.context);
    expect(old.version).toBe('1.1.0');
    const lib = await old.context.newPage();
    await lib.goto(`chrome-extension://${old.id}/library.html`);
    const seed = { format: 'local-reader', version: 3, articles: [
      article('https://example.com/kept', 'Kept research', { tags: ['offline', 'kept'], favorite: true }),
      article('https://example.com/archived', 'Archived study', { state: 'archived', notes: 'Archived note' }),
      article('https://example.com/trashed', 'Trashed draft', { deleted: true }),
      article('https://example.com/unicode', '日本語の調査 “quotes” & <b>', { notes: 'Ünïcode note' }),
    ] };
    await lib.getByLabel('Restore backup file').setInputFiles({ name: 'seed.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(seed)) });
    await expect(lib.getByRole('status')).toContainText('Restored 4 articles');
    const pocketCsv = 'title,url,time_added,tags,status,favorite\nPocket bookmark,https://example.com/pocket,1700000000,"research",0,1';
    await lib.getByLabel('Choose Pocket CSV').setInputFiles({ name: 'ril_export.csv', mimeType: 'text/csv', buffer: Buffer.from(pocketCsv) });
    await lib.getByRole('button', { name: 'Import bookmarks' }).click();
    await expect(lib.getByRole('status')).toContainText('Imported 1 Pocket bookmark');

    await lib.getByRole('heading', { name: 'Kept research', exact: true }).click();
    await lib.getByLabel('Article notes', { exact: true }).fill('Written in 1.1.0');
    await lib.getByRole('button', { name: 'Save article notes', exact: true }).click();
    await expect(lib.getByRole('button', { name: 'Save article notes', exact: true })).toBeEnabled();
    await lib.locator('.reader-content p').first().evaluate(node => {
      const range = document.createRange(); range.selectNodeContents(node);
      const selection = window.getSelection()!; selection.removeAllRanges(); selection.addRange(range);
    });
    await lib.getByLabel('Article text', { exact: true }).dispatchEvent('mouseup');
    await lib.getByRole('button', { name: 'Save selected highlight', exact: true }).click();
    await expect(lib.locator('.reader-content mark')).toHaveCount(1);
    await lib.getByLabel('Highlight note', { exact: true }).fill('Highlight from 1.1.0');
    await lib.getByRole('button', { name: 'Save highlight note', exact: true }).click();
    await expect(lib.getByRole('button', { name: 'Save highlight note', exact: true })).toBeEnabled();
    await lib.getByRole('button', { name: 'Back to library' }).click();
    const oldBackup = await backupFrom(lib, /^Export backup/);
    const before = await dump(lib);
    expect(before.version).toBe(1);
    expect(before.articles).toHaveLength(5);
    await old.context.close();

    // 2. The store update: same folder, new files, same profile.
    for (const entry of await readdir(extension)) await rm(join(extension, entry), { recursive: true, force: true });
    await cp(resolve(process.env.LOCAL_READER_EXTENSION_DIR ?? 'dist'), extension, { recursive: true });
    const updated = await open(profile, extension);
    contexts.push(updated.context);
    expect(updated.id).toBe(old.id);
    expect(updated.version).toBe(JSON.parse(await readFile(resolve('dist/manifest.json'), 'utf8')).version);
    const page = await updated.context.newPage();
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.goto(`chrome-extension://${updated.id}/library.html`);
    await expect(page.getByText('4 saved', { exact: true })).toBeVisible();
    const after = await dump(page);
    expect(after.version).toBe(4);
    expect(after.stores.sort()).toEqual(['articles', 'collections', 'drafts', 'packages', 'prompts', 'responses', 'settings']);
    // Every article record is byte-for-byte what 1.1.0 stored: nothing is rewritten on upgrade.
    const byUrl = (list: unknown[]) => Object.fromEntries((list as { url: string }[]).map(a => [a.url, a]));
    expect(byUrl(after.articles)).toEqual(byUrl(before.articles));

    await page.getByRole('heading', { name: 'Kept research', exact: true }).click();
    await expect(page.locator('.reader-content')).toContainText('marmalade');
    await expect(page.locator('.reader-content mark')).toHaveCount(1);
    await expect(page.getByLabel('Article notes', { exact: true })).toHaveValue('Written in 1.1.0');
    await expect(page.getByLabel('Highlight note', { exact: true })).toHaveValue('Highlight from 1.1.0');
    await updated.context.setOffline(true);
    await page.reload();
    await expect(page.locator('.reader-content')).toContainText('network disappears');
    await updated.context.setOffline(false);
    await page.screenshot({ path: join(shots, 'upgrade-reader.png') });
    await page.goto(`chrome-extension://${updated.id}/library.html`);
    await page.getByRole('button', { name: /^Trash/ }).click();
    await expect(page.getByRole('heading', { name: 'Trashed draft', exact: true })).toBeVisible();
    await page.getByLabel('Reader mode').selectOption('research');
    // The new features start empty and work on the upgraded data.
    await page.goto(`chrome-extension://${updated.id}/context.html`);
    await page.getByRole('button', { name: 'Add saved' }).first().click();
    await expect(page.getByRole('dialog')).toContainText('Kept research');
    const popup = await updated.context.newPage();
    await popup.goto(`chrome-extension://${updated.id}/popup.html`);
    await expect(popup.getByRole('link', { name: /Kept research|Pocket bookmark|Archived study|日本語/ }).first()).toBeVisible();
    await page.goto(`chrome-extension://${updated.id}/library.html`);
    const newBackup = await backupFrom(page, /^Export backup$/);
    await updated.context.close();

    // 3. The 1.1.0 backup restores into a fresh 2.0 profile, and the 2.0 backup into a fresh 1.1.0.
    const fresh = await open(join(root, 'fresh-2'), extension);
    contexts.push(fresh.context);
    const f = await fresh.context.newPage();
    await f.goto(`chrome-extension://${fresh.id}/library.html`);
    await f.getByLabel('Restore backup file').setInputFiles({ name: 'old.json', mimeType: 'application/json', buffer: Buffer.from(oldBackup) });
    await expect(f.locator('.notice')).toContainText('Restored 5 articles');
    // A restore validates each record, which adds 2.0's empty publication date; nothing else changes.
    const withoutDefaults = (list: unknown[]) => (list as Record<string, unknown>[]).map(({ published, ...rest }) => { expect(published ?? '').toBe(''); return rest; });
    expect(byUrl(withoutDefaults((await dump(f)).articles))).toEqual(byUrl(before.articles));
    await fresh.context.close();

    const downgrade = join(root, 'extension-1.1.0');
    await mkdir(downgrade);
    unzip(previous, downgrade);
    const back = await open(join(root, 'fresh-1'), downgrade);
    contexts.push(back.context);
    const b = await back.context.newPage();
    await b.goto(`chrome-extension://${back.id}/library.html`);
    await b.getByLabel('Restore backup file').setInputFiles({ name: 'new.json', mimeType: 'application/json', buffer: Buffer.from(newBackup) });
    await expect(b.getByRole('status')).toContainText('Restored 5 articles');
    expect(byUrl((await dump(b)).articles)).toEqual(byUrl(before.articles));
    testInfo.annotations.push({ type: 'upgrade', description: `1.1.0 → ${updated.version}, extension id ${updated.id}, 5 articles preserved` });
  } finally {
    for (const c of contexts) await c.close().catch(() => undefined);
    if (!resolve(root).includes('local-reader-upgrade-')) throw new Error('Unexpected test path');
    await rm(root, { recursive: true, force: true });
  }
});
