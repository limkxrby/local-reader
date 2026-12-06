import { describe, expect, it } from 'vitest';
import { MAX_COLLECTIONS, newCollection, packageFromWorkspace, resolvePackage, validateCollection, validatePackage, workspaceFromPackage, type ContextPackage } from '../src/collections';
import { parseFullBackup } from '../src/backup';
import { sourceFromArticle } from '../src/context';
import { makeBackup, validateArticle, type Article } from '../src/model';
import { blocksOf, emptyWorkspace, newSource, type Workspace } from '../src/workspace';
import { createCollection, deleteCollection, listArticles, listCollections, listPackages, restoreBackup, saveHandoff, savePackage, takeHandoff, updateCollection } from '../src/storage';

const article = (url: string, paragraphs: string[], extra: Partial<Article> = {}) => validateArticle({
  url, title: `Title ${url.slice(-1)}`, byline: 'Writer', content: paragraphs.map(p => `<p>${p}</p>`).join(''), text: paragraphs.join(' '), savedAt: 1, ...extra,
});
const collection = (id: string, name: string, urls: string[] = []) => validateCollection({ id, name, description: '', articleUrls: urls, createdAt: 1, updatedAt: 1, archived: false });
const workspace = (sources: Workspace['sources']): Workspace => ({ ...emptyWorkspace({ promptId: 'none', includeHighlights: true, includeNotes: true }), sources, objective: 'Compare plans', budget: 8000 });

describe('collections', () => {
  it('validates names, addresses and defaults', () => {
    const c = validateCollection({ id: 'c1', name: '  Market Research ', articleUrls: ['https://a.test/1', 'https://a.test/1', 'https://a.test/2'], createdAt: 1, updatedAt: 2 });
    expect(c).toEqual({ id: 'c1', name: 'Market Research', description: '', articleUrls: ['https://a.test/1', 'https://a.test/2'], createdAt: 1, updatedAt: 2, archived: false });
    expect(() => validateCollection({ ...c, name: '  ' })).toThrow(/name/);
    expect(() => validateCollection({ ...c, articleUrls: ['javascript:alert(1)'] })).toThrow();
    expect(() => validateCollection({ ...c, articleUrls: ['https://user:pass@a.test/'] })).toThrow();
    expect(() => validateCollection({ ...c, description: 'x'.repeat(2001) })).toThrow(/description/);
    expect(() => validateCollection({ ...c, archived: 'yes' })).toThrow();
    expect(newCollection('AI and Automation')).toMatchObject({ name: 'AI and Automation', articleUrls: [], archived: false });
  });
});

