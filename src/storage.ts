import { openDB } from 'idb';
import { validateArticle, type Article, type ArticleInput, type BackupContents } from './model';
import { validatePrompt, validateSettings, type AiSettings, type PromptTemplate } from './prompts';
import { validateWorkspace, type Workspace } from './workspace';
import { MAX_COLLECTIONS, validateCollection, validatePackage, type Collection, type ContextPackage } from './collections';
import { MAX_RESPONSES, validateResponse, type AiResponse } from './responses';

// Versions 2–4 (Local Reader 2.0) only add stores; the articles store is never touched.
// Every connection opens through here so the stores are always created first.
const db = (blocking?: () => void) => openDB('local-reader', 4, {
  ...(blocking ? { blocking } : {}),
  upgrade(database, oldVersion) {
    if (oldVersion < 1) database.createObjectStore('articles', { keyPath: 'url' });
    if (oldVersion < 2) {
      database.createObjectStore('prompts', { keyPath: 'id' });
      database.createObjectStore('settings', { keyPath: 'key' });
      database.createObjectStore('drafts', { keyPath: 'id' });
    }
    if (oldVersion < 3) {
      database.createObjectStore('collections', { keyPath: 'id' });
      database.createObjectStore('packages', { keyPath: 'id' });
    }
    if (oldVersion < 4) database.createObjectStore('responses', { keyPath: 'id' });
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

// A connection the Context Builder keeps open, so a change still waiting to be saved can
// be written synchronously while the page is closing. It closes itself if a newer
// version of Local Reader needs to upgrade the database.
export async function openWorkspaceWriter(): Promise<{ save: (workspace: Workspace) => void; close: () => void }> {
  let closed = false;
  const database = await db(() => { closed = true; database.close(); });
  return {
    save(workspace) {
      if (closed) return;
      try {
        // Committed explicitly: the page may be gone before an implicit commit.
        const tx = database.transaction('drafts', 'readwrite');
        void tx.store.put({ id: 'workspace', value: workspace, updatedAt: Date.now() }).catch(() => undefined);
        tx.commit();
        tx.done.catch(() => undefined);
      } catch { /* the database is closing */ }
    },
    close() { closed = true; database.close(); },
  };
}

// ---------- Collections ----------

export async function listCollections(): Promise<Collection[]> {
  const database = await db();
  try {
    const items: Collection[] = [];
    for (const value of await database.getAll('collections')) { try { items.push(validateCollection(value)); } catch { /* skip a damaged record */ } }
    return items.sort((x, y) => x.name.localeCompare(y.name));
  } finally { database.close(); }
}

export async function createCollection(value: Collection): Promise<void> {
  const collection = validateCollection(value);
  const database = await db();
  try {
    const tx = database.transaction('collections', 'readwrite');
    if (await tx.store.count() >= MAX_COLLECTIONS) throw new Error(`You can keep up to ${MAX_COLLECTIONS} collections.`);
    // Awaited together so a failed add (which aborts the transaction) is not left unhandled.
    await Promise.all([tx.store.add(collection), tx.done]);
  } finally { database.close(); }
}

// Read and written in one transaction so changes made in another tab are not lost.
export async function updateCollection(id: string, change: (current: Collection) => Collection): Promise<Collection> {
  const database = await db();
  try {
    const tx = database.transaction('collections', 'readwrite');
    const current = await tx.store.get(id);
    if (!current) throw new Error('This collection no longer exists.');
    const next = validateCollection({ ...change(validateCollection(current)), id, updatedAt: Date.now() });
    await tx.store.put(next);
    await tx.done;
    return next;
  } finally { database.close(); }
}

// Deleting a collection keeps its articles, saved packages and AI responses; those are unlinked.
export async function deleteCollection(id: string): Promise<void> {
  const database = await db();
  try {
    const tx = database.transaction(['collections', 'packages', 'responses'], 'readwrite');
    await tx.objectStore('collections').delete(id);
    for (const name of ['packages', 'responses'] as const) {
      const store = tx.objectStore(name);
      for (const value of await store.getAll()) {
        if (value?.collectionId === id) await store.put({ ...value, collectionId: '' });
      }
    }
    await tx.done;
  } finally { database.close(); }
}

// ---------- Context packages ----------

export async function listPackages(): Promise<ContextPackage[]> {
  const database = await db();
  try {
    const items: ContextPackage[] = [];
    for (const value of await database.getAll('packages')) { try { items.push(validatePackage(value)); } catch { /* skip a damaged record */ } }
    return items.sort((x, y) => y.updatedAt - x.updatedAt);
  } finally { database.close(); }
}

export async function savePackage(value: ContextPackage): Promise<void> {
  const pkg = validatePackage(value);
  const database = await db();
  try { await database.put('packages', pkg); } finally { database.close(); }
}

export async function deletePackage(id: string): Promise<void> {
  const database = await db();
  try { await database.delete('packages', id); } finally { database.close(); }
}

// ---------- AI responses ----------

export async function listResponses(): Promise<AiResponse[]> {
  const database = await db();
  try {
    const items: AiResponse[] = [];
    for (const value of await database.getAll('responses')) { try { items.push(validateResponse(value)); } catch { /* skip a damaged record */ } }
    return items.sort((x, y) => y.respondedAt - x.respondedAt);
  } finally { database.close(); }
}

// Adds several responses in one transaction: all of them are stored, or none.
export async function addResponses(values: AiResponse[]): Promise<void> {
  const responses = values.map(validateResponse);
  const database = await db();
  try {
    const tx = database.transaction('responses', 'readwrite');
    if (await tx.store.count() + responses.length > MAX_RESPONSES) {
      tx.done.catch(() => undefined);
      tx.abort();
      throw new Error(`You can keep up to ${MAX_RESPONSES} AI responses.`);
    }
    await Promise.all([...responses.map(r => tx.store.add(r)), tx.done]);
  } finally { database.close(); }
}

export async function updateResponse(id: string, change: (current: AiResponse) => AiResponse): Promise<AiResponse> {
  const database = await db();
  try {
    const tx = database.transaction('responses', 'readwrite');
    const current = await tx.store.get(id);
    if (!current) throw new Error('This response no longer exists.');
    const next = validateResponse({ ...change(validateResponse(current)), id, updatedAt: Date.now() });
    await tx.store.put(next);
    await tx.done;
    return next;
  } finally { database.close(); }
}

export async function deleteResponse(id: string): Promise<void> {
  const database = await db();
  try { await database.delete('responses', id); } finally { database.close(); }
}

// Saved articles chosen in the library, handed to the Context Builder once.
export async function saveHandoff(urls: string[]): Promise<void> {
  const database = await db();
  try { await database.put('drafts', { id: 'handoff', urls: urls.slice(0, 50), createdAt: Date.now() }); }
  finally { database.close(); }
}

export async function takeHandoff(): Promise<string[]> {
  const database = await db();
  try {
    const tx = database.transaction('drafts', 'readwrite');
    const record = await tx.store.get('handoff');
    await tx.store.delete('handoff');
    await tx.done;
    return Array.isArray(record?.urls) ? record.urls.filter((u: unknown): u is string => typeof u === 'string') : [];
  } finally { database.close(); }
}

// One transaction across all stores: a failed restore changes nothing.
// Existing records always win; settings are restored only when none exist.
export async function restoreBackup(contents: BackupContents & { collections?: Collection[]; packages?: ContextPackage[]; responses?: AiResponse[] }): Promise<{ articles: number; prompts: number; collections: number; packages: number; responses: number }> {
  const articles = contents.articles.map(validateArticle);
  const prompts = contents.prompts.map(validatePrompt);
  const collections = (contents.collections ?? []).map(validateCollection);
  const packages = (contents.packages ?? []).map(validatePackage);
  const responses = (contents.responses ?? []).map(validateResponse);
  const settings = contents.settings ? validateSettings(contents.settings) : null;
  const database = await db();
  try {
    const tx = database.transaction(['articles', 'prompts', 'settings', 'collections', 'packages', 'responses'], 'readwrite');
    const result = { articles: 0, prompts: 0, collections: 0, packages: 0, responses: 0 };
    const addNew = async (store: 'articles' | 'prompts' | 'collections' | 'packages' | 'responses', key: string, value: unknown) => {
      if (await tx.objectStore(store).getKey(key)) return;
      await tx.objectStore(store).add(value as never);
      result[store]++;
    };
    for (const article of articles) await addNew('articles', article.url, article);
    for (const prompt of prompts) await addNew('prompts', prompt.id, prompt);
    for (const collection of collections) await addNew('collections', collection.id, collection);
    for (const pkg of packages) await addNew('packages', pkg.id, pkg);
    for (const response of responses) await addNew('responses', response.id, response);
    const limit = await tx.objectStore('collections').count() > MAX_COLLECTIONS ? `${MAX_COLLECTIONS} collections`
      : await tx.objectStore('responses').count() > MAX_RESPONSES ? `${MAX_RESPONSES} AI responses` : '';
    if (limit) {
      // Abort explicitly: throwing alone would let the requests already made commit.
      tx.done.catch(() => undefined);
      tx.abort();
      throw new Error(`Restoring would exceed ${limit}. Nothing was changed.`);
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
