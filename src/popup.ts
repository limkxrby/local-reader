import { isClassic, observeMode, setClassic } from './mode';
import { copyText, quickContext } from './ai';
import { htmlToMarkdown } from './markdown';
import { normalizeUrl, validateArticle, type Article } from './model';
import { PLATFORMS, platformTarget, type PlatformId } from './platforms';
import { getSettings, listArticles, saveDraft, updateSettings } from './storage';
import { formatNumber, formatTokens, textStats } from './tokens';

const $ = <T extends HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
const status = $<HTMLParagraphElement>('#status');
const pageTitle = $<HTMLHeadingElement>('#page-title');
const pageDomain = $<HTMLParagraphElement>('#page-domain');
const pageSection = $<HTMLElement>('.page');
const copy = $<HTMLButtonElement>('#copy');
const copyOpen = $<HTMLButtonElement>('#copy-open');
const platform = $<HTMLSelectElement>('#platform');
const preview = $<HTMLButtonElement>('#preview');
const save = $<HTMLButtonElement>('#save');
const recent = $<HTMLDivElement>('#recent');
const libraryUrl = chrome.runtime.getURL('library.html');
let currentUrl = '';
let extracted: Article | null = null;
let saved: Article | undefined;
let customName = '';
let customUrl = '';

function say(text: string, tone: '' | 'ok' | 'error' = '') {
  status.textContent = text;
  status.className = tone;
}

function open(path: string) {
  void chrome.tabs.create({ url: chrome.runtime.getURL(path) });
  window.close();
}

function recentTitle(article: Article) {
  const hostname = new URL(article.url).hostname.replace(/^www\./, '').toLocaleLowerCase();
  if (article.title.trim().toLocaleLowerCase() !== hostname) return article.title;
  const template = document.createElement('template');
  template.innerHTML = article.content;
  return template.content.querySelector('h1')?.textContent?.replace(/\s+/g, ' ').trim() || article.title;
}

// Fresh page text, plus the notes and highlights already saved for this URL.
function withSavedNotes(article: Article): Article {
  return saved ? validateArticle({ ...article, notes: saved.notes, annotations: saved.annotations, tags: saved.tags }) : article;
}

function renderPlatforms(selected: PlatformId) {
  platform.replaceChildren();
  for (const item of PLATFORMS) platform.append(new Option(item.name, item.id));
  const custom = platformTarget('custom', customName, customUrl);
  const option = new Option(custom ? custom.name : 'Custom (set up in Settings)', 'custom');
  option.disabled = !custom;
  platform.append(option);
  platform.value = selected === 'none' || (selected === 'custom' && !custom) ? 'chatgpt' : selected;
}

async function renderRecent() {
  const articles = (await listArticles()).filter(article => !article.deleted);
  saved = articles.find(article => article.url === currentUrl);
  recent.replaceChildren();
  for (const article of articles.slice(0, 3)) {
    const link = document.createElement('a');
    link.href = `${libraryUrl}?article=${encodeURIComponent(article.url)}`;
    const title = recentTitle(article);
    link.textContent = title;
    link.title = title;
    const domain = document.createElement('small');
    domain.textContent = new URL(article.url).hostname.replace(/^www\./, '');
    link.append(domain);
    link.addEventListener('click', event => { event.preventDefault(); open(`library.html?article=${encodeURIComponent(article.url)}`); });
    recent.append(link);
  }
  if (!recent.childElementCount) {
    const empty = document.createElement('p');
    empty.className = 'empty';
    empty.textContent = 'Nothing saved yet.';
    recent.append(empty);
  }
  save.textContent = saved ? 'Update saved copy' : 'Save article';
}

async function extract() {
  pageSection.setAttribute('aria-busy', 'true');
  say('Reading this page…');
  try {
    const result = await chrome.runtime.sendMessage({ type: 'extract-active-tab' }) as { article?: unknown; error?: string };
    if (!result?.article) throw new Error(result?.error || 'This page could not be read.');
    extracted = validateArticle(result.article);
    const stats = textStats(htmlToMarkdown(extracted.content));
    if (!stats.words) throw new Error('This page has no readable text.');
    pageTitle.textContent = extracted.title;
    say(`${formatNumber(stats.words)} words · ${formatTokens(stats.tokens)} · ${stats.minutes} min read`, 'ok');
    for (const button of [copy, copyOpen, preview, platform]) button.disabled = false;
  } catch (error) {
    extracted = null;
    say(error instanceof Error ? error.message : 'This page could not be read.', 'error');
  } finally { pageSection.setAttribute('aria-busy', 'false'); }
}

