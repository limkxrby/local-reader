import { describe, expect, it } from 'vitest';
import { parseFullBackup } from '../src/backup';
import { validateCollection } from '../src/collections';
import { makeBackup, validateArticle } from '../src/model';
import { MAX_RESPONSES, newResponse, validateResponse } from '../src/responses';
import { addResponses, createCollection, deleteCollection, deleteResponse, listArticles, listResponses, restoreBackup, updateResponse } from '../src/storage';

const article = validateArticle({ url: 'https://example.com/r', title: 'Saved', byline: '', content: '<p>x</p>', text: 'x', savedAt: 1 });

describe('AI response storage', () => {
  it('creates, edits, searches by collection and deletes responses', async () => {
    const a = newResponse({ title: 'First', content: 'Answer [S1]', collectionId: 'c-r' });
    const b = { ...newResponse({ title: 'Second', content: 'Other' }), respondedAt: 1 };
    await addResponses([a, b]);
    expect((await listResponses()).map(r => r.title)).toEqual(['First', 'Second']);
    const edited = await updateResponse(a.id, r => ({ ...r, title: 'First (edited)', assistant: 'Claude' }));
    expect(edited).toMatchObject({ title: 'First (edited)', assistant: 'Claude', createdAt: a.createdAt });
    await expect(updateResponse('missing', r => r)).rejects.toThrow(/no longer exists/);
    await expect(updateResponse(a.id, r => ({ ...r, content: '' }))).rejects.toThrow(/text/);
    expect((await listResponses()).find(r => r.id === a.id)!.content).toBe('Answer [S1]');
    await deleteResponse(b.id);
    expect((await listResponses()).map(r => r.id)).toEqual([a.id]);
  });

  it('adds a batch in one transaction: a repeated id stores nothing', async () => {
    const before = (await listResponses()).length;
    const c = newResponse({ title: 'Batch', content: 'One' });
    await expect(addResponses([c, { ...c, title: 'Same id' }])).rejects.toThrow();
    expect(await listResponses()).toHaveLength(before);
    await expect(addResponses(Array.from({ length: MAX_RESPONSES + 1 - before }, (_, i) => newResponse({ title: `R${i}`, content: 'x' })))).rejects.toThrow(/up to/);
    expect(await listResponses()).toHaveLength(before);
  });

  it('unlinks responses from a deleted collection but keeps them', async () => {
    await createCollection(validateCollection({ id: 'c-del', name: 'Temporary', articleUrls: [], createdAt: 1, updatedAt: 1 }));
    const r = newResponse({ title: 'Linked', content: 'x', collectionId: 'c-del' });
    await addResponses([r]);
    await deleteCollection('c-del');
    expect((await listResponses()).find(x => x.id === r.id)!.collectionId).toBe('');
  });
});

describe('backups with AI responses', () => {
  it('round-trips responses, keeps existing records and restores old backups without them', async () => {
    const r = newResponse({ title: 'Backed up', content: '<script>alert(1)</script> [S1]', sources: [{ id: 'S1', title: 'Saved', url: 'https://example.com/r' }] });
    const text = makeBackup([article], { responses: [r] });
    const parsed = parseFullBackup(text);
    expect(parsed.responses).toEqual([validateResponse(r)]);
    expect(await restoreBackup(parsed)).toMatchObject({ articles: 1, responses: 1 });
    expect(await restoreBackup(parsed)).toMatchObject({ articles: 0, responses: 0 });
    // A 1.x/Phase 3 style backup without responses still restores.
    expect(parseFullBackup(JSON.stringify({ format: 'local-reader', version: 3, articles: [] })).responses).toEqual([]);
    expect(parseFullBackup(JSON.stringify({ format: 'local-reader', version: 1, articles: [{ ...article, url: 'https://example.com/old' }] })).articles).toHaveLength(1);
    // Edited locally after the backup: the local copy wins on restore.
    await updateResponse(r.id, x => ({ ...x, title: 'Changed here' }));
    await restoreBackup(parsed);
    expect((await listResponses()).find(x => x.id === r.id)!.title).toBe('Changed here');
  });

  it('rejects malformed or repeated responses and changes nothing', async () => {
    const r = newResponse({ title: 'Bad batch', content: 'x' });
    const base = JSON.parse(makeBackup([{ ...article, url: 'https://example.com/new-in-bad-backup' }]));
    expect(() => parseFullBackup(JSON.stringify({ ...base, aiResponses: [r, r] }))).toThrow(/repeats/);
    expect(() => parseFullBackup(JSON.stringify({ ...base, aiResponses: [{ ...r, content: 7 }] }))).toThrow(/invalid AI response/);
    expect(() => parseFullBackup(JSON.stringify({ ...base, aiResponses: 'nope' }))).toThrow(/list/);
    expect((await listArticles()).some(a => a.url === 'https://example.com/new-in-bad-backup')).toBe(false);
    // A restore that fails part-way (the response limit) rolls back the articles too.
    const many = Array.from({ length: MAX_RESPONSES }, (_, i) => newResponse({ title: `Many ${i}`, content: 'x' }));
    await expect(restoreBackup({ articles: [{ ...article, url: 'https://example.com/rolled-back' }], prompts: [], settings: null, responses: many })).rejects.toThrow(/Nothing was changed/);
    expect((await listArticles()).some(a => a.url === 'https://example.com/rolled-back')).toBe(false);
  });
});
