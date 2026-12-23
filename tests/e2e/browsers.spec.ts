import { selectResearch } from './helpers';
import { test, expect, chromium } from '@playwright/test';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { article, makePdf } from './helpers';

// Smoke test of the built extension in installed branded browsers (Microsoft Edge, Google
// Chrome), each with a new temporary profile. Opt-in: LOCAL_READER_BROWSERS=msedge,chrome.
// LOCAL_READER_EXTENSION_DIR tests another unpacked build (for example the extracted release ZIP).
// A browser that refuses command-line extension loading is reported, not counted as a pass.
const channels = (process.env.LOCAL_READER_BROWSERS ?? '').split(',').map(s => s.trim()).filter(Boolean);

for (const channel of channels) {
  test(`core features work in ${channel}`, async ({}, testInfo) => {
    const root = await mkdtemp(join(process.platform === 'win32' ? 'C:/Users/ako/Documents/Codex' : tmpdir(), 'local-reader-browser-'));
    const extension = join(root, 'extension');
    await cp(resolve(process.env.LOCAL_READER_EXTENSION_DIR ?? 'dist'), extension, { recursive: true });
    const manifest = JSON.parse(await readFile(join(extension, 'manifest.json'), 'utf8'));
    manifest.host_permissions = ['https://example.com/*'];
    await writeFile(join(extension, 'manifest.json'), JSON.stringify(manifest));
    const context = await chromium.launchPersistentContext(join(root, 'profile'), {
      channel, headless: true, acceptDownloads: true,
      // Chrome 137+ ignores --load-extension unless this feature is disabled.
      args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`, '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-features=DisableLoadExtensionCommandLineSwitch'],
    });
    try {
      const worker = context.serviceWorkers()[0] || await context.waitForEvent('serviceworker', { timeout: 15_000 }).catch(() => null);
      test.skip(!worker, `${channel} did not load the unpacked extension from the command line.`);
      const id = new URL(worker!.url()).host;
      await selectResearch(context, id);
      const version = await context.browser()?.version() ?? (await worker!.evaluate(() => navigator.userAgent));
      testInfo.annotations.push({ type: 'browser', description: `${channel} ${version}` });
      await context.route('https://example.com/**', route => route.fulfill({ contentType: 'text/html; charset=utf-8', body: article() }));

      // Popup reads a page; Copy for AI works.
      const page = await context.newPage();
      await page.goto('https://example.com/article');
      await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://example.com' });
      const popup = await context.newPage();
      await page.bringToFront();
      await popup.goto(`chrome-extension://${id}/popup.html`);
      await expect(popup.locator('#status')).toHaveText(/words · ≈[\d,]+ tokens/);
      await popup.getByRole('button', { name: 'Save article' }).click();
      await expect(popup.locator('#status')).toContainText(/Saved/);
      await popup.locator('#copy').click();
      await expect(popup.locator('#status')).toHaveText(/^Copied/);
      await page.bringToFront();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('### [S1] A field guide to local research');

      // Library, reader offline, Context Builder, PDF reading (pdf.js worker), AI responses.
      const lib = await context.newPage();
      await lib.goto(`chrome-extension://${id}/library.html`);
      await lib.getByRole('heading', { name: 'A field guide to local research' }).click();
      await context.setOffline(true);
      await lib.reload();
      await expect(lib.locator('.reader-content')).toContainText('local research');
      await context.setOffline(false);
      const builder = await context.newPage();
      await builder.goto(`chrome-extension://${id}/context.html`);
      {
        const pdf = makePdf([['Smoke test', '', 'A PDF read by pdf.js in this browser.']], { title: 'Smoke PDF' });
        await builder.getByLabel('Choose PDF files').setInputFiles({ name: 'smoke.pdf', mimeType: 'application/pdf', buffer: pdf });
        await expect(builder.locator('.notice')).toContainText('Added 1 PDF', { timeout: 30_000 });
      }
      await lib.goto(`chrome-extension://${id}/library.html?responses=1`);
      await expect(lib.getByRole('heading', { name: 'AI responses', exact: true })).toBeVisible();
      await lib.screenshot({ path: testInfo.outputPath(`${channel}-library.png`) });
    } finally {
      await context.close();
      if (!resolve(root).includes('local-reader-browser-')) throw new Error('Unexpected path');
      await rm(root, { recursive: true, force: true });
    }
  });
}
