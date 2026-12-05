import { describe, expect, it } from 'vitest';
import { getSettings, getWorkspace, listArticles, listCollections, listPackages, listPrompts } from '../src/storage';
import { emptyWorkspace } from '../src/workspace';

// A Local Reader 2.0 Phase 1–2 database: version 2 with articles, prompts, settings and drafts.
async function createVersion2Database() {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('local-reader', 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('articles', { keyPath: 'url' }).add({ url: 'https://example.com/v2', title: 'From v2', byline: '', content: '<p>Text</p>', text: 'Text', savedAt: 9,
        tags: [], state: 'unread', favorite: false, source: 'saved', notes: 'v2 note', annotations: [], deleted: false, published: '' });
      db.createObjectStore('prompts', { keyPath: 'id' }).add({ id: 'p', name: 'Kept prompt', body: 'Body', createdAt: 1, updatedAt: 1 });
      db.createObjectStore('settings', { keyPath: 'key' }).add({ key: 'ai', value: { preferredPlatform: 'claude' } });
      db.createObjectStore('drafts', { keyPath: 'id' }).add({ id: 'workspace', value: { sources: [], objective: 'Kept objective' }, updatedAt: 1 });
    };
    request.onsuccess = () => { request.result.close(); resolve(); };
    request.onerror = () => reject(request.error);
  });
}

describe('upgrade from the version 2 database', () => {
  it('adds collection and package stores and keeps articles, prompts, settings and the workspace', async () => {
    await createVersion2Database();
    expect(await listCollections()).toEqual([]);
    expect(await listPackages()).toEqual([]);
    const [kept] = await listArticles();
    expect(kept).toMatchObject({ title: 'From v2', notes: 'v2 note' });
    expect((await listPrompts()).map(p => p.name)).toEqual(['Kept prompt']);
    expect((await getSettings()).preferredPlatform).toBe('claude');
    expect((await getWorkspace(emptyWorkspace({ promptId: 'none', includeHighlights: true, includeNotes: true }))).objective).toBe('Kept objective');
    const version = await new Promise<number>(resolve => { const r = indexedDB.open('local-reader'); r.onsuccess = () => { resolve(r.result.version); r.result.close(); }; });
    expect(version).toBe(3);
  });
});
