import { buildContext, sourceBlock, type ContextSource } from './context';
import { buildContextJson, buildContextXml, isExportFormat, type ExportFormat } from './formats';
import type { PromptTemplate } from './prompts';
import { DEFAULT_REDACT, createRedactor, validateRedact, type RedactOptions, type RedactionSummary } from './redact';
import { countWords, estimateTokens } from './tokens';

// The Context Builder workspace: a list of sources, how much of each to include,
// and the research configuration. All processing here is local and deterministic.

export type ContentMode = 'full' | 'excerpts' | 'sections' | 'highlights' | 'metadata';
export const CONTENT_MODES: { id: ContentMode; label: string; hint: string }[] = [
  { id: 'full', label: 'Full content', hint: 'All extracted text.' },
  { id: 'excerpts', label: 'Selected excerpts', hint: 'Only the passages you tick, quoted word for word. Nothing is summarised.' },
  { id: 'sections', label: 'Custom sections', hint: 'Only the sections you tick, split at the page’s headings.' },
  { id: 'highlights', label: 'Highlights and notes', hint: 'Your saved highlights and notes, without the full text.' },
  { id: 'metadata', label: 'Metadata only', hint: 'The source’s name, address, author and dates. No content.' },
];
export const modeLabel = (mode: ContentMode) => CONTENT_MODES.find(m => m.id === mode)!.label;

export interface WorkspaceSource {
  id: string;
  included: boolean;
  mode: ContentMode;
  selected: number[]; // passage indexes (excerpts) or section indexes (sections)
  source: ContextSource;
  // The extracted values before the user's first edit, for Reset edits.
  original?: Pick<ContextSource, 'title' | 'author' | 'published' | 'content'>;
}

export interface OptimizeOptions { enabled: boolean; duplicates: boolean; whitespace: boolean; boilerplate: boolean }

export interface Workspace {
  sources: WorkspaceSource[];
  objective: string;
  promptId: string;
  customInstructions: string;
  includeHighlights: boolean;
  includeNotes: boolean;
  budget: number; // 0 means no budget
  optimize: OptimizeOptions;
  format: ExportFormat;
  redact: RedactOptions;
}

export const MAX_SOURCES = 50;
export const BUDGET_PRESETS = [4_000, 8_000, 16_000, 32_000, 64_000, 128_000];
export const MAX_BUDGET = 2_000_000;
export const DEFAULT_OPTIMIZE: OptimizeOptions = { enabled: false, duplicates: true, whitespace: true, boilerplate: true };

export function emptyWorkspace(defaults: { promptId: string; includeHighlights: boolean; includeNotes: boolean }): Workspace {
  return { sources: [], objective: '', customInstructions: '', budget: 0, optimize: { ...DEFAULT_OPTIMIZE }, format: 'markdown', redact: validateRedact(DEFAULT_REDACT), ...defaults };
}

export function newSource(source: ContextSource): WorkspaceSource {
  return { id: crypto.randomUUID(), included: true, mode: 'full', selected: [], source };
}

// ---------- Validation of stored workspaces ----------

const str = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : '';
const bool = (value: unknown, fallback: boolean) => typeof value === 'boolean' ? value : fallback;

function validateSource(value: unknown): WorkspaceSource | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Record<string, unknown>;
  const s = v.source as Record<string, unknown> | undefined;
  if (!s || typeof s !== 'object' || typeof v.id !== 'string' || !v.id || typeof s.url !== 'string') return null;
  // file: is used only for PDFs added from this computer (their name, never a real path).
  try { const url = new URL(s.url); if (!['http:', 'https:', 'file:'].includes(url.protocol)) return null; } catch { return null; }
  const mode = CONTENT_MODES.some(m => m.id === v.mode) ? v.mode as ContentMode : 'full';
  const selected = Array.isArray(v.selected) ? [...new Set(v.selected.filter((n): n is number => Number.isInteger(n) && n >= 0 && n < 100_000))] : [];
  const highlights = Array.isArray(s.highlights) ? s.highlights.filter(h => h && typeof h === 'object').slice(0, 5000)
    .map(h => ({ quote: str((h as Record<string, unknown>).quote, 50_000), note: str((h as Record<string, unknown>).note, 50_000) })).filter(h => h.quote) : [];
  const source: ContextSource = {
    title: str(s.title, 10_000), url: s.url.slice(0, 20_000), author: str(s.author, 10_000), published: str(s.published, 200),
    captured: typeof s.captured === 'number' && Number.isFinite(s.captured) ? s.captured : Date.now(),
    content: str(s.content, 5_000_000), highlights, notes: str(s.notes, 1_000_000),
  };
  const o = v.original as Record<string, unknown> | undefined;
  const original = o && typeof o === 'object' ? { title: str(o.title, 10_000), author: str(o.author, 10_000), published: str(o.published, 200), content: str(o.content, 5_000_000) } : undefined;
  return { id: v.id.slice(0, 100), included: bool(v.included, true), mode, selected, source, ...(original ? { original } : {}) };
}

