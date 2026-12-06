import { describe, expect, it } from 'vitest';
import { deletePrompt, getDraft, getSettings, listArticles, listPrompts, restoreBackup, saveDraft, savePrompt, updateSettings } from '../src/storage';
import { validateArticle } from '../src/model';
import { DEFAULT_SETTINGS } from '../src/prompts';

// A 1.x database: version 1, articles store only, record without the 2.0 "published" field.
async function createVersion1Database() {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('local-reader', 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore('articles', { keyPath: 'url' });
      store.add({ url: 'https://example.com/old', title: 'Old article', byline: 'Writer', content: '<p>Kept text</p>', text: 'Kept text', savedAt: 5,
        tags: ['kept'], state: 'read', favorite: true, source: 'saved', notes: 'Old note', annotations: [{ id: 'h', quote: 'Kept', prefix: '', suffix: ' text', note: 'n', createdAt: 5 }], deleted: false });
    };
    request.onsuccess = () => { request.result.close(); resolve(); };
    request.onerror = () => reject(request.error);
  });
}

describe('upgrade from Local Reader 1.x storage', () => {
  it('keeps every existing article, note and highlight when the database is upgraded', async () => {
    await createVersion1Database();
    const [old] = await listArticles();
    expect(old).toMatchObject({ title: 'Old article', notes: 'Old note', tags: ['kept'], favorite: true, state: 'read', published: '' });
    expect(old.annotations).toHaveLength(1);
    const version = await new Promise<number>(resolve => { const r = indexedDB.open('local-reader'); r.onsuccess = () => { resolve(r.result.version); r.result.close(); }; });
    expect(version).toBe(4);
  });

  it('stores settings, prompts and drafts locally', async () => {
    expect(await getSettings()).toEqual(DEFAULT_SETTINGS);
    await updateSettings({ preferredPlatform: 'gemini', favoritePromptIds: ['p1'], defaultPromptId: 'p1' });
    await savePrompt({ id: 'p1', name: 'Mine', body: 'Do it', createdAt: 1, updatedAt: 1 });
    expect(await listPrompts()).toHaveLength(1);
    await deletePrompt('p1');
    expect(await listPrompts()).toHaveLength(0);
    const settings = await getSettings();
    expect(settings.preferredPlatform).toBe('gemini');
    expect(settings.favoritePromptIds).toEqual([]);
    expect(settings.defaultPromptId).toBe('none');
    expect(await getDraft()).toBeNull();
    await saveDraft(validateArticle({ url: 'https://example.com/draft', title: 'Draft', byline: '', content: '<p>D</p>', text: 'D', savedAt: 1 }));
    expect((await getDraft())?.article.title).toBe('Draft');
    expect((await listArticles()).some(a => a.url.endsWith('/draft'))).toBe(false);
  });

  it('restores backups atomically: a bad record leaves articles, prompts and settings unchanged', async () => {
    const article = { url: 'https://example.com/new', title: 'New', byline: '', content: '<p>N</p>', text: 'N', savedAt: 1 };
    const before = (await listArticles()).length;
    await expect(restoreBackup({ articles: [validateArticle(article)], prompts: [{ id: 'ok', name: 'OK', body: 'B', createdAt: 1, updatedAt: 1 }, { id: '', name: '', body: '', createdAt: 1, updatedAt: 1 }], settings: null })).rejects.toThrow();
    expect((await listArticles()).length).toBe(before);
    expect(await listPrompts()).toHaveLength(0);
    const result = await restoreBackup({ articles: [validateArticle(article), validateArticle({ ...article, url: 'https://example.com/old', title: 'Older copy' })],
      prompts: [{ id: 'ok', name: 'OK', body: 'B', createdAt: 1, updatedAt: 1 }], settings: { ...DEFAULT_SETTINGS, preferredPlatform: 'grok' } });
    expect(result).toEqual({ articles: 1, prompts: 1, collections: 0, packages: 0, responses: 0 });
    expect((await listArticles()).find(a => a.url === 'https://example.com/old')?.title).toBe('Old article');
    // Existing settings win over the backup's settings.
    expect((await getSettings()).preferredPlatform).toBe('gemini');
  });
});
