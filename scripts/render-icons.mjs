// Run after changing the vector mark. Check in the PNGs so builds need no browser.
import { chromium } from 'playwright';
import { readFile, mkdir } from 'node:fs/promises';

const svg = await readFile('artwork/mark.svg', 'utf8');
await mkdir('public/icons', { recursive: true });
const browser = await chromium.launch({ channel: 'chromium' });
try {
  const page = await browser.newPage();
  await page.setContent('<style>body{margin:0}svg{display:block;width:100%;height:100vh}</style>' + svg);
  for (const size of [16, 20, 24, 32, 40, 48, 64, 128]) {
    await page.setViewportSize({ width: size, height: size });
    await page.screenshot({ path: 'public/icons/icon-' + size + '.png', omitBackground: true });
  }
} finally {
  await browser.close();
}