// Damaged records are dropped one by one so a single bad source never loses the rest.
export function validateWorkspace(value: unknown, fallback: Workspace): Workspace {
  if (!value || typeof value !== 'object') return fallback;
  const v = value as Record<string, unknown>;
  const sources: WorkspaceSource[] = [];
  const ids = new Set<string>();
  for (const item of Array.isArray(v.sources) ? v.sources.slice(0, MAX_SOURCES) : []) {
    const source = validateSource(item);
    if (source && !ids.has(source.id)) { ids.add(source.id); sources.push(source); }
  }
  const o = (v.optimize && typeof v.optimize === 'object' ? v.optimize : {}) as Record<string, unknown>;
  const budget = typeof v.budget === 'number' && Number.isInteger(v.budget) && v.budget >= 0 && v.budget <= MAX_BUDGET ? v.budget : 0;
  return {
    sources, objective: str(v.objective, 1000), customInstructions: str(v.customInstructions, 20_000),
    promptId: typeof v.promptId === 'string' && v.promptId ? v.promptId.slice(0, 200) : fallback.promptId,
    includeHighlights: bool(v.includeHighlights, fallback.includeHighlights), includeNotes: bool(v.includeNotes, fallback.includeNotes), budget,
    optimize: { enabled: bool(o.enabled, false), duplicates: bool(o.duplicates, true), whitespace: bool(o.whitespace, true), boilerplate: bool(o.boilerplate, true) },
    format: isExportFormat(v.format) ? v.format : 'markdown',
    redact: validateRedact(v.redact),
  };
}

// ---------- Chunking at meaningful boundaries ----------

export type BlockKind = 'heading' | 'code' | 'table' | 'text';
export interface Block { kind: BlockKind; text: string; level: number }
export interface Section { title: string; level: number; start: number; end: number }

