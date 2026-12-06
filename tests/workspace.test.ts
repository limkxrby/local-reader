import { describe, expect, it } from 'vitest';
import { buildContext, sourceBlock, type ContextSource } from '../src/context';
import { findPrompt } from '../src/prompts';
import { getWorkspace, saveWorkspace } from '../src/storage';
import { describeTabs, runLimited, sitePattern, tabEligibility } from '../src/tabs';
import { estimateTokens } from '../src/tokens';
import {
  DEFAULT_OPTIMIZE, buildPackage, emptyWorkspace, findDuplicates, newSource, prepareSource, sharedBoilerplate, splitBlocks, splitSections, validateWorkspace,
  type Workspace, type WorkspaceSource,
} from '../src/workspace';

const markdown = [
  'Opening paragraph about local research.',
  '## Methods',
  'We compared two groups.\nThe second line stays with its paragraph.',
  '```\nconst a = 1;\n\nconst b = 2;\n```',
  '| Plan | Price |\n| --- | --- |\n| Free | $0 |',
  '### Details',
  '- One\n  - Nested\n- Two',
  '## Results',
  'Saved copies were revisited more often.',
].join('\n\n');

const base: ContextSource = { title: 'Study', url: 'https://example.com/study', author: 'A. Writer', published: '2025-01-02', captured: Date.UTC(2026, 0, 1), content: markdown, highlights: [{ quote: 'Saved copies', note: 'Key finding' }], notes: 'My note' };
const item = (change: Partial<WorkspaceSource> = {}, source: Partial<ContextSource> = {}): WorkspaceSource => ({ ...newSource({ ...base, ...source }), ...change });
const workspace = (sources: WorkspaceSource[], change: Partial<Workspace> = {}): Workspace => ({ ...emptyWorkspace({ promptId: 'none', includeHighlights: false, includeNotes: false }), sources, ...change });

describe('chunking at meaningful boundaries', () => {
  it('keeps code blocks, tables and lists whole and splits at headings', () => {
    const blocks = splitBlocks(markdown);
    expect(blocks.map(b => b.kind)).toEqual(['text', 'heading', 'text', 'code', 'table', 'heading', 'text', 'heading', 'text']);
    expect(blocks[3].text).toBe('```\nconst a = 1;\n\nconst b = 2;\n```');
    expect(blocks[6].text).toBe('- One\n  - Nested\n- Two');
    expect(splitSections(blocks).map(s => [s.title, s.level, s.start, s.end])).toEqual([
      ['Opening text', 0, 0, 1], ['Methods', 2, 1, 5], ['Details', 3, 5, 7], ['Results', 2, 7, 9],
    ]);
  });
  it('handles an unclosed code fence and tilde fences', () => {
    expect(splitBlocks('Text\n\n~~~\nx\n\ny\n~~~\n\nAfter').map(b => b.kind)).toEqual(['text', 'code', 'text']);
    expect(splitBlocks('```\nnever closed\n\n# not a heading')).toHaveLength(1);
  });
});

describe('content modes', () => {
  const opts = { ...DEFAULT_OPTIMIZE };
  it('includes only the chosen passages verbatim and marks gaps', () => {
    const prepared = prepareSource(item({ mode: 'excerpts', selected: [2, 8] }), opts);
    expect(prepared.source.content).toBe('[…]\n\nWe compared two groups.\nThe second line stays with its paragraph.\n\n[…]\n\nSaved copies were revisited more often.');
    expect(prepared.source.coverage).toContain('2 of 9 passages, quoted word for word and chosen by the user');
    const block = sourceBlock(prepared.source, 0, { includeHighlights: false, includeNotes: false });
    expect(block).toContain('#### Selected excerpts\n\n<source id="S1">\n[…]');
    expect(block).toMatch(/- Length: \d+ words, about \d+ tokens \(estimate\); full source about \d+ tokens/);
  });
  it('includes chosen sections', () => {
    const prepared = prepareSource(item({ mode: 'sections', selected: [3] }), opts);
    expect(prepared.source.content).toBe('[…]\n\n## Results\n\nSaved copies were revisited more often.');
    expect(prepared.source.coverage).toContain('Selected sections: 1 of 4 (Results)');
  });
  it('reports an empty selection instead of guessing', () => {
    const prepared = prepareSource(item({ mode: 'excerpts', selected: [] }), opts);
    expect(prepared.empty).toBe(true);
    expect(sourceBlock(prepared.source, 0, { includeHighlights: false, includeNotes: false })).toContain('(No passages were selected for this source.)');
  });
  it('highlights-and-notes mode leaves out the text but always includes them', () => {
    const block = sourceBlock(prepareSource(item({ mode: 'highlights' }), opts).source, 0, { includeHighlights: false, includeNotes: false });
    expect(block).not.toContain('<source id');
    expect(block).not.toContain('We compared');
    expect(block).toContain('<highlights source="S1">\n> Saved copies\n\nNote: Key finding\n</highlights>');
    expect(block).toContain('<notes source="S1">\nMy note\n</notes>');
    expect(block).toContain('- Included: Highlights and notes only; the full text is not included');
  });
  it('metadata-only mode contains no content, highlights or notes', () => {
    const block = sourceBlock(prepareSource(item({ mode: 'metadata' }), opts).source, 0, { includeHighlights: true, includeNotes: true });
    expect(block).toContain('- Author: A. Writer');
    expect(block).toContain('- Included: Metadata only; the content is not included');
    for (const absent of ['<source', '<highlights', '<notes', 'We compared']) expect(block).not.toContain(absent);
  });
  it('full mode without optimisation matches the Phase 1 export exactly', () => {
    const prepared = prepareSource(item(), opts);
    expect(sourceBlock(prepared.source, 0, { includeHighlights: true, includeNotes: true })).toBe(sourceBlock(base, 0, { includeHighlights: true, includeNotes: true }));
  });
});

