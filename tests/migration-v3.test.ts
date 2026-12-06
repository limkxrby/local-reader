import { describe, expect, it } from 'vitest';
import { getSettings, getWorkspace, listArticles, listCollections, listPackages, listPrompts, listResponses } from '../src/storage';
import { emptyWorkspace } from '../src/workspace';

// A Local Reader 2.0 Phase 3 database: version 3 with every store holding data.
async function createVersion3Database() {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('local-reader', 3);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore('articles', { keyPath: 'url' }).add({ url: 'https://example.com/v3', title: 'From v3', byline: 'Dana', content: '<p>Text</p>', text: 'Text', savedAt: 9,
        tags: ['kept'], state: 'read', favorite: true, source: 'saved', notes: 'v3 note', published: '2025-01-01',
        annotations: [{ id: 'h1', quote: 'Text', prefix: '', suffix: '', note: 'highlight note', createdAt: 3 }], deleted: false });
      db.createObjectStore('prompts', { keyPath: 'id' }).add({ id: 'p', name: 'Kept prompt', body: 'Body', createdAt: 1, updatedAt: 1 });
      db.createObjectStore('settings', { keyPath: 'key' }).add({ key: 'ai', value: { preferredPlatform: 'gemini' } });
      db.createObjectStore('drafts', { keyPath: 'id' }).add({ id: 'workspace', value: { sources: [], objective: 'Kept objective', budget: 8000 }, updatedAt: 1 });
      db.createObjectStore('collections', { keyPath: 'id' }).add({ id: 'c1', name: 'Kept collection', description: 'd', articleUrls: ['https://example.com/v3'], createdAt: 1, updatedAt: 2, archived: false });
      db.createObjectStore('packages', { keyPath: 'id' }).add({ id: 'k1', name: 'Kept package', collectionId: 'c1', storage: 'live', createdAt: 1, updatedAt: 2,
        settings: { objective: 'o', promptId: 'none', customInstructions: '', includeHighlights: true, includeNotes: true, budget: 0, optimize: { enabled: false } },
        sources: [{ kind: 'reference', url: 'https://example.com/v3', title: 'From v3', included: true, mode: 'full', selected: [], selectedKeys: [], fingerprint: 'x' }] });
    };
    request.onsuccess = () => { request.result.close(); resolve(); };
    request.onerror = () => reject(request.error);
  });
}

describe('upgrade from the version 3 database', () => {
  it('adds the AI response store and keeps every earlier record', async () => {
    await createVersion3Database();
    expect(await listResponses()).toEqual([]);
    const [article] = await listArticles();
    expect(article).toMatchObject({ title: 'From v3', notes: 'v3 note', tags: ['kept'], state: 'read', favorite: true, published: '2025-01-01' });
    expect(article.annotations).toEqual([{ id: 'h1', quote: 'Text', prefix: '', suffix: '', note: 'highlight note', createdAt: 3 }]);
    expect((await listCollections()).map(c => [c.name, c.articleUrls])).toEqual([['Kept collection', ['https://example.com/v3']]]);
    const [pkg] = await listPackages();
    expect(pkg).toMatchObject({ name: 'Kept package', collectionId: 'c1' });
    // Packages saved before Phase 4 have no export format and open as Markdown.
    expect(pkg.settings.format).toBe('markdown');
    expect((await listPrompts()).map(p => p.name)).toEqual(['Kept prompt']);
    expect((await getSettings()).preferredPlatform).toBe('gemini');
    const ws = await getWorkspace(emptyWorkspace({ promptId: 'none', includeHighlights: true, includeNotes: true }));
    expect(ws).toMatchObject({ objective: 'Kept objective', budget: 8000, format: 'markdown' });
    expect(ws.redact.enabled).toBe(false);
    const version = await new Promise<number>(resolve => { const r = indexedDB.open('local-reader'); r.onsuccess = () => { resolve(r.result.version); r.result.close(); }; });
    expect(version).toBe(4);
  });
});