const HEADING = /^(#{1,6})\s+\S/;
const FENCE = /^(`{3,}|~{3,})/;

// Splits Markdown into blocks: headings, fenced code (kept whole, blank lines included),
// tables, and paragraphs or lists separated by blank lines.
export function splitBlocks(markdown: string): Block[] {
  const blocks: Block[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let buffer: string[] = [];
  const flush = () => {
    const text = buffer.join('\n').trim();
    buffer = [];
    if (!text) return;
    const rows = text.split('\n');
    blocks.push({ kind: rows.length > 1 && rows.every(row => row.trim().startsWith('|')) ? 'table' : 'text', text, level: 0 });
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const fence = line.trim().match(FENCE)?.[1];
    if (fence) {
      flush();
      const body = [line];
      const close = new RegExp(`^${fence[0] === '`' ? '`' : '~'}{${fence.length},}\\s*$`);
      while (++i < lines.length) { body.push(lines[i]); if (close.test(lines[i].trim())) break; }
      blocks.push({ kind: 'code', text: body.join('\n'), level: 0 });
      continue;
    }
    const heading = line.match(HEADING);
    if (heading) { flush(); blocks.push({ kind: 'heading', text: line.trim(), level: heading[1].length }); continue; }
    if (!line.trim()) { flush(); continue; }
    buffer.push(line);
  }
  flush();
  return blocks;
}

// Each heading starts a section; text before the first heading is its own section.
export function splitSections(blocks: Block[]): Section[] {
  const sections: Section[] = [];
  blocks.forEach((block, index) => {
    if (block.kind === 'heading') sections.push({ title: block.text.replace(/^#+\s*/, ''), level: block.level, start: index, end: index + 1 });
    else if (!sections.length) sections.push({ title: 'Opening text', level: 0, start: index, end: index + 1 });
    else sections[sections.length - 1].end = index + 1;
  });
  return sections;
}

// Splitting a large article is the costly step, so recent results are cached by content.
const blockCache = new Map<string, Block[]>();
export function blocksOf(content: string): Block[] {
  let blocks = blockCache.get(content);
  if (!blocks) {
    blocks = splitBlocks(content);
    if (blockCache.size > 120) blockCache.delete(blockCache.keys().next().value!);
    blockCache.set(content, blocks);
  }
  return blocks;
}

// ---------- Optimisation ----------

export const fingerprint = (text: string) => text.toLocaleLowerCase().replace(/\s+/g, ' ').trim();
const plain = (text: string) => text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_`>#|]/g, '').replace(/^[-+]\s+/gm, '').replace(/\s+/g, ' ').trim();

// Short, standalone lines that are page furniture rather than content.
const BOILERPLATE = /^(advertisements?|sponsored( content)?|share( this)?( article| story| post| page)?( on [\w ]{1,30})?|subscribe( now| today)?|sign up for (our|the) [\w ]{0,30}newsletter[.!]?|subscribe to (our|the) [\w ]{0,30}newsletter[.!]?|read more|continue reading|related (articles|posts|stories|content|reading)|recommended( for you| reading)?|follow us( on [\w ,]{1,60})?|skip to (main )?content|back to top|(all )?rights reserved\.?|(©|copyright) .{0,80})$/i;
export const isBoilerplateLine = (text: string) => { const value = plain(text); return value.length <= 120 && BOILERPLATE.test(value); };

const domainOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };

// Short paragraphs that appear in two or more sources from the same website, such as
// newsletter prompts or author boxes. Longer passages are never treated as boilerplate.
export function sharedBoilerplate(items: WorkspaceSource[]): Set<string> {
  const seen = new Map<string, Set<string>>();
  for (const item of items) {
    if (!item.included) continue;
    const site = domainOf(item.source.url);
    for (const block of new Set(blocksOf(item.source.content).filter(b => b.kind === 'text' && plain(b.text).length <= 160).map(b => fingerprint(b.text)))) {
      const key = `${site} ${block}`;
      let owners = seen.get(key);
      if (!owners) seen.set(key, owners = new Set());
      owners.add(item.id);
    }
  }
  return new Set([...seen].filter(([, owners]) => owners.size > 1).map(([key]) => key));
}

export interface Removed { text: string; reason: 'repeated' | 'boilerplate' }

const tidyText = (text: string) => text.replace(/[​﻿]/g, '').split('\n')
  .map(line => (line.includes('`') ? line : line.replace(/(\S)[ \t]{2,}/g, '$1 ')).replace(/[ \t]+$/, '')).join('\n');

// Code blocks, tables and headings are never altered or removed.
function optimizeBlocks(blocks: Block[], indexes: number[], options: OptimizeOptions, site: string, shared: Set<string>) {
  const kept: number[] = [];
  const removed: Removed[] = [];
  const texts = new Map<number, string>();
  const seen = new Set<string>();
  for (const index of indexes) {
    const block = blocks[index];
    if (block.kind !== 'text') { kept.push(index); continue; }
    const key = fingerprint(block.text);
    if (options.duplicates && seen.has(key)) { removed.push({ text: block.text, reason: 'repeated' }); continue; }
    seen.add(key);
    if (options.boilerplate && (isBoilerplateLine(block.text) || shared.has(`${site} ${key}`))) { removed.push({ text: block.text, reason: 'boilerplate' }); continue; }
    kept.push(index);
    if (options.whitespace) texts.set(index, tidyText(block.text));
  }
  return { kept, removed, texts };
}

// ---------- Content modes ----------

export interface PreparedSource {
  source: ContextSource;   // what goes into the export
  passages: number;        // passages in the full text
  picked: number;          // passages included before optimisation
  sections: { chosen: number; total: number } | null;
  removed: Removed[];      // removed or removable by optimisation
  savedTokens: number;     // tokens optimisation saves (or would save when off)
  fullTokens: number;
  empty: boolean;          // nothing of the content is included by the user's choice
}

const GAP = '[…]';

function assemble(blocks: Block[], indexes: number[], texts: Map<number, string>, marks: boolean, picked: Set<number>): string {
  const parts: string[] = [];
  let previous = -1;
  for (const index of indexes) {
    // A gap is marked only where the user's selection skips text, not where optimisation removed a repeat.
    if (marks && (previous === -1 ? index > 0 : [...range(previous + 1, index)].some(i => !picked.has(i)))) parts.push(GAP);
    parts.push(texts.get(index) ?? blocks[index].text);
    previous = index;
  }
  if (marks && indexes.length && previous < blocks.length - 1 && [...range(previous + 1, blocks.length)].some(i => !picked.has(i))) parts.push(GAP);
  return parts.join('\n\n');
}
function* range(from: number, to: number) { for (let i = from; i < to; i++) yield i; }

export function pickedIndexes(item: WorkspaceSource, blocks = blocksOf(item.source.content)): number[] {
  if (item.mode === 'full') return blocks.map((_, i) => i);
  if (item.mode === 'excerpts') return [...new Set(item.selected)].filter(i => i < blocks.length).sort((a, b) => a - b);
  if (item.mode === 'sections') {
    const sections = splitSections(blocks);
    return [...new Set(item.selected)].filter(i => i < sections.length).sort((a, b) => a - b).flatMap(i => [...range(sections[i].start, sections[i].end)]);
  }
  return [];
}

export function prepareSource(item: WorkspaceSource, options: OptimizeOptions, shared: Set<string> = new Set()): PreparedSource {
  const { source, mode } = item;
  const blocks = blocksOf(source.content);
  const fullTokens = estimateTokens(source.content);
  const indexes = pickedIndexes(item, blocks);
  const picked = new Set(indexes);
  const marks = mode === 'excerpts' || mode === 'sections';
  const optimized = optimizeBlocks(blocks, indexes, options, domainOf(source.url), shared);
  const before = assemble(blocks, indexes, new Map(), marks, picked);
  const after = assemble(blocks, optimized.kept, optimized.texts, marks, picked);
  const savedTokens = Math.max(0, estimateTokens(before) - estimateTokens(after));
  const content = options.enabled ? after : before;
  // When optimisation is off this lists what it would remove, for the preview.
  const removed = optimized.removed;
  const changed = options.enabled && (optimized.removed.length > 0 || after !== before);
  const optimisedNote = changed ? `; optimised locally: ${optimized.removed.length ? `${optimized.removed.length} repeated or boilerplate paragraph${optimized.removed.length === 1 ? '' : 's'} removed, ` : ''}code and tables unchanged` : '';
  let coverage = '';
  let sections: PreparedSource['sections'] = null;
  if (mode === 'full') coverage = changed ? `Full content${optimisedNote}` : '';
  else if (mode === 'excerpts') coverage = `Selected excerpts: ${indexes.length} of ${blocks.length} passages, quoted word for word and chosen by the user. Omitted text is marked ${GAP}${optimisedNote}`;
  else if (mode === 'sections') {
    const sectionList = splitSections(blocks);
    const chosen = [...new Set(item.selected)].filter(i => i < sectionList.length).sort((a, b) => a - b);
    sections = { chosen: chosen.length, total: sectionList.length };
    const names = chosen.map(i => sectionList[i].title.replace(/\s+/g, ' ').slice(0, 80)).join('; ');
    coverage = `Selected sections: ${chosen.length} of ${sectionList.length}${names ? ` (${names.length > 400 ? `${names.slice(0, 400)}…` : names})` : ''}, chosen by the user. Omitted text is marked ${GAP}${optimisedNote}`;
  } else if (mode === 'highlights') coverage = `Highlights and notes only; the full text is not included${source.highlights.length || source.notes.trim() ? '' : ' (no highlights or notes are saved for this source)'}`;
  else coverage = 'Metadata only; the content is not included';
  return {
    source: { ...source, content: marks || mode === 'full' ? content : '', mode, coverage, fullTokens },
    passages: blocks.length, picked: indexes.length, sections, removed, savedTokens, fullTokens,
    empty: marks && indexes.length === 0,
  };
}

// ---------- Duplicates ----------

export function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return `${text.length}:${(h >>> 0).toString(36)}`;
}

