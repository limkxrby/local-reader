import { selectResearch } from './helpers';
import { test, expect, chromium, type BrowserContext, type Page } from '@playwright/test';
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { openPopup } from './helpers';

// Opt-in check against real public websites: LOCAL_READER_REAL_WEB=1 npx playwright test realworld
// It never runs in the normal (offline) suite. Only public pages are opened; nothing is signed in.
// Results are numbers and short notes only (no page text) in test-results/real-world.json;
// the extracted Markdown is written next to it for manual review and is not committed.
const enabled = process.env.LOCAL_READER_REAL_WEB === '1';
const out = resolve('test-results/real-world');

const pages: { kind: string; url: string | ((context: BrowserContext) => Promise<string>) }[] = [
  { kind: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Readability' },
  { kind: 'News (BBC article, picked from the front page)', url: firstLink('https://www.bbc.com/news', /\/news\/articles\/[a-z0-9]+$/) },
  { kind: 'News (Guardian article, picked from the front page)', url: firstLink('https://www.theguardian.com/international', /theguardian\.com\/[a-z-]+\/20\d\d\/[a-z]{3}\/\d\d\/[a-z0-9-]+$/) },
  { kind: 'Blog / long-form', url: 'https://martinfowler.com/articles/microservices.html' },
  { kind: 'GitHub repository README', url: 'https://github.com/mozilla/readability' },
  { kind: 'GitHub documentation', url: 'https://docs.github.com/en/get-started/using-git/about-git' },
  { kind: 'API documentation (MDN)', url: 'https://developer.mozilla.org/en-US/docs/Web/API/Fetch_API/Using_Fetch' },
  { kind: 'API documentation (Chrome)', url: 'https://developer.chrome.com/docs/extensions/reference/api/scripting' },
  { kind: 'Technical docs with tables (Python)', url: 'https://docs.python.org/3/library/stdtypes.html' },
  { kind: 'Research paper (arXiv abstract page)', url: 'https://arxiv.org/abs/1706.03762' },
  { kind: 'Research paper (arXiv HTML)', url: 'https://arxiv.org/html/2310.06825' },
  { kind: 'Reddit discussion (old.reddit)', url: firstLink('https://old.reddit.com/r/AskHistorians/', /\/r\/AskHistorians\/comments\/[a-z0-9]+\/[a-z0-9_]+\/?$/) },
  { kind: 'Reddit (new interface)', url: 'https://www.reddit.com/r/AskHistorians/' },
  { kind: 'Dynamic, sign-in wall (X)', url: 'https://x.com/home' },
  { kind: 'Unsupported: Chrome Web Store', url: 'https://chromewebstore.google.com/' },
];
const pdfs = [
  { kind: 'Research paper PDF (arXiv, 15 pages)', url: 'https://arxiv.org/pdf/1706.03762' },
  { kind: 'Large PDF (RFC 9110, ~190 pages)', url: 'https://www.rfc-editor.org/rfc/rfc9110.pdf' },
];

function firstLink(from: string, pattern: RegExp) {
  return async (context: BrowserContext) => {
    const page = await context.newPage();
    try {
      await page.goto(from, { waitUntil: 'domcontentloaded', timeout: 45_000 });
      await page.waitForTimeout(3000);
      const links = await page.locator('a[href]').evaluateAll(as => as.map(a => (a as HTMLAnchorElement).href));
      const found = links.find(h => pattern.test(h.split(/[?#]/)[0]));
      if (!found) throw new Error(`No link matching ${pattern} on ${from}`);
      return found.split('#')[0];
    } finally { await page.close(); }
  };
}

function stats(md: string) {
  return {
    characters: md.length,
    headings: (md.match(/^#{2,6} /gm) ?? []).length,
    tables: (md.match(/^\| ?-{3}/gm) ?? []).length,
    codeBlocks: Math.floor((md.match(/^```/gm) ?? []).length / 2),
    links: (md.match(/\]\(https?:\/\//g) ?? []).length,
    author: /^- Author: (?!Not stated)/m.test(md),
    published: /^- Publication date: (?!Not stated)/m.test(md),
  };
}

test.describe('real websites (opt-in)', () => {
  test.skip(!enabled, 'Set LOCAL_READER_REAL_WEB=1 to run against real websites.');
  test.setTimeout(15 * 60_000);

  test('extracts real pages, PDFs and documentation', async ({}, testInfo) => {
    await mkdir(out, { recursive: true });
    const root = await mkdtemp(join(process.platform === 'win32' ? 'C:/Users/ako/Documents/Codex' : tmpdir(), 'local-reader-web-'));
    const extension = join(root, 'extension');
    await cp(resolve('dist'), extension, { recursive: true });
    const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
    // Stands in for the user accepting Chrome's prompts (activeTab click, tabs, site access).
    manifest.host_permissions = ['http://*/*', 'https://*/*'];
    manifest.permissions = [...manifest.permissions, 'tabs'];
    await writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest));
    const context = await chromium.launchPersistentContext(join(root, 'profile'), {
      channel: 'chromium', headless: true, viewport: { width: 1280, height: 900 },
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
    });
    const results: Record<string, unknown>[] = [];
    try {
      const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker');
      const id = new URL(worker.url()).host;
      await selectResearch(context, id);
      for (const [i, entry] of pages.entries()) {
        const result: Record<string, unknown> = { kind: entry.kind };
        results.push(result);
        let page: Page | undefined;
        try {
          const url = typeof entry.url === 'string' ? entry.url : await entry.url(context);
          result.url = url;
          page = await context.newPage();
          const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45_000 }).catch(e => { result.loadError = String(e).split('\n')[0]; return null; });
          result.http = response?.status();
          await page.waitForTimeout(3000);
          await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(page.url()).origin }).catch(() => undefined);
          const popup = await openPopup(context, id, page);
          const status = popup.locator('#status');
          await expect(status).not.toHaveText('Reading this page…', { timeout: 30_000 }).catch(() => undefined);
          result.popupStatus = await status.textContent();
          result.popupTitle = await popup.locator('h1, h2').first().textContent().catch(() => '');
          if (/tokens/.test(result.popupStatus as string) && await popup.locator('#copy').isEnabled()) {
            const started = Date.now();
            await popup.locator('#copy').click();
            await expect(status).toHaveText(/^Copied|Could not|cannot/i, { timeout: 30_000 });
            result.copyStatus = await status.textContent();
            result.copyMs = Date.now() - started;
            await page.bringToFront();
            const md = (await page.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n');
            Object.assign(result, stats(md));
            await writeFile(join(out, `${String(i + 1).padStart(2, '0')}.md`), md);
          }
          await popup.close();
        } catch (error) { result.error = String(error).split('\n')[0]; }
        finally { await page?.close().catch(() => undefined); }
      }

      // PDFs: chosen from this computer, and open in a tab.
      const builder = await context.newPage();
      await builder.goto(`chrome-extension://${id}/context.html`);
      for (const pdf of pdfs) {
        const result: Record<string, unknown> = { kind: pdf.kind, url: pdf.url };
        results.push(result);
        try {
          const response = await fetch(pdf.url);
          const buffer = Buffer.from(await response.arrayBuffer());
          result.bytes = buffer.length;
          const started = Date.now();
          const fileName = pdf.url.split('/').pop()!.replace(/(\.pdf)?$/, '.pdf');
          await builder.getByLabel('Choose PDF files').setInputFiles({ name: fileName, mimeType: 'application/pdf', buffer });
          await expect(builder.locator('.notice > span')).toContainText(/Added 1 PDF|No PDF was added/, { timeout: 120_000 });
          result.localFile = (await builder.locator('.notice > span').textContent())?.slice(0, 200);
          result.localMs = Date.now() - started;
          const detail = builder.getByRole('region', { name: /Selected source/ });
          await expect(detail).toContainText(`Local file “${fileName}”`, { timeout: 30_000 });
          const content = await detail.getByLabel(/Extracted content/).inputValue();
          result.pages = (content.match(/^## Page \d+/gm) ?? []).length;
          result.title = await detail.getByLabel('Title', { exact: true }).inputValue();
          result.meta = (await detail.locator('p').first().textContent())?.slice(0, 160);
          await writeFile(join(out, `pdf-${results.length}.md`), content);
        } catch (error) { result.error = String(error).split('\n')[0]; }
      }
      // PDF tab via Collect tabs.
      {
        const result: Record<string, unknown> = { kind: 'PDF open in a tab (Collect tabs)', url: pdfs[0].url };
        results.push(result);
        try {
          const tab = await context.newPage();
          await tab.goto(pdfs[0].url, { timeout: 60_000 }).catch(() => undefined);
          await tab.waitForTimeout(3000);
          await builder.bringToFront();
          await builder.getByRole('button', { name: 'Collect tabs' }).first().click();
          const dialog = builder.getByRole('dialog', { name: 'Collect open tabs' });
          const row = dialog.getByRole('listitem').filter({ hasText: 'arxiv.org' }).first();
          await row.getByRole('checkbox').check();
          await dialog.getByRole('button', { name: 'Collect 1 tab' }).click();
          await expect(row).toContainText(/Added|failed|could not|not/i, { timeout: 120_000 });
          result.status = await row.locator('.tab-status').textContent();
          await dialog.getByRole('button', { name: /Done|Cancel/ }).click();
          await tab.close();
        } catch (error) { result.error = String(error).split('\n')[0]; }
      }
      // Documentation collector on a real documentation site.
      await builder.reload();
      {
        const result: Record<string, unknown> = { kind: 'Documentation collector (Python tutorial)', url: 'https://docs.python.org/3/tutorial/index.html' };
        results.push(result);
        try {
          await builder.getByRole('button', { name: /^(Docs|Collect documentation)$/ }).first().click();
          const dialog = builder.getByRole('dialog', { name: 'Collect documentation' });
          await dialog.getByLabel('Documentation page').fill(result.url as string);
          await dialog.getByRole('button', { name: 'Find pages' }).click();
          const list = dialog.getByRole('list', { name: 'Documentation pages' });
          await expect(list.getByRole('listitem').first()).toBeVisible({ timeout: 60_000 });
          result.found = await list.getByRole('listitem').count();
          const boxes = list.getByRole('checkbox');
          for (let k = 0; k < 5; k++) await boxes.nth(k).check();
          const started = Date.now();
          await dialog.getByRole('button', { name: 'Collect 5 pages' }).click();
          await expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible({ timeout: 120_000 });
          result.ms = Date.now() - started;
          result.statuses = await list.locator('.tab-status').allTextContents().then(s => s.filter(Boolean));
          await dialog.screenshot({ path: join(out, 'docs-real.png') });
          await dialog.getByRole('button', { name: 'Done' }).click();
          const preview = await builder.getByLabel('Exact text that will be copied').textContent();
          Object.assign(result, stats(preview ?? ''));
        } catch (error) { result.error = String(error).split('\n')[0]; }
      }
    } finally {
      await writeFile(join(out, 'real-world.json'), JSON.stringify(results, null, 2));
      await context.close();
      if (!resolve(root).includes('local-reader-web-')) throw new Error('Unexpected path');
      await rm(root, { recursive: true, force: true });
    }
    testInfo.annotations.push({ type: 'results', description: join(out, 'real-world.json') });
  });
});