async function copyForAi(): Promise<number> {
  if (!extracted) throw new Error('This page has not been read yet.');
  const { text, tokens } = await quickContext(withSavedNotes(extracted));
  await copyText(text);
  return tokens;
}

copy.addEventListener('click', async () => {
  copy.disabled = true;
  try { say(`Copied ${formatTokens(await copyForAi())}. Paste it into your AI assistant.`, 'ok'); }
  catch (error) { say(error instanceof Error ? error.message : 'Could not copy this page.', 'error'); }
  finally { copy.disabled = false; }
});

copyOpen.addEventListener('click', async () => {
  const target = platformTarget(platform.value as PlatformId, customName, customUrl);
  if (!target) { say('Choose an AI assistant first.', 'error'); return; }
  copyOpen.disabled = true;
  try {
    await copyForAi();
    // Opens a normal tab. Local Reader does not touch the assistant's page; the user pastes.
    await chrome.tabs.create({ url: target.url });
    window.close();
  } catch (error) {
    say(error instanceof Error ? error.message : 'Could not copy this page.', 'error');
    copyOpen.disabled = false;
  }
});

platform.addEventListener('change', () => { void updateSettings({ preferredPlatform: platform.value as PlatformId }); });

preview.addEventListener('click', async () => {
  if (!extracted) return;
  try { await saveDraft(withSavedNotes(extracted)); open('context.html?source=draft'); }
  catch { say('Could not open the preview. Try again.', 'error'); }
});

save.addEventListener('click', async () => {
  save.disabled = true;
  say('Saving this page…');
  try {
    const result = await chrome.runtime.sendMessage({ type: 'capture-active-tab' }) as { url?: string; error?: string };
    if (!result?.url) throw new Error(result?.error || 'Could not save this page.');
    await renderRecent();
    say('Saved for offline reading.', 'ok');
  } catch (error) {
    say(error instanceof Error ? error.message : 'Could not save this page.', 'error');
  } finally { save.disabled = false; }
});

$('#library').addEventListener('click', () => open('library.html'));
$('#collect').addEventListener('click', () => open('context.html?collect=1'));
$('#builder').addEventListener('click', () => open('context.html'));
$('#prompts').addEventListener('click', () => open('context.html#prompts'));

async function initialize() {
  const settings = isClassic() ? null : await getSettings().catch(() => null);
  customName = settings?.customPlatformName ?? '';
  customUrl = settings?.customPlatformUrl ?? '';
  renderPlatforms(settings?.preferredPlatform ?? 'chatgpt');
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  try {
    currentUrl = normalizeUrl(tab?.url || '');
    pageTitle.textContent = tab?.title || 'This page';
    pageDomain.textContent = new URL(currentUrl).hostname.replace(/^www\./, '');
    save.disabled = false;
  } catch {
    pageTitle.textContent = 'No article on this page';
    say(isClassic() ? 'Open a regular website tab to save a page.' : 'Open a regular website tab to copy or save a page.');
    pageSection.setAttribute('aria-busy', 'false');
  }
  try { await renderRecent(); }
  catch { say('Your library could not be opened. Try again.', 'error'); save.disabled = true; }
  if (currentUrl && isClassic()) {
    pageTitle.textContent = saved?.title || tab?.title || 'This page';
    say(saved?.text ? 'Saved for offline reading.' : 'Save a copy for offline reading.');
    pageSection.setAttribute('aria-busy', 'false');
  } else if (currentUrl) await extract();
}

const mode = $<HTMLSelectElement>('#mode');
mode.value = isClassic() ? 'classic' : 'research';
document.body.classList.toggle('classic', isClassic());
save.classList.toggle('primary', isClassic());
mode.onchange = () => setClassic(mode.value === 'classic');
observeMode(() => location.reload());
void initialize();