// Campaign and click-tracking parameters never change the page, so they are ignored
// when comparing addresses. Other parameters are kept, in a stable order.
const TRACKING = /^(utm_[a-z]+|fbclid|gclid|dclid|gbraid|wbraid|msclkid|yclid|mc_cid|mc_eid|igshid|_hsenc|_hsmi|mkt_tok|ref_src|ref_url|spm|si)$/i;
export const comparableUrl = (url: string) => {
  try {
    const u = new URL(url);
    u.hash = '';
    const params = [...u.searchParams].filter(([key]) => !TRACKING.test(key)).sort(([a], [b]) => a.localeCompare(b));
    const search = params.length ? `?${new URLSearchParams(params)}` : '';
    return `${u.hostname.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${search}`.toLocaleLowerCase();
  }
  catch { return url; }
};

// ---------- Near duplicates ----------

// Pages that are mostly the same text (syndicated copies, print versions, a page and its
// update) are found with MinHash over 5-word shingles: 64 numbers per source, computed
// once per text, so comparing 50 sources stays fast.
const SIGNATURE = 64;
const SEEDS = Array.from({ length: SIGNATURE }, (_, i) => [Math.imul(i + 1, 0x9E3779B1) | 1, Math.imul(i + 7, 0x85EBCA77)] as const);
interface Signature { size: number; mins: Uint32Array }
const signatureCache = new Map<string, Signature | null>();