describe('optimisation', () => {
  const noisy = ['Advertisement', 'Real paragraph one.', 'Share this article', 'Real   paragraph   two.\n  - indented   item', 'Real paragraph one.', '```\nrepeat\n```', '```\nrepeat\n```', '| a | b |\n| --- | --- |\n| 1 | 2 |', '| a | b |\n| --- | --- |\n| 1 | 2 |', '## Notes', '## Notes'].join('\n\n');
  it('removes repeats and boilerplate but never code, tables or headings', () => {
    const prepared = prepareSource(item({}, { content: noisy }), { ...DEFAULT_OPTIMIZE, enabled: true });
    const content = prepared.source.content;
    expect(content).not.toContain('Advertisement');
    expect(content).not.toContain('Share this article');
    expect(content.match(/Real paragraph one\./g)).toHaveLength(1);
    expect(content.match(/```\nrepeat\n```/g)).toHaveLength(2);
    expect(content.match(/\| 1 \| 2 \|/g)).toHaveLength(2);
    expect(content.match(/## Notes/g)).toHaveLength(2);
    expect(content).toContain('Real paragraph two.\n  - indented item');
    expect(prepared.removed.map(r => r.reason)).toEqual(['boilerplate', 'boilerplate', 'repeated']);
    expect(prepared.source.coverage).toContain('3 repeated or boilerplate paragraphs removed');
    expect(prepared.savedTokens).toBeGreaterThan(0);
  });
  it('is optional: when off, content is unchanged and removals are only previewed', () => {
    const prepared = prepareSource(item({}, { content: noisy }), { ...DEFAULT_OPTIMIZE, enabled: false });
    expect(prepared.source.content).toBe(noisy);
    expect(prepared.removed).toHaveLength(3);
    expect(prepared.source.coverage).toBe('');
  });
  it('treats short text repeated across pages of the same site as boilerplate, not across different sites', () => {
    const footer = 'Get the weekly briefing from the newsroom.';
    const a = item({}, { url: 'https://news.example/a', content: `Story A body.\n\n${footer}` });
    const b = item({}, { url: 'https://news.example/b', content: `Story B body.\n\n${footer}` });
    const c = item({}, { url: 'https://other.example/c', content: `Story C body.\n\n${footer}` });
    const shared = sharedBoilerplate([a, b, c]);
    const opts = { ...DEFAULT_OPTIMIZE, enabled: true };
    expect(prepareSource(a, opts, shared).source.content).toBe('Story A body.');
    expect(prepareSource(c, opts, shared).source.content).toContain(footer);
  });
});

describe('duplicate sources', () => {
  it('matches the same address and the same text', () => {
    const long = 'A long enough article body. '.repeat(20);
    const a = item({}, { url: 'https://www.example.com/post/', content: long });
    const b = item({}, { url: 'https://example.com/post#comments', content: 'different' });
    const c = item({}, { url: 'https://mirror.example.org/copy', content: long.replace(/ /g, '  ') });
    const d = item({}, { url: 'https://example.com/other', content: 'short' });
    const e = item({}, { url: 'https://example.com/other2', content: 'short' });
    const duplicates = findDuplicates([a, b, c, d, e]);
    expect(duplicates.get(b.id)).toBe(a.id);
    expect(duplicates.get(c.id)).toBe(a.id);
    expect(duplicates.has(d.id)).toBe(false);
    expect(duplicates.has(e.id)).toBe(false);
  });
});

describe('packages and token budgets', () => {
  const big = item({}, { title: 'Big', url: 'https://example.com/big', content: 'Large body paragraph with plenty of words in it. '.repeat(400) });
  const small = item({}, { title: 'Small', url: 'https://example.com/small', content: 'Short body.' });
  const excluded = item({ included: false }, { title: 'Left out', url: 'https://example.com/out', content: 'Excluded body text.' });
  it('numbers only included sources, reports overage and never truncates', () => {
    const report = buildPackage(workspace([excluded, small, big], { budget: 1000 }), findPrompt('builtin:summarize', []));
    expect(report.included.map(r => [r.sid, r.title])).toEqual([['S1', 'Small'], ['S2', 'Big']]);
    expect(report.excluded.map(s => s.source.title)).toEqual(['Left out']);
    expect(report.output).not.toContain('Excluded body text.');
    expect(report.output).toContain('### [S2] Big');
    expect(report.output.match(/Large body paragraph/g)).toHaveLength(400);
    expect(report.tokens).toBe(estimateTokens(report.output));
    expect(report.budget).toMatchObject({ budget: 1000, remaining: 0, over: report.tokens - 1000 });
    expect(report.budget!.largest[0].title).toBe('Big');
    expect(report.output).toContain('## Source index\n\n- [S1] Small: <https://example.com/small>\n- [S2] Big: <https://example.com/big>');
  });
  it('reports remaining capacity under budget and no budget when unset', () => {
    expect(buildPackage(workspace([small], { budget: 4000 })).budget).toMatchObject({ over: 0 });
    expect(buildPackage(workspace([small])).budget).toBeNull();
    expect(buildPackage(workspace([excluded])).output).toBe('');
  });
  it('matches the single-source context builder output for a plain package', () => {
    const report = buildPackage(workspace([small], { objective: 'Goal' }));
    expect(report.output).toBe(buildContext({ objective: 'Goal', customInstructions: '', includeHighlights: false, includeNotes: false, sources: [{ ...small.source, mode: 'full', coverage: '', fullTokens: estimateTokens('Short body.') }] }));
  });
});

describe('stored workspace', () => {
  const fallback = workspace([]);
  it('drops damaged sources and unsafe values one by one', () => {
    const good = item();
    const value = { ...workspace([good]), budget: -5, promptId: '', sources: [good, { ...good }, { id: 'x', source: { ...base, url: 'javascript:alert(1)' } }, null, { id: 'y', mode: 'weird', selected: [1, -1, 'a', 1], source: { ...base, url: 'https://example.com/y', highlights: [{ quote: 'q' }, 'bad'] } }] };
    const result = validateWorkspace(value, fallback);
    expect(result.sources.map(s => s.id)).toEqual([good.id, 'y']);
    expect(result.sources[1]).toMatchObject({ mode: 'full', selected: [1], included: true });
    expect(result.sources[1].source.highlights).toEqual([{ quote: 'q', note: '' }]);
    expect(result.budget).toBe(0);
    expect(result.promptId).toBe('none');
    expect(validateWorkspace('garbage', fallback)).toBe(fallback);
  });
  it('round-trips through local storage', async () => {
    expect(await getWorkspace(fallback)).toBe(fallback);
    const saved = workspace([item({ mode: 'sections', selected: [1, 3] })], { objective: 'Kept', budget: 16000, optimize: { ...DEFAULT_OPTIMIZE, enabled: true } });
    await saveWorkspace(saved);
    expect(await getWorkspace(fallback)).toEqual(saved);
  });
});

describe('tab collection', () => {
  const tab = (id: number, url: string, extra: Partial<chrome.tabs.Tab> = {}) => ({ id, windowId: 1, url, title: `Tab ${id}`, discarded: false, ...extra }) as chrome.tabs.Tab;
  it('explains why tabs cannot be collected and marks duplicate tabs', () => {
    const list = describeTabs([
      tab(1, 'https://example.com/a'), tab(2, 'chrome://settings'), tab(3, 'https://chromewebstore.google.com/detail/x'),
      tab(4, 'https://example.com/a#part'), tab(5, 'https://example.com/report.pdf'), tab(6, 'https://example.com/b', { discarded: true }),
      tab(7, 'chrome-extension://abc/context.html'), tab(8, '', { title: '' }),
    ], 7);
    expect(list.map(t => t.tabId)).toEqual([1, 2, 3, 4, 5, 6, 8]);
    expect(list.find(t => t.tabId === 1)).toMatchObject({ reason: '', domain: 'example.com' });
    expect(list.find(t => t.tabId === 2)!.reason).toMatch(/Browser and extension pages/);
    expect(list.find(t => t.tabId === 3)!.reason).toMatch(/Extension stores/);
    expect(list.find(t => t.tabId === 4)).toMatchObject({ reason: '', duplicateOf: 1 });
    // PDFs can be collected since Phase 4; they are read with pdf.js.
    expect(list.find(t => t.tabId === 5)!.reason).toBe('');
    expect(list.find(t => t.tabId === 6)!.reason).toMatch(/Unloaded/);
    expect(list.find(t => t.tabId === 8)).toMatchObject({ title: 'Untitled tab', reason: 'Address not available.' });
    expect(tabEligibility('https://user:pw@example.com/')).toMatch(/sign-in/);
    expect(sitePattern('https://news.example.com:8443/a?b')).toBe('https://news.example.com/*');
  });
  it('limits concurrency and stops when asked', async () => {
    let active = 0;
    let peak = 0;
    const seen: number[] = [];
    let stop = false;
    await runLimited([1, 2, 3, 4, 5, 6], 2, async n => {
      active++; peak = Math.max(peak, active); seen.push(n);
      await new Promise(resolve => setTimeout(resolve, 5));
      active--;
      if (n === 3) stop = true;
    }, () => stop);
    expect(peak).toBe(2);
    expect(seen.length).toBeLessThan(6);
  });
});
