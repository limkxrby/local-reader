import { normalizeUrl, validateArticle, type Article } from './model';
import { saveArticle } from './storage';

const RESTRICTED = 'This page cannot be read by extensions. Open an ordinary website article instead.';

// Runs the extractor in the tab the user invoked the extension on (activeTab grant).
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

export async function captureTab(tab: chrome.tabs.Tab): Promise<string> {
  const article = await extractTab(tab);
  await saveArticle(article);
  return article.url;
}

async function saveAndOpen(tab: chrome.tabs.Tab) {
  const library = new URL(chrome.runtime.getURL('library.html'));
  try {
    library.searchParams.set('article', await captureTab(tab));
  } catch (error) {
    const message = error instanceof Error ? error.message : 'The article could not be saved.';
    library.searchParams.set('error', `Could not save this page. ${message}`);
  }
  await chrome.tabs.create({ url: library.href });
}

const failure = (error: unknown, fallback: string) => {
  const message = error instanceof Error ? error.message : fallback;
  // Chrome reports script errors from the page as "Error: …" strings.
  return { error: message.replace(/^Uncaught Error: /, '') || fallback };
};

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  if (!message || typeof message !== 'object' || !('type' in message)) return;
  if (sender.id !== chrome.runtime.id) return;
  if (message.type !== 'capture-active-tab' && message.type !== 'extract-active-tab') return;
  const save = message.type === 'capture-active-tab';
  void (async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab) throw new Error('Open an article in a normal browser tab first.');
      sendResponse(save ? { url: await captureTab(tab) } : { article: await extractTab(tab) });
    } catch (error) {
      sendResponse(failure(error, save ? 'The article could not be saved.' : 'This page could not be read.'));
    }
  })();
  return true;
});
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'save', title: 'Save article to Local Reader', contexts: ['page'], documentUrlPatterns: ['http://*/*', 'https://*/*'] });
    chrome.contextMenus.create({ id: 'library', title: 'Open your library', contexts: ['action'] });
    chrome.contextMenus.create({ id: 'context', title: 'Open Context Builder', contexts: ['action'] });
  });
});
chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'save' && tab) void saveAndOpen(tab);
  if (info.menuItemId === 'library') void chrome.tabs.create({ url: chrome.runtime.getURL('library.html') });
  if (info.menuItemId === 'context') void chrome.tabs.create({ url: chrome.runtime.getURL('context.html') });
});