describe('context packages', () => {
  const a = article('https://example.com/a', ['Alpha one.', 'Beta two.', 'Gamma three.'], { notes: 'A note' });
  const b = article('https://example.com/b', ['Bravo text.']);
  const library = [a, b];

  it('keeps a live reference only for unedited saved copies and says why the rest are snapshots', () => {
    const fromA = newSource(sourceFromArticle(a));
    const edited = { ...newSource({ ...sourceFromArticle(b), content: 'Changed here' }), original: { title: b.title, author: '', published: '', content: 'Bravo text.' } };
    const page = newSource({ ...sourceFromArticle(a), url: 'https://example.com/unsaved' });
    const differs = newSource({ ...sourceFromArticle(b), content: 'Fresher page text' });
    const plan = packageFromWorkspace(workspace([fromA, edited, page, differs]), { name: 'Pricing', collectionId: 'c1', storage: 'live' }, library);
    expect(plan.references).toBe(1);
    expect(plan.snapshots.map(s => s.reason)).toEqual(['edited', 'not-saved', 'differs']);
    expect(plan.pkg.sources.map(s => s.kind)).toEqual(['reference', 'snapshot', 'snapshot', 'snapshot']);
    expect(plan.pkg.sources[0].source).toBeUndefined();
    expect(plan.pkg.sources[1].source?.content).toBe('Changed here');
    expect(plan.pkg.settings).toMatchObject({ objective: 'Compare plans', budget: 8000 });

    const snap = packageFromWorkspace(workspace([fromA]), { name: 'Frozen', collectionId: '', storage: 'snapshot' }, library);
    expect(snap.references).toBe(0);
    expect(snap.snapshots).toEqual([]);
    expect(snap.pkg.sources[0]).toMatchObject({ kind: 'snapshot', source: { content: fromA.source.content } });
  });

  it('reports unchanged, changed, missing and snapshot sources when reopened', () => {
    const item = { ...newSource(sourceFromArticle(a)), mode: 'excerpts' as const, selected: [1, 2] };
    const frozen = newSource(sourceFromArticle(b));
    const live = packageFromWorkspace(workspace([item]), { name: 'Live', collectionId: '', storage: 'live' }, library).pkg;
    const snap = packageFromWorkspace(workspace([frozen]), { name: 'Snap', collectionId: '', storage: 'snapshot' }, library).pkg;

    const [same] = resolvePackage(live, library);
    expect(same).toMatchObject({ status: 'unchanged', lostSelections: 0, item: { mode: 'excerpts', selected: [1, 2] } });

    // A paragraph inserted before the chosen ones and one chosen paragraph removed.
    const changedA = article(a.url, ['New intro.', 'Alpha one.', 'Beta two.'], { notes: 'A note' });
    const [changed] = resolvePackage(live, [changedA, b]);
    const blocks = blocksOf(changed.item!.source.content).map(x => x.text);
    expect(changed.status).toBe('changed');
    expect(changed.lostSelections).toBe(1);
    expect(changed.item!.selected.map(i => blocks[i])).toEqual(['Beta two.']);

    // Notes and highlights change the export too, so they are reported.
    expect(resolvePackage(live, [{ ...a, notes: 'Rewritten note' }, b])[0].status).toBe('changed');
    expect(resolvePackage(live, [{ ...a, deleted: true }, b])[0]).toMatchObject({ status: 'missing', item: null });
    expect(resolvePackage(live, [b])[0].status).toBe('missing');

    // Snapshots never change, even when the library copy does or is gone.
    const [kept] = resolvePackage(snap, []);
    expect(kept).toMatchObject({ status: 'snapshot', item: { source: { content: frozen.source.content } } });

    const ws = workspaceFromPackage(live, resolvePackage(live, []));
    expect(ws.sources).toEqual([]);
    expect(ws.objective).toBe('Compare plans');
  });

  it('rejects malformed packages', () => {
    const { pkg } = packageFromWorkspace(workspace([newSource(sourceFromArticle(a))]), { name: 'Ok', collectionId: '', storage: 'live' }, library);
    expect(validatePackage(JSON.parse(JSON.stringify(pkg)))).toEqual(pkg);
    expect(() => validatePackage({ ...pkg, sources: [] })).toThrow(/1 to 50/);
    expect(() => validatePackage({ ...pkg, storage: 'cloud' })).toThrow();
    expect(() => validatePackage({ ...pkg, sources: [{ ...pkg.sources[0], mode: 'everything' }] })).toThrow(/mode/);
    expect(() => validatePackage({ ...pkg, sources: [{ ...pkg.sources[0], kind: 'snapshot' }] })).toThrow(/snapshot/);
    expect(() => validatePackage({ ...pkg, sources: [{ ...pkg.sources[0], url: 'file:///etc/passwd' }] })).toThrow(/address/);
    expect(() => validatePackage({ ...pkg, settings: { ...pkg.settings, budget: -1 } })).toThrow(/budget/);
  });
});

describe('full backups', () => {
  const a = article('https://example.com/a', ['Alpha one.']);
  const c = collection('c1', 'Market Research', [a.url]);
  const pkg = packageFromWorkspace(workspace([newSource(sourceFromArticle(a))]), { id: 'p1', name: 'Pack', collectionId: 'c1', storage: 'live' }, [a]).pkg;

  it('round-trips collections and packages and still reads older backups', () => {
    const parsed = parseFullBackup(makeBackup([a], { collections: [c], packages: [pkg] }));
    expect(parsed.collections).toEqual([c]);
    expect(parsed.packages).toEqual([pkg]);
    // A Local Reader 1.x backup has none of the 2.0 keys.
    const old = parseFullBackup(JSON.stringify({ format: 'local-reader', version: 3, exportedAt: '2025-01-01', articles: [a] }));
    expect(old).toMatchObject({ collections: [], packages: [], prompts: [] });
    expect(old.articles).toHaveLength(1);
  });

  it('explains malformed files instead of importing part of them', () => {
    expect(() => parseFullBackup('{not json')).toThrow(/not valid JSON/);
    expect(() => parseFullBackup(JSON.stringify({ format: 'other', articles: [] }))).toThrow();
    const base = JSON.parse(makeBackup([a]));
    expect(() => parseFullBackup(JSON.stringify({ ...base, collections: { c } }))).toThrow(/invalid collection list/);
    expect(() => parseFullBackup(JSON.stringify({ ...base, collections: [c, c] }))).toThrow(/repeats a collection id/);
    expect(() => parseFullBackup(JSON.stringify({ ...base, collections: [{ ...c, name: '' }] }))).toThrow(/invalid collection: A collection needs a name/);
    expect(() => parseFullBackup(JSON.stringify({ ...base, contextPackages: [pkg, pkg] }))).toThrow(/repeats a context package id/);
    expect(() => parseFullBackup(JSON.stringify({ ...base, contextPackages: [{ ...pkg, sources: 'all' }] }))).toThrow(/invalid context package/);
  });
});

