import { openDB } from 'idb';
import { validateArticle, type Article, type ArticleInput, type BackupContents } from './model';
import { validatePrompt, validateSettings, type AiSettings, type PromptTemplate } from './prompts';
import { validateWorkspace, type Workspace } from './workspace';

// Version 2 (Local Reader 2.0) only adds stores; the articles store is never touched.
const db = () => openDB('local-reader', 2, {
  upgrade(database, oldVersion) {
    if (oldVersion < 1) database.createObjectStore('articles', { keyPath: 'url' });
    if (oldVersion < 2) {
      database.createObjectStore('prompts', { keyPath: 'id' });
      database.createObjectStore('settings', { keyPath: 'key' });
      database.createObjectStore('drafts', { keyPath: 'id' });
    }
  },
});

export async function getSettings(): Promise<AiSettings> {
  const database = await db();
  try { return validateSettings((await database.get('settings', 'ai'))?.value); }
  finally { database.close(); }
}

export async function updateSettings(change: Partial<AiSettings>): Promise<AiSettings> {
  const database = await db();
  try {
    const tx = database.transaction('settings', 'readwrite');
    const next = validateSettings({ ...validateSettings((await tx.store.get('ai'))?.value), ...change });
    await tx.store.put({ key: 'ai', value: next });
    await tx.done;
    return next;
  } finally { database.close(); }
}

export async function listPrompts(): Promise<PromptTemplate[]> {
  const database = await db();
  try {
    const prompts: PromptTemplate[] = [];
    for (const value of await database.getAll('prompts')) { try { prompts.push(validatePrompt(value)); } catch { /* skip a damaged record */ } }
    return prompts;
  } finally { database.close(); }
}

export async function savePrompt(value: PromptTemplate): Promise<void> {
  const prompt = validatePrompt(value);
  const database = await db();
  try { await database.put('prompts', prompt); } finally { database.close(); }
}

export async function deletePrompt(id: string): Promise<void> {
  const database = await db();
  try {
    const tx = database.transaction(['prompts', 'settings'], 'readwrite');
    await tx.objectStore('prompts').delete(id);
    const settings = tx.objectStore('settings');
    const current = validateSettings((await settings.get('ai'))?.value);
    await settings.put({ key: 'ai', value: { ...current, favoritePromptIds: current.favoritePromptIds.filter(f => f !== id), defaultPromptId: current.defaultPromptId === id ? 'none' : current.defaultPromptId } });
    await tx.done;
  } finally { database.close(); }
}

// A single pending page extraction handed from the popup to the Context Builder.
// It is overwritten by the next extraction and is never part of the library.
export async function saveDraft(article: Article): Promise<void> {
  const value = validateArticle(article);
  const database = await db();
  try { await database.put('drafts', { id: 'current', article: value, createdAt: Date.now() }); }
  finally { database.close(); }
}

export async function getDraft(): Promise<{ article: Article; createdAt: number } | null> {
  const database = await db();
  try {
    const record = await database.get('drafts', 'current');
    if (!record) return null;
    try { return { article: validateArticle(record.article), createdAt: Number(record.createdAt) || Date.now() }; }
    catch { return null; }
  } finally { database.close(); }
}

export async function clearDraft(): Promise<void> {
  const database = await db();
  try { await database.delete('drafts', 'current'); } finally { database.close(); }
}

// The Context Builder's working set of sources. Kept on this device until the user
// clears it; it is not part of the library or of backups.
export async function getWorkspace(fallback: Workspace): Promise<Workspace> {
  const database = await db();
  try { return validateWorkspace((await database.get('drafts', 'workspace'))?.value, fallback); }
  finally { database.close(); }
}

export async function saveWorkspace(workspace: Workspace): Promise<void> {
  const database = await db();
  try { await database.put('drafts', { id: 'workspace', value: workspace, updatedAt: Date.now() }); }
  finally { database.close(); }
}