function wordHash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

export function signatureOf(content: string): Signature | null {
  if (signatureCache.has(content)) return signatureCache.get(content)!;
  const words = plain(content).toLocaleLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  let result: Signature | null = null;
  if (words.length >= 30) {
    const shingles = new Set<number>();
    for (let i = 0; i + 5 <= words.length; i++) shingles.add(wordHash(words.slice(i, i + 5).join(' ')));
    const mins = new Uint32Array(SIGNATURE).fill(0xFFFFFFFF);
    for (const s of shingles) {
      for (let k = 0; k < SIGNATURE; k++) {
        const v = (Math.imul(SEEDS[k][0], s) + SEEDS[k][1]) >>> 0;
        if (v < mins[k]) mins[k] = v;
      }
    }
    result = { size: shingles.size, mins };
  }
  if (signatureCache.size > 120) signatureCache.delete(signatureCache.keys().next().value!);
  signatureCache.set(content, result);
  return result;
}

export interface Similarity { of: string; similarity: number; contained: boolean }
export const SIMILAR_THRESHOLD = 0.5;
export const CONTAINED_THRESHOLD = 0.8;

// Maps a source id to an earlier source it largely repeats. Exact duplicates are reported
// by findDuplicates instead. `contained` means the shorter text is mostly inside the other.
export function findSimilar(items: WorkspaceSource[], exact: Map<string, string> = new Map()): Map<string, Similarity> {
  const result = new Map<string, Similarity>();
  const signed = items.map(item => ({ item, sig: exact.has(item.id) ? null : signatureOf(item.source.content) }));
  for (let j = 1; j < signed.length; j++) {
    const b = signed[j];
    if (!b.sig) continue;
    let best: Similarity | null = null;
    for (let i = 0; i < j; i++) {
      const a = signed[i];
      if (!a.sig || exact.has(a.item.id)) continue;
      let same = 0;
      for (let k = 0; k < SIGNATURE; k++) if (a.sig.mins[k] === b.sig.mins[k]) same++;
      const jaccard = same / SIGNATURE;
      // Shared shingles estimated from the Jaccard index and the two set sizes.
      const shared = jaccard * (a.sig.size + b.sig.size) / (1 + jaccard);
      const containment = shared / Math.min(a.sig.size, b.sig.size);
      const contained = jaccard < SIMILAR_THRESHOLD && containment >= CONTAINED_THRESHOLD;
      if ((jaccard >= SIMILAR_THRESHOLD || contained) && (!best || jaccard > best.similarity)) best = { of: a.item.id, similarity: jaccard, contained };
    }
    if (best) result.set(b.item.id, best);
  }
  return result;
}

