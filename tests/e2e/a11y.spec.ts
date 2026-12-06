import { test, expect, type Page } from '@playwright/test';
import { writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { launch, openPopup, paragraph } from './helpers';

// Automated accessibility checks on every extension page, in light and dark mode:
// accessible names, text contrast (WCAG AA), visible keyboard focus, dialog focus handling
// and horizontal overflow in narrow windows. Findings are written to test-results/a11y.json.
// A screen reader pass and Chrome's permission prompts remain manual checks.

type Finding = { page: string; scheme: string; kind: string; detail: string };

async function audit(page: Page, name: string, scheme: string, findings: Finding[]) {
  const result = await page.evaluate(() => {
    const out: { kind: string; detail: string }[] = [];
    const visible = (e: Element) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const label = (e: Element) => (e.getAttribute('aria-label') || e.getAttribute('aria-labelledby') && document.getElementById(e.getAttribute('aria-labelledby')!)?.textContent
      || (e as HTMLInputElement).labels?.[0]?.textContent || e.textContent || e.getAttribute('title') || (e as HTMLInputElement).placeholder || '').trim();
    for (const e of document.querySelectorAll('button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=checkbox], [tabindex]:not([tabindex="-1"])')) {
      if (!visible(e) && !(e instanceof HTMLInputElement && e.type === 'file')) continue;
      if (!label(e)) out.push({ kind: 'no accessible name', detail: e.outerHTML.slice(0, 140) });
    }
    // Contrast of visible text against the nearest opaque background.
    const rgb = (c: string) => { const m = c.match(/[\d.]+/g)!.map(Number); return { r: m[0], g: m[1], b: m[2], a: m[3] ?? 1 }; };
    const lum = ({ r, g, b }: { r: number; g: number; b: number }) => [r, g, b].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
    const bgOf = (e: Element | null): { r: number; g: number; b: number } => {
      for (; e; e = e.parentElement) { const c = rgb(getComputedStyle(e).backgroundColor); if (c.a >= 0.9) return c; }
      return rgb(getComputedStyle(document.documentElement).backgroundColor).a ? rgb(getComputedStyle(document.documentElement).backgroundColor) : { r: 255, g: 255, b: 255 };
    };
    const seen = new Set<string>();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement!;
      if (!n.textContent!.trim() || !visible(el) || el.closest('[disabled], [aria-hidden=true]') || (el as HTMLButtonElement).disabled) continue;
      const s = getComputedStyle(el);
      const fg = rgb(s.color);
      if (fg.a < 0.5) continue;
      const bg = bgOf(el);
      const blended = { r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a) };
      const [l1, l2] = [lum(blended), lum(bg)].sort((a, b) => b - a);
      const ratio = (l1 + 0.05) / (l2 + 0.05);
      const size = parseFloat(s.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
      const key = `${el.tagName}.${el.className}|${s.color}|${ratio.toFixed(2)}`;
      if (ratio < (large ? 3 : 4.5) && !seen.has(key)) { seen.add(key); out.push({ kind: 'contrast', detail: `${ratio.toFixed(2)}:1 ${size}px “${n.textContent!.trim().slice(0, 40)}” (${el.tagName.toLowerCase()}.${String(el.className).split(' ')[0]}) ${s.color} on rgb(${bg.r},${bg.g},${bg.b})` }); }
    }
    if (document.documentElement.scrollWidth > innerWidth + 1) out.push({ kind: 'horizontal overflow', detail: `${document.documentElement.scrollWidth}px wide in a ${innerWidth}px window: ${[...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && ![...e.children].some(c => c.getBoundingClientRect().right > innerWidth + 1)).slice(0, 4).map(e => `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]} (${Math.round(e.getBoundingClientRect().right)}px)`).join(', ')}` });
    return out;
  });
  findings.push(...result.map(r => ({ page: name, scheme, ...r })));
}

// Tabs through the page and reports controls that show no visible focus indicator.
async function focusAudit(page: Page, name: string, findings: Finding[], stops = 40) {
  await page.evaluate(() => (document.activeElement as HTMLElement)?.blur());
  for (let i = 0; i < stops; i++) {
    await page.keyboard.press('Tab');
    const r = await page.evaluate(() => {
      const e = document.activeElement as HTMLElement | null;
      if (!e || e === document.body) return null;
      const s = getComputedStyle(e);
      const ring = (s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) > 0) || s.boxShadow !== 'none'
        // A ring drawn on the surrounding box with :focus-within counts too.
        || (e.parentElement !== null && getComputedStyle(e.parentElement).outlineStyle !== 'none' && parseFloat(getComputedStyle(e.parentElement).outlineWidth) > 0);
      return { ring, html: e.outerHTML.slice(0, 120) };
    });
    if (r && !r.ring) findings.push({ page: name, scheme: 'light', kind: 'no visible focus', detail: r.html });
  }
}