// One transaction across all stores: a failed restore changes nothing.
// Existing articles and prompts always win; settings are restored only when none exist.
export async function restoreBackup(contents: BackupContents): Promise<{ articles: number; prompts: number }> {
  const articles = contents.articles.map(validateArticle);
  const prompts = contents.prompts.map(validatePrompt);
  const settings = contents.settings ? validateSettings(contents.settings) : null;
  const database = await db();
  try {
    const tx = database.transaction(['articles', 'prompts', 'settings'], 'readwrite');
    const result = { articles: 0, prompts: 0 };
    for (const article of articles) {
      if (!(await tx.objectStore('articles').getKey(article.url))) { await tx.objectStore('articles').add(article); result.articles++; }
    }
    for (const prompt of prompts) {
      if (!(await tx.objectStore('prompts').getKey(prompt.id))) { await tx.objectStore('prompts').add(prompt); result.prompts++; }
    }
    if (settings && !(await tx.objectStore('settings').getKey('ai'))) await tx.objectStore('settings').add({ key: 'ai', value: settings });
    await tx.done;
    return result;
  } finally { database.close(); }
}

export async function listArticles(): Promise<Article[]> {
  const database = await db();
  try { return (await database.getAll('articles')).map(validateArticle).sort((a, b) => b.savedAt - a.savedAt); }
  finally { database.close(); }
}

// Re-read inside the write transaction so a completed capture in another tab wins.
export async function saveDownloadedContent(url: string, value: Article): Promise<void> {
  const extracted = validateArticle(value);
  const database = await db();
  try {
    const tx = database.transaction('articles', 'readwrite');
    const current = await tx.store.get(url);
    if (current && !current.text && !current.deleted) {
      await tx.store.put(validateArticle({ ...current, content: extracted.content, text: extracted.text, byline: extracted.byline }));
    }
    await tx.done;
  } finally { database.close(); }
}

export async function saveArticle(value: ArticleInput): Promise<void> {
  const article = validateArticle(value);
  const database = await db();
  try {
    const tx = database.transaction('articles', 'readwrite');
    const current = await tx.store.get(article.url);
    await tx.store.put(current ? validateArticle({ ...article, published: article.published || current.published || '', tags: current.tags, state: current.state, favorite: current.favorite, source: current.source, savedAt: current.savedAt, notes: current.notes, annotations: current.annotations, deleted: false }) : article);
    await tx.done;
  }
  finally { database.close(); }
}

export async function updateArticle(url: string, change: (current: Article) => Article): Promise<void> {
  const database = await db();
  try {
    const tx = database.transaction('articles', 'readwrite');
    const current = await tx.store.get(url);
    if (!current) throw new Error('Article no longer exists.');
    const updated = validateArticle(change(validateArticle(current)));
    if (updated.url !== url) throw new Error('Article URL cannot change.');
    await tx.store.put(updated);
    await tx.done;
  } finally { database.close(); }
}

// One transaction: a failed restore cannot leave a partially imported library.
// Existing URLs always win, so restoring an old backup cannot erase a newer save.
export async function restoreArticles(values: ArticleInput[]): Promise<number> {
  const articles = values.map(validateArticle);
  const database = await db();
  try {
    const transaction = database.transaction('articles', 'readwrite');
    let added = 0;
    for (const article of articles) {
      if (!(await transaction.store.getKey(article.url))) {
        await transaction.store.add(article);
        added++;
      }
    }
    await transaction.done;
    return added;
  } finally { database.close(); }
}

export async function importBookmarks(values: Article[]): Promise<number> {
  const articles = values.map(validateArticle);
  const database = await db();
  try {
    const transaction = database.transaction('articles', 'readwrite');
    let added = 0;
    for (const article of articles) {
      if (!(await transaction.store.getKey(article.url))) { await transaction.store.add(article); added++; }
    }
    await transaction.done;
    return added;
  } finally { database.close(); }
}
