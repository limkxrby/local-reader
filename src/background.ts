import { saveArticle } from './storage';
import { extractTab } from './tabs';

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
  if (message.type === 'mode-menu' && 'classic' in message && typeof message.classic === 'boolean') {
    chrome.contextMenus.update('context', { visible: !message.classic }, () => {
      // The menu may still be registering just after installation.
      sendResponse(!chrome.runtime.lastError);
    });
    return true;
  }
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