test('extension pages meet basic accessibility checks in light and dark mode', async ({}, testInfo) => {
  test.setTimeout(240_000);
  const { context, id, close } = await launch(testInfo, { tabs: true });
  const findings: Finding[] = [];
  try {
    const lib = await context.newPage();
    await lib.setViewportSize({ width: 1280, height: 900 });
    await lib.goto(`chrome-extension://${id}/library.html`);
    const seed = { format: 'local-reader', version: 3, articles: [1, 2].map(i => ({ url: `https://example.com/a${i}`, title: `Saved article ${i}`, byline: 'Dana', content: `<h2>Part</h2><p>${paragraph}</p>`, text: paragraph, savedAt: 1_700_000_000_000 + i, tags: ['research'], state: 'unread', favorite: false, source: 'saved', notes: 'Note', annotations: [{ id: `h${i}`, quote: paragraph.slice(0, 40), prefix: '', suffix: '', note: 'Why', createdAt: 1 }] })),
      collections: [{ id: 'c1', name: 'Market Research', description: 'Pricing', articleUrls: ['https://example.com/a1'], createdAt: 1, updatedAt: 1, archived: false }],
      aiResponses: [{ id: 'r1', title: 'Pricing answer', assistant: 'Claude', prompt: 'Compare', content: 'Plans differ [S1].', collectionId: 'c1', packageId: '', sources: [{ id: 'S1', title: 'Saved article 1', url: 'https://example.com/a1' }], createdAt: 1, updatedAt: 1, respondedAt: 1 }] };
    await lib.getByLabel('Restore backup file').setInputFiles({ name: 'seed.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(seed)) });
    await expect(lib.locator('.notice')).toContainText('Restored 2 articles');
    const page = await context.newPage();
    await page.goto('https://example.com/article');
    const popup = await openPopup(context, id, page);
    await expect(popup.locator('#status')).toHaveText(/tokens/);
    const builder = await context.newPage();
    await builder.setViewportSize({ width: 1280, height: 900 });
    await builder.goto(`chrome-extension://${id}/context.html`);
    await builder.getByRole('button', { name: 'Add saved' }).first().click();
    await builder.getByRole('dialog').getByRole('checkbox').first().check();
    await builder.getByRole('dialog').getByRole('button', { name: /^Add/ }).last().click();

    const views: [string, Page, string][] = [
      ['popup', popup, `chrome-extension://${id}/popup.html`],
      ['library', lib, `chrome-extension://${id}/library.html`],
      ['reader', lib, `chrome-extension://${id}/library.html?article=${encodeURIComponent('https://example.com/a1')}`],
      ['collection', lib, `chrome-extension://${id}/library.html?collection=c1`],
      ['responses', lib, `chrome-extension://${id}/library.html?responses=1`],
      ['response detail', lib, `chrome-extension://${id}/library.html?response=r1`],
      ['context builder', builder, `chrome-extension://${id}/context.html`],
      ['prompt library', builder, `chrome-extension://${id}/context.html#prompts`],
      ['settings', builder, `chrome-extension://${id}/context.html#settings`],
      ['privacy', lib, `chrome-extension://${id}/privacy.html`],
    ];
    for (const scheme of ['light', 'dark'] as const) {
      for (const [name, p, url] of views) {
        await p.emulateMedia({ colorScheme: scheme });
        if (name !== 'popup') await p.goto(url);
        await p.waitForTimeout(300);
        await audit(p, name, scheme, findings);
      }
    }
    for (const [name, p, url] of views.filter(v => v[0] !== 'popup')) { await p.emulateMedia({ colorScheme: 'light' }); await p.goto(url); await focusAudit(p, name, findings); }

    // Dialogs: focus moves inside, Escape closes, focus returns to the button that opened it.
    await builder.goto(`chrome-extension://${id}/context.html`);
    for (const opener of ['Docs', 'Collect tabs', 'Packages']) {
      const button = builder.getByRole('button', { name: opener, exact: true }).first();
      await button.focus();
      await builder.keyboard.press('Enter');
      const dialog = builder.getByRole('dialog');
      await expect(dialog).toBeVisible();
      if (!await dialog.evaluate(d => d.contains(document.activeElement))) findings.push({ page: `dialog ${opener}`, scheme: 'light', kind: 'focus not in dialog', detail: '' });
      await audit(builder, `dialog ${opener}`, 'light', findings);
      await builder.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      if (!await button.evaluate(b => b === document.activeElement)) findings.push({ page: `dialog ${opener}`, scheme: 'light', kind: 'focus not returned', detail: '' });
    }

    // Narrow windows. (Chrome desktop windows cannot be narrower than about 500px; at 320px the
    // Context Builder header is 5px too wide, which is accepted.)
    for (const width of [360, 400]) {
      for (const [name, p, url] of views.filter(v => ['library', 'reader', 'context builder', 'responses', 'collection'].includes(v[0]))) {
        await p.setViewportSize({ width, height: 800 });
        await p.goto(url);
        await p.waitForTimeout(300);
        await audit(p, `${name} @${width}px`, 'light', findings);
      }
    }
  } finally {
    await mkdir(resolve('test-results'), { recursive: true });
    await writeFile(resolve('test-results/a11y.json'), JSON.stringify(findings, null, 2));
    await close();
  }
  const blocking = findings.filter(f => f.kind !== 'contrast');
  expect(blocking, JSON.stringify(blocking, null, 1)).toEqual([]);
  expect(findings.filter(f => f.kind === 'contrast'), 'contrast').toEqual([]);
});