describe('collection storage', () => {
  it('creates, renames, archives and deletes collections without touching articles', async () => {
    await restoreBackup({ articles: [article('https://example.com/kept', ['Kept.'])], prompts: [], settings: null });
    await createCollection(collection('z', 'Zeta'));
    await createCollection(collection('m', 'Market Research'));
    expect((await listCollections()).map(c => c.name)).toEqual(['Market Research', 'Zeta']);
    const updated = await updateCollection('m', c => ({ ...c, name: 'Markets', archived: true, articleUrls: ['https://example.com/kept'] }));
    expect(updated.updatedAt).toBeGreaterThan(1);
    expect(updated).toMatchObject({ name: 'Markets', archived: true });
    await expect(updateCollection('nope', c => c)).rejects.toThrow(/no longer exists/);
    await expect(createCollection(collection('z', 'Duplicate id'))).rejects.toThrow();

    // Removing an article from a collection keeps the article.
    await updateCollection('m', c => ({ ...c, articleUrls: [] }));
    expect((await listArticles()).map(a => a.url)).toContain('https://example.com/kept');

    const pkg = packageFromWorkspace(workspace([newSource(sourceFromArticle(article('https://example.com/kept', ['Kept.'])))]), { id: 'p-m', name: 'P', collectionId: 'm', storage: 'snapshot' }, []).pkg;
    await savePackage(pkg);
    await deleteCollection('m');
    expect((await listCollections()).map(c => c.id)).toEqual(['z']);
    expect((await listPackages()).find(p => p.id === 'p-m')).toMatchObject({ collectionId: '' });
    expect((await listArticles()).map(a => a.url)).toContain('https://example.com/kept');
  });

  it('hands chosen articles to the Context Builder once', async () => {
    await saveHandoff(['https://example.com/1', 'https://example.com/2']);
    expect(await takeHandoff()).toEqual(['https://example.com/1', 'https://example.com/2']);
    expect(await takeHandoff()).toEqual([]);
  });

  it('restores collections and packages, keeps existing records, and changes nothing when a restore fails', async () => {
    const extra = article('https://example.com/restored', ['Restored.']);
    const restoredPkg = packageFromWorkspace(workspace([newSource(sourceFromArticle(extra))]), { id: 'p-new', name: 'New', collectionId: 'r', storage: 'snapshot' }, []).pkg;
    const result = await restoreBackup({ articles: [extra], prompts: [], settings: null,
      collections: [collection('r', 'Restored', [extra.url]), collection('z', 'Older Zeta copy')], packages: [restoredPkg] });
    expect(result).toEqual({ articles: 1, prompts: 0, collections: 1, packages: 1, responses: 0 });
    expect((await listCollections()).find(c => c.id === 'z')?.name).toBe('Zeta');

    // Restoring again adds nothing: duplicates are skipped.
    expect(await restoreBackup({ articles: [extra], prompts: [], settings: null, collections: [collection('r', 'Restored')], packages: [restoredPkg] }))
      .toEqual({ articles: 0, prompts: 0, collections: 0, packages: 0, responses: 0 });

    // A restore that would pass the collection limit is rolled back as a whole.
    const before = { articles: (await listArticles()).length, collections: (await listCollections()).length, packages: (await listPackages()).length };
    const many = Array.from({ length: MAX_COLLECTIONS }, (_, i) => collection(`many-${i}`, `Collection ${i}`));
    await expect(restoreBackup({ articles: [article('https://example.com/never', ['No.'])], prompts: [], settings: null, collections: many, packages: [] })).rejects.toThrow(/Nothing was changed/);
    expect({ articles: (await listArticles()).length, collections: (await listCollections()).length, packages: (await listPackages()).length }).toEqual(before);

    // An invalid record is rejected before anything is written.
    await expect(restoreBackup({ articles: [article('https://example.com/never2', ['No.'])], prompts: [], settings: null, packages: [{ ...restoredPkg, id: 'bad', sources: [] } as ContextPackage] })).rejects.toThrow();
    expect((await listArticles()).length).toBe(before.articles);
  });
});
