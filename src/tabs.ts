import type { ContextSource } from './context';
import { normalizeUrl, validateArticle, type Article } from './model';
import { fetchPdf, pdfToSource } from './pdf';

const RESTRICTED = 'This page cannot be read by extensions. Open an ordinary website article instead.';

// Runs the extractor in a tab. From the toolbar this relies on the activeTab grant;
// from tab collection it relies on site access the user granted for that click.
// Nothing is saved or sent anywhere.
export async function extractTab(tab: chrome.tabs.Tab): Promise<Article> {
  if (tab.id === undefined || !tab.url) throw new Error('Open an article in a normal browser tab first.');
  let expectedUrl: string;
  try { expectedUrl = normalizeUrl(tab.url); } catch { throw new Error(RESTRICTED); }
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['extractor.js'] });
  } catch { throw new Error(RESTRICTED); }
  const [result] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => {
    if (!globalThis.localReaderExtract) throw new Error('The article extractor could not start.');
    return globalThis.localReaderExtract();
  } });
  if (!result || result.result === undefined || result.result === null) throw new Error('No readable article found on this page.');
  const article = validateArticle(result.result);
  if (article.url !== expectedUrl) throw new Error('The page changed while reading it. Please try again.');
  return article;
}

// ---------- Tab collection ----------

export const MAX_COLLECT = 25;
export const COLLECT_CONCURRENCY = 2;

export interface TabCandidate {
  tabId: number;
  windowId: number;
  title: string;
  url: string;       // empty when the address is not available
  domain: string;
  reason: string;    // why the tab cannot be collected; empty when it can
  duplicateOf?: number;
}

const STORE_HOSTS = /^(chromewebstore\.google\.com|microsoftedge\.microsoft\.com)$/;

export function tabEligibility(url: string | undefined, discarded = false): string {
  if (!url) return 'Address not available.';
  let parsed: URL;
  try { parsed = new URL(url); } catch { return 'Address not available.'; }
  if (!['http:', 'https:'].includes(parsed.protocol)) return 'Browser and extension pages cannot be read.';
  if (STORE_HOSTS.test(parsed.hostname) || (parsed.hostname === 'chrome.google.com' && parsed.pathname.startsWith('/webstore'))) return 'Extension stores cannot be read.';
  if (parsed.username || parsed.password) return 'Addresses with sign-in details are not supported.';
  if (discarded) return 'Unloaded to save memory. Open the tab, then refresh this list.';
  return '';
}

export const isPdfUrl = (url: string) => { try { return /\.pdf$/i.test(new URL(url).pathname); } catch { return false; } };

export const sitePattern = (url: string) => { const u = new URL(url); return `${u.protocol}//${u.hostname}/*`; };
export const tabDomain = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

// Listing titles and addresses of open tabs needs the optional "tabs" permission,
// which the user grants from the Collect tabs panel and can remove in Settings.
export const hasTabAccess = () => chrome.permissions.contains({ permissions: ['tabs'] });
export const requestTabAccess = () => chrome.permissions.request({ permissions: ['tabs'] });
export const removeTabAccess = () => chrome.permissions.remove({ permissions: ['tabs'] });

export function describeTabs(tabs: chrome.tabs.Tab[], excludeTabId?: number): TabCandidate[] {
  const first = new Map<string, number>();
  const list: TabCandidate[] = [];
  for (const tab of tabs) {
    if (tab.id === undefined || tab.id === excludeTabId) continue;
    const url = tab.url || tab.pendingUrl || '';
    const candidate: TabCandidate = { tabId: tab.id, windowId: tab.windowId, title: (tab.title || url || 'Untitled tab').slice(0, 500), url, domain: tabDomain(url), reason: tabEligibility(url, tab.discarded) };
    if (!candidate.reason) {
      const key = normalizeUrl(url);
      const earlier = first.get(key);
      if (earlier !== undefined) candidate.duplicateOf = earlier;
      else first.set(key, tab.id);
    }
    list.push(candidate);
  }
  return list;
}

export async function listTabs(allWindows: boolean): Promise<TabCandidate[]> {
  const own = await chrome.tabs.getCurrent().catch(() => undefined);
  const tabs = await chrome.tabs.query(allWindows ? {} : { currentWindow: true });
  return describeTabs(tabs, own?.id);
}

// Patterns the extension can already read, so only access added for this collection is removed afterwards.
export async function alreadyGranted(patterns: string[]): Promise<Set<string>> {
  const granted = new Set<string>();
  await Promise.all(patterns.map(async pattern => {
    if (await chrome.permissions.contains({ origins: [pattern] }).catch(() => false)) granted.add(pattern);
  }));
  return granted;
}

async function isPdfDocument(tabId: number): Promise<boolean> {
  try {
    const [result] = await chrome.scripting.executeScript({ target: { tabId }, func: () => document.contentType });
    return result?.result === 'application/pdf';
  } catch { return false; }
}

export type Collected ={ kind: 'article'; article: Article } | { kind: 'pdf'; source: ContextSource };

export async function collectTab(tabId: number): Promise<Collected> {
  let tab: chrome.tabs.Tab;
  try { tab = await chrome.tabs.get(tabId); } catch { throw new Error('This tab has been closed.'); }
  const reason = tabEligibility(tab.url, tab.discarded);
  if (reason) throw new Error(reason);
  if (!await chrome.permissions.contains({ origins: [sitePattern(tab.url!)] })) throw new Error('Site access was not granted. Choose Retry to allow it.');
  // A PDF is downloaded again without cookies and read with pdf.js; web pages use the extractor.
  // Many sites serve PDFs from addresses without ".pdf" (arXiv, journals), so the tab's
  // document type is checked too.
  if (isPdfUrl(tab.url!) || await isPdfDocument(tab.id!)) {
    const url = normalizeUrl(tab.url!);
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'document.pdf');
    return { kind: 'pdf', source: await pdfToSource(await fetchPdf(url), { url, name }) };
  }
  return { kind: 'article', article: await extractTab(tab) };
}

// Runs at most `limit` jobs at once so many large tabs do not exhaust memory.
export async function runLimited<T>(items: T[], limit: number, job: (item: T) => Promise<void>, stopped: () => boolean): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length && !stopped()) await job(items[next++]);
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}
