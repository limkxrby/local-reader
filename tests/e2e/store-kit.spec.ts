import { test, expect, type Page, type Locator } from '@playwright/test';
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { launchResearch, openPopup, makePdf } from './helpers';

// Generates the Chrome Web Store screenshots (1280×800) and promo tiles for 2.0 from the real
// extension UI with demo content. Opt-in: LOCAL_READER_STORE_KIT=<output folder>.
// Example: LOCAL_READER_STORE_KIT=../../outputs/chrome-web-store-kit-2.0.0 npx playwright test store-kit
const output = process.env.LOCAL_READER_STORE_KIT;

const bodies = [
  ['Buyers read pricing pages more carefully than any other page on a product site.', 'Pages that show the full cost, plan limits and what happens at renewal earn more trust than pages that hide them behind a sales call.', 'Short comparison tables beat long feature lists. A plain sentence about cancellation removes a common worry.'],
  ['We spoke with twelve teams that changed their research tools this year.', 'Most switched because costs became hard to predict as usage grew, not because features were missing.', 'Several asked for exports they could keep, and a way to check every claim against the original source.'],
  ['Usage-based plans move the buying decision from the start of a contract to every month of it.', 'Finance teams want a cap or an alert before costs rise; individual users want to know what one action costs.', 'Clear examples of a typical monthly bill reduce support questions after the first invoice.'],
  ['Competitive research is most useful when every claim can be traced back to a page and a date.', 'Save the page, note what changed since the last review, and keep screenshots out of the brief.', 'A fixed template keeps reviews comparable from quarter to quarter.'],
];
const body = (i: number) => `<p>${bodies[i][0]}</p><h2>What we found</h2><p>${bodies[i][1]}</p><h2>What to do next</h2><p>${bodies[i][2]}</p>`;

test.skip(!output, 'Set LOCAL_READER_STORE_KIT to an output folder to generate store images.');