// Maps a source id to the id of an earlier source with the same address or the same text.
export function findDuplicates(items: WorkspaceSource[]): Map<string, string> {
  const result = new Map<string, string>();
  const byUrl = new Map<string, string>();
  const byText = new Map<string, string>();
  for (const item of items) {
    const url = comparableUrl(item.source.url);
    const text = fingerprint(item.source.content);
    const textKey = text.length >= 200 ? hash(text) : '';
    const match = byUrl.get(url) ?? (textKey ? byText.get(textKey) : undefined);
    if (match) { result.set(item.id, match); continue; }
    byUrl.set(url, item.id);
    if (textKey) byText.set(textKey, item.id);
  }
  return result;
}

// ---------- The package: export text plus a report for the summary panel ----------

export interface SourceReport {
  id: string; sid: string; title: string; mode: ContentMode;
  tokens: number; fullTokens: number; words: number; passages: number; picked: number; sections: { chosen: number; total: number } | null;
  removed: Removed[]; savedTokens: number; empty: boolean;
}
export interface BudgetReport { budget: number; used: number; remaining: number; over: number; largest: SourceReport[] }
export interface PackageReport {
  output: string;
  tokens: number;
  included: SourceReport[];
  excluded: WorkspaceSource[];
  duplicates: Map<string, string>;
  similar: Map<string, Similarity>;
  savedTokens: number;
  removedCount: number;
  budget: BudgetReport | null;
  redaction: RedactionSummary | null;
}

export function buildPackage(ws: Workspace, template?: PromptTemplate, generatedAt = new Date()): PackageReport {
  const included = ws.sources.filter(s => s.included);
  const shared = ws.optimize.boilerplate ? sharedBoilerplate(included) : new Set<string>();
  // Redaction runs on everything the user wrote or collected; the source rules are fixed text.
  const redactor = createRedactor(ws.redact ?? DEFAULT_REDACT);
  const r = redactor.apply;
  const prepared = included.map(item => {
    const p = prepareSource(item, ws.optimize, shared);
    if (!redactor.active) return p;
    const s = p.source;
    return { ...p, source: { ...s, title: r(s.title), url: r(s.url), author: r(s.author), content: r(s.content), notes: r(s.notes), highlights: s.highlights.map(h => ({ quote: r(h.quote), note: r(h.note) })) } };
  });
  const request = {
    objective: r(ws.objective), customInstructions: r(ws.customInstructions), template: template && redactor.active ? { ...template, body: r(template.body) } : template,
    includeHighlights: ws.includeHighlights, includeNotes: ws.includeNotes, sources: prepared.map(p => p.source),
  };
  const reports = prepared.map((p, index): SourceReport => {
    const item = included[index];
    const block = sourceBlock(p.source, index, ws);
    return {
      id: item.id, sid: `S${index + 1}`, title: item.source.title, mode: item.mode,
      tokens: estimateTokens(block), fullTokens: p.fullTokens, words: countWords(p.source.content),
      passages: p.passages, picked: p.picked, sections: p.sections, removed: p.removed, savedTokens: p.savedTokens, empty: p.empty,
    };
  });
  const output = !included.length ? '' : ws.format === 'json' ? buildContextJson(request, generatedAt) : ws.format === 'xml' ? buildContextXml(request, generatedAt) : buildContext(request);
  const duplicates = findDuplicates(ws.sources);
  const tokens = estimateTokens(output);
  const budget = ws.budget > 0 ? {
    budget: ws.budget, used: tokens / ws.budget, remaining: Math.max(0, ws.budget - tokens), over: Math.max(0, tokens - ws.budget),
    largest: [...reports].sort((a, b) => b.tokens - a.tokens).slice(0, 3),
  } : null;
  return {
    output, tokens, included: reports, excluded: ws.sources.filter(s => !s.included), duplicates, similar: findSimilar(ws.sources, duplicates),
    savedTokens: reports.reduce((sum, r) => sum + r.savedTokens, 0),
    removedCount: ws.optimize.enabled ? reports.reduce((sum, r) => sum + r.removed.length, 0) : 0, budget,
    redaction: redactor.active ? redactor.summary() : null,
  };
}