test('store screenshots and promo tiles', async ({}, testInfo) => {
  test.setTimeout(180_000);
  const out = resolve(output!);
  await mkdir(join(out, 'screenshots'), { recursive: true });
  await mkdir(join(out, 'raw-screenshots'), { recursive: true });
  const { context, id, close } = await launchResearch(testInfo, { tabs: true });
  const raw: { file: string; full: boolean }[] = [];
  const capture = async (name: string, target: Page | Locator, full = false) => {
    const file = join(out, 'raw-screenshots', `${name}.png`);
    await target.screenshot({ path: file });
    raw.push({ file, full });
  };
  try {
    const lib = await context.newPage();
    await lib.setViewportSize({ width: 1280, height: 800 });
    await lib.goto(`chrome-extension://${id}/library.html`);
    const titles = [['Pricing pages that customers trust', 'pricing', 'Maya Chen'], ['Interview notes: why teams switch tools', 'interviews', 'Sam Ortiz'],
      ['How usage-based plans change buying decisions', 'usage-plans', 'Priya Nair'], ['A short guide to competitive research', 'competitive', 'Leo Martin']];
    const seed = { format: 'local-reader', version: 3,
      articles: titles.map(([title, slug, byline], i) => ({ url: `https://example.com/${slug}`, title, byline, content: body(i), text: bodies[i].join(' '), savedAt: 1_795_000_000_000 - i * 86_400_000,
        tags: ['market-research'], state: 'unread', favorite: i === 0, source: 'saved', notes: i === 0 ? 'Compare with the interview notes before the planning meeting.' : '',
        annotations: i === 0 ? [{ id: 'h1', quote: 'Short comparison tables beat long feature lists.', prefix: '', suffix: '', note: 'Key requirement', createdAt: 1 }] : [] })),
      collections: [{ id: 'c1', name: 'Pricing research', description: 'Sources and AI answers for the Q3 pricing review', articleUrls: titles.slice(0, 3).map(t => `https://example.com/${t[1]}`), createdAt: 1_795_000_000_000, updatedAt: 1_795_100_000_000, archived: false }],
      aiResponses: [{ id: 'r1', title: 'Pricing summary', assistant: 'Claude', prompt: 'Summarise the pricing evidence with citations.', content: 'Customers trust pricing pages that show the full cost up front [S1]. Teams switch tools when usage costs are unpredictable [S2].',
        collectionId: 'c1', packageId: '', sources: [{ id: 'S1', title: titles[0][0], url: 'https://example.com/pricing' }, { id: 'S2', title: titles[1][0], url: 'https://example.com/interviews' }], createdAt: 1_795_200_000_000, updatedAt: 1_795_200_000_000, respondedAt: 1_795_200_000_000 }] };
    await lib.getByLabel('Restore backup file').setInputFiles({ name: 'demo.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(seed)) });
    await expect(lib.locator('.notice')).toContainText('Restored 4 articles');

    // 1. Copy for AI from the toolbar popup.
    const page = await context.newPage();
    await page.goto('https://example.com/article');
    const popup = await openPopup(context, id, page);
    await expect(popup.locator('#status')).toHaveText(/tokens/);
    await capture('01-copy-for-ai', popup.locator('body'));

    // 2–3. Context Builder with saved sources, then the source-cited export preview.
    const builder = await context.newPage();
    await builder.setViewportSize({ width: 1200, height: 1060 });
    await builder.goto(`chrome-extension://${id}/context.html`);
    await builder.getByRole('button', { name: 'Add saved articles' }).click();
    const dialog = builder.getByRole('dialog');
    for (const box of (await dialog.getByRole('checkbox').all()).slice(0, 3)) await box.check();
    await dialog.getByRole('button', { name: /^Add 3/ }).click();
    await builder.getByLabel('Research objective (optional)').fill('Compare how customers react to pricing models, with citations.');
    await builder.getByLabel('Target token budget').selectOption('4000');
    await builder.locator('.source-list > li').first().getByRole('button').first().click();
    await builder.evaluate(() => scrollTo(0, 0));
    await expect(builder.getByText('Added 3 saved articles.')).toBeHidden({ timeout: 20_000 });
    await capture('02-context-builder', builder, true);
    await capture('03-export', builder.locator('.preview'));

    // 4. Research library: a collection with its sources and saved AI answer.
    await lib.setViewportSize({ width: 1200, height: 1060 });
    await lib.goto(`chrome-extension://${id}/library.html?collection=c1`);
    await expect(lib.getByRole('heading', { name: 'Pricing research' })).toBeVisible();
    await capture('04-research-library', lib, true);

    // 5. A PDF read on this device.
    const pdf = makePdf([['Customer survey 2026', '', 'Most respondents compare total cost before they look at features. Clear plan limits increased trust.'], ['Method', '', 'Survey of 420 small teams, run in March.']], { title: 'Customer survey 2026', author: 'Research team' });
    await builder.getByLabel('Choose PDF files').setInputFiles({ name: 'customer-survey.pdf', mimeType: 'application/pdf', buffer: pdf });
    await expect(builder.locator('.notice')).toContainText('Added 1 PDF', { timeout: 30_000 });
    await builder.locator('.source-list > li').filter({ hasText: 'Customer survey 2026' }).getByRole('button').first().click();
    await expect(builder.getByRole('region', { name: /Selected source/ })).toContainText('customer-survey.pdf');
    await builder.evaluate(() => scrollTo(0, 0));
    await capture('05-pdf-docs', builder, true);

    const design = await context.newPage();
    await design.setViewportSize({ width: 1280, height: 800 });
    const copy = [
      { title: 'Copy any page<br>for AI.', text: 'One click turns the article you are reading into clean Markdown with its title, author and link.', points: ['Copy for AI from the toolbar', 'Token estimate before you paste', 'Nothing is sent anywhere'] },
      { title: 'Build the context.<br>Stay in budget.', text: 'Combine saved articles, open tabs, PDFs and docs pages into one source-cited package.', points: ['Sources numbered S1, S2, …', 'Token budget for your model', 'Pick the sections that matter'] },
      { title: 'Every source,<br>traceable.', text: 'Exports keep titles, links and source IDs so the AI can cite what it used.', points: ['Markdown, JSON or XML', 'Optional redaction, with a preview', 'You choose what to share'] },
      { title: 'A research library<br>that stays yours.', text: 'Keep sources, highlights, notes, collections and the AI answers you choose to save.', points: ['Collections and saved packages', 'Highlights and notes', 'Offline reading'] },
      { title: 'PDFs and docs,<br>too.', text: 'Read text PDFs and documentation pages you choose, on this device.', points: ['PDF text read locally', 'Collect docs pages you pick', 'No account, no cloud'] },
    ];
    for (const [i, shot] of raw.entries()) {
      const image = (await readFile(shot.file)).toString('base64');
      const c = copy[i];
      await design.setContent(`<style>*{box-sizing:border-box}body{margin:0;background:#fff;color:#203b30;font-family:Arial,sans-serif}.canvas{position:absolute;inset:28px;background:linear-gradient(145deg,#eef4ef,#dce9e2);border:1px solid #d7e2d9;border-radius:20px;overflow:hidden}.copy{position:absolute;left:48px;top:48px;width:400px}.brand{display:flex;align-items:center;gap:10px;font-size:21px;font-weight:700}.mark{background:#315747;color:#fff8e2;font:32px Georgia;border-radius:9px;padding:0 6px 4px}.pill{display:inline-block;margin-top:36px;border:1px solid #d0dfd4;border-radius:20px;padding:7px 13px;font-size:11px;letter-spacing:1.2px;color:#40765a}h1{font-size:48px;line-height:1.08;letter-spacing:-1.5px;margin:22px 0 18px;font-weight:750}p{font-size:18px;line-height:1.55;color:#4f6a5b;margin:0 0 22px;max-width:360px}ul{padding:0;list-style:none;font-size:16px}li{margin:15px 0}li:before{content:'✓';display:inline-flex;justify-content:center;align-items:center;width:20px;height:20px;border-radius:50%;background:#3c805d;color:white;margin-right:12px;font-size:13px}.frame{position:absolute;left:480px;top:70px;width:690px;height:610px;border:1px solid #d5e0d6;border-radius:13px;overflow:hidden;box-shadow:0 18px 40px #254a3330;background:#fbfaf6;display:flex;justify-content:center;align-items:${shot.full ? 'flex-start' : 'center'}}.frame img{display:block;${shot.full ? 'width:100%;height:auto' : 'max-width:96%;max-height:96%;border:1px solid #e1e7df;border-radius:8px'}}.footer{position:absolute;bottom:22px;right:38px;font-size:11px;letter-spacing:.3px;color:#5d7466}</style><div class="canvas"><div class="copy"><div class="brand"><span class="mark">lr.</span> Local Reader</div><span class="pill">WEB TO AI CONTEXT · ON YOUR DEVICE</span><h1>${c.title}</h1><p>${c.text}</p><ul>${c.points.map(p => `<li>${p}</li>`).join('')}</ul></div><div class="frame"><img src="data:image/png;base64,${image}"></div><div class="footer">Actual extension UI · demo content · ${i + 1} / 5</div></div>`);
      await design.screenshot({ path: join(out, 'screenshots', `${String(i + 1).padStart(2, '0')}-${shot.file.split(/[\\/]/).pop()!.slice(3)}`) });
    }
    const icon = (await readFile('dist/icons/icon-128.png')).toString('base64');
    for (const [name, w, h] of [['promo-small-440x280', 440, 280], ['promo-marquee-1400x560', 1400, 560]] as const) {
      const small = w === 440;
      await design.setViewportSize({ width: w, height: h });
      await design.setContent(`<style>body{margin:0;background:#244c3e;color:#faf6e8;font-family:Arial,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;text-align:center}img{width:${small ? 56 : 104}px}h1{font:${small ? 36 : 64}px Georgia;margin:8px 0}p{font-size:${small ? 18 : 28}px;line-height:1.45;margin:6px 0;color:#dce7d3}.line{font-size:${small ? 11 : 16}px;letter-spacing:2px;color:#c1d6ba;margin-top:${small ? 12 : 18}px}</style><main><img src="data:image/png;base64,${icon}"><h1>Local Reader</h1><p>Read. Collect. Connect to AI.</p><div class="line">WEB TO AI CONTEXT · NO ACCOUNT</div></main>`);
      await design.screenshot({ path: join(out, `${name}.png`) });
    }
    await copyFile('dist/icons/icon-128.png', join(out, 'store-icon-128.png'));
  } finally {
    await close();
  }
});
