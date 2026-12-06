import { sourceFromArticle, type ContextSource } from './context';
import { isExportFormat, type ExportFormat } from './formats';
import type { Article } from './model';
import { DEFAULT_REDACT, validateRedact } from './redact';
import { CONTENT_MODES, DEFAULT_OPTIMIZE, MAX_BUDGET, MAX_SOURCES, blocksOf, fingerprint, hash, splitSections, type ContentMode, type OptimizeOptions, type Workspace, type WorkspaceSource } from './workspace';

// Research collections and saved context packages. Both are stored locally and
// included in backups. A collection only references articles by address: removing
// an article from a collection never deletes the saved article.

export interface Collection {
  id: string;
  name: string;
  description: string;
  articleUrls: string[];
  createdAt: number;
  updatedAt: number;
  archived: boolean;
}

export const MAX_COLLECTIONS = 500;
export const MAX_COLLECTION_ITEMS = 10_000;
export const MAX_PACKAGES = 1000;
export const SUGGESTED_COLLECTIONS = ['Market Research', 'AI and Automation', 'Software Documentation', 'Business Ideas', 'Academic Research', 'Personal Knowledge Base'];

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const httpUrl = (value: unknown) => {
  if (typeof value !== 'string' || value.length > 20_000) return false;
  try { const url = new URL(value); return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password; } catch { return false; }
};

export function validateCollection(value: unknown): Collection {
  if (!value || typeof value !== 'object') throw new Error('Invalid collection.');
  const c = value as Record<string, unknown>;
  if (typeof c.id !== 'string' || !c.id || c.id.length > 100) throw new Error('Invalid collection id.');
  if (typeof c.name !== 'string' || !c.name.trim() || c.name.length > 200) throw new Error('A collection needs a name of up to 200 characters.');
  const description = c.description ?? '';
  if (typeof description !== 'string' || description.length > 2000) throw new Error('A collection description can be up to 2,000 characters.');
  if (!Array.isArray(c.articleUrls) || c.articleUrls.length > MAX_COLLECTION_ITEMS || !c.articleUrls.every(httpUrl)) throw new Error('Invalid collection articles.');
  if (!isTime(c.createdAt) || !isTime(c.updatedAt)) throw new Error('Invalid collection dates.');
  const archived = c.archived ?? false;
  if (typeof archived !== 'boolean') throw new Error('Invalid collection state.');
  return { id: c.id, name: c.name.trim(), description: description.trim(), articleUrls: [...new Set(c.articleUrls as string[])], createdAt: c.createdAt, updatedAt: c.updatedAt, archived };
}

export function newCollection(name: string, description = ''): Collection {
  const now = Date.now();
  return validateCollection({ id: crypto.randomUUID(), name, description, articleUrls: [], createdAt: now, updatedAt: now, archived: false });
}

// ---------- Context packages ----------

// "live": sources from the library are stored as references and read again when the
// package is opened. "snapshot": the exact text at save time is stored.
export type PackageStorage = 'live' | 'snapshot';

export interface PackageSource {
  kind: 'reference' | 'snapshot';
  url: string;
  title: string;
  included: boolean;
  mode: ContentMode;
  selected: number[];
  selectedKeys: string[];  // passages or section titles chosen, to find them again if the text changes
  fingerprint: string;     // of the title, text, highlights and notes at save time
  source?: ContextSource;  // snapshots only
}

export interface PackageSettings {
  objective: string;
  promptId: string;
  customInstructions: string;
  includeHighlights: boolean;
  includeNotes: boolean;
  budget: number;
  optimize: OptimizeOptions;
  format: ExportFormat;
}

export interface ContextPackage {
  id: string;
  name: string;
  collectionId: string;
  storage: PackageStorage;
  createdAt: number;
  updatedAt: number;
  settings: PackageSettings;
  sources: PackageSource[];
}

const str = (value: unknown, max: number, field: string) => {
  if (typeof value !== 'string' || value.length > max) throw new Error(`Invalid package ${field}.`);
  return value;
};

// PDFs added from this computer are kept as snapshots under a file: name.
const localFile = (value: unknown) => typeof value === 'string' && value.length <= 2000 && value.startsWith('file:///');

function validateSnapshot(value: unknown): ContextSource {
  if (!value || typeof value !== 'object') throw new Error('Invalid package snapshot.');
  const s = value as Record<string, unknown>;
  if (!httpUrl(s.url) && !localFile(s.url)) throw new Error('Invalid package snapshot address.');
  if (!Array.isArray(s.highlights) || s.highlights.length > 5000) throw new Error('Invalid package highlights.');
  return {
    title: str(s.title, 10_000, 'title'), url: s.url as string, author: str(s.author ?? '', 10_000, 'author'), published: str(s.published ?? '', 200, 'date'),
    captured: isTime(s.captured) ? s.captured : 0, content: str(s.content, 5_000_000, 'content'), notes: str(s.notes ?? '', 1_000_000, 'notes'),
    highlights: s.highlights.map(h => {
      if (!h || typeof h !== 'object') throw new Error('Invalid package highlight.');
      const v = h as Record<string, unknown>;
      return { quote: str(v.quote, 50_000, 'highlight'), note: str(v.note ?? '', 50_000, 'highlight note') };
    }),
  };
}

function validateSettingsBlock(value: unknown): PackageSettings {
  if (!value || typeof value !== 'object') throw new Error('Invalid package settings.');
  const s = value as Record<string, unknown>;
  const o = (s.optimize ?? {}) as Record<string, unknown>;
  const flag = (v: unknown, d: boolean) => { if (v === undefined) return d; if (typeof v !== 'boolean') throw new Error('Invalid package settings.'); return v; };
  const budget = s.budget ?? 0;
  if (typeof budget !== 'number' || !Number.isInteger(budget) || budget < 0 || budget > MAX_BUDGET) throw new Error('Invalid package budget.');
  return {
    objective: str(s.objective ?? '', 1000, 'objective'), promptId: str(s.promptId ?? 'none', 200, 'prompt') || 'none',
    customInstructions: str(s.customInstructions ?? '', 20_000, 'instructions'),
    includeHighlights: flag(s.includeHighlights, true), includeNotes: flag(s.includeNotes, true), budget,
    optimize: { enabled: flag(o.enabled, false), duplicates: flag(o.duplicates, DEFAULT_OPTIMIZE.duplicates), whitespace: flag(o.whitespace, DEFAULT_OPTIMIZE.whitespace), boilerplate: flag(o.boilerplate, DEFAULT_OPTIMIZE.boilerplate) },
    format: isExportFormat(s.format) ? s.format : 'markdown',
  };
}

export function validatePackage(value: unknown): ContextPackage {
  if (!value || typeof value !== 'object') throw new Error('Invalid context package.');
  const p = value as Record<string, unknown>;
  if (typeof p.id !== 'string' || !p.id || p.id.length > 100) throw new Error('Invalid package id.');
  if (typeof p.name !== 'string' || !p.name.trim() || p.name.length > 200) throw new Error('A package needs a name of up to 200 characters.');
  if (p.storage !== 'live' && p.storage !== 'snapshot') throw new Error('Invalid package type.');
  if (!isTime(p.createdAt) || !isTime(p.updatedAt)) throw new Error('Invalid package dates.');
  if (!Array.isArray(p.sources) || !p.sources.length || p.sources.length > MAX_SOURCES) throw new Error(`A package holds 1 to ${MAX_SOURCES} sources.`);
  const sources = p.sources.map((value): PackageSource => {
    if (!value || typeof value !== 'object') throw new Error('Invalid package source.');
    const s = value as Record<string, unknown>;
    if (s.kind !== 'reference' && s.kind !== 'snapshot') throw new Error('Invalid package source type.');
    if (!httpUrl(s.url) && !(s.kind === 'snapshot' && localFile(s.url))) throw new Error('Invalid package source address.');
    if (!CONTENT_MODES.some(m => m.id === s.mode)) throw new Error('Invalid package content mode.');
    const selected = s.selected ?? [];
    if (!Array.isArray(selected) || selected.length > 100_000 || !selected.every(n => Number.isInteger(n) && n >= 0)) throw new Error('Invalid package selection.');
    const keys = s.selectedKeys ?? [];
    if (!Array.isArray(keys) || keys.length > 100_000 || !keys.every(k => typeof k === 'string' && k.length <= 100)) throw new Error('Invalid package selection.');
    if (typeof (s.included ?? true) !== 'boolean') throw new Error('Invalid package source state.');
    const snapshot = s.kind === 'snapshot' ? validateSnapshot(s.source) : undefined;
    return { kind: s.kind, url: s.url as string, title: str(s.title ?? '', 10_000, 'source title'), included: (s.included ?? true) as boolean, mode: s.mode as ContentMode,
      selected: selected as number[], selectedKeys: keys as string[], fingerprint: str(s.fingerprint ?? '', 100, 'fingerprint'), ...(snapshot ? { source: snapshot } : {}) };
  });
  return { id: p.id, name: p.name.trim(), collectionId: str(p.collectionId ?? '', 100, 'collection'), storage: p.storage, createdAt: p.createdAt, updatedAt: p.updatedAt, settings: validateSettingsBlock(p.settings), sources };
}

export const contentFingerprint = (content: string) => hash(fingerprint(content));
// Everything a live reference contributes to the export, so any change is reported.
export const sourceFingerprint = (source: ContextSource) => hash([source.title, source.content, source.notes, ...source.highlights.map(h => `${h.quote}\u0000${h.note}`)].join('\u0001'));

// Keys that identify the chosen passages or sections independently of their position.
function selectionKeys(item: WorkspaceSource): string[] {
  const blocks = blocksOf(item.source.content);
  if (item.mode === 'excerpts') return item.selected.filter(i => i < blocks.length).map(i => contentFingerprint(blocks[i].text));
  if (item.mode === 'sections') { const sections = splitSections(blocks); return item.selected.filter(i => i < sections.length).map(i => contentFingerprint(sections[i].title)); }
  return [];
}

function indexesFromKeys(item: WorkspaceSource, keys: string[]): { selected: number[]; lost: number } {
  const blocks = blocksOf(item.source.content);
  const candidates = item.mode === 'sections' ? splitSections(blocks).map(s => contentFingerprint(s.title)) : blocks.map(b => contentFingerprint(b.text));
  const used = new Set<number>();
  for (const key of keys) {
    const index = candidates.findIndex((candidate, i) => candidate === key && !used.has(i));
    if (index >= 0) used.add(index);
  }
  return { selected: [...used].sort((a, b) => a - b), lost: keys.length - used.size };
}

export type SnapshotReason = 'not-saved' | 'edited' | 'differs' | 'chosen';
export interface PackagePlan { pkg: ContextPackage; references: number; snapshots: { title: string; reason: SnapshotReason }[] }

// A source becomes a live reference only when its exact text is the saved library copy.
// Pages that are not saved, were edited here, or differ from the saved copy are snapshots,
// so opening the package never silently substitutes different text.
export function packageFromWorkspace(ws: Workspace, options: { id?: string; name: string; collectionId: string; storage: PackageStorage; createdAt?: number }, library: Article[]): PackagePlan {
  const saved = new Map(library.filter(a => !a.deleted && a.text).map(a => [a.url, a]));
  const snapshots: PackagePlan['snapshots'] = [];
  let references = 0;
  const sources = ws.sources.map((item): PackageSource => {
    const base = { url: item.source.url, title: item.source.title, included: item.included, mode: item.mode, selected: item.selected, selectedKeys: selectionKeys(item), fingerprint: sourceFingerprint(item.source) };
    const article = saved.get(item.source.url);
    let reason: SnapshotReason | '' = options.storage === 'snapshot' ? 'chosen' : '';
    if (!reason && !article) reason = 'not-saved';
    if (!reason && item.original) reason = 'edited';
    if (!reason && sourceFromArticle(article!).content !== item.source.content) reason = 'differs';
    if (!reason) { references++; return { kind: 'reference', ...base }; }
    if (reason !== 'chosen') snapshots.push({ title: item.source.title, reason });
    return { kind: 'snapshot', ...base, source: item.source };
  });
  const now = Date.now();
  const pkg = validatePackage({
    id: options.id ?? crypto.randomUUID(), name: options.name, collectionId: options.collectionId, storage: options.storage,
    createdAt: options.createdAt ?? now, updatedAt: now, sources,
    settings: { objective: ws.objective, promptId: ws.promptId, customInstructions: ws.customInstructions, includeHighlights: ws.includeHighlights, includeNotes: ws.includeNotes, budget: ws.budget, optimize: ws.optimize, format: ws.format },
  });
  return { pkg, references, snapshots };
}

export type SourceStatus = 'snapshot' | 'unchanged' | 'changed' | 'missing';
export interface ResolvedSource { title: string; url: string; status: SourceStatus; lostSelections: number; item: WorkspaceSource | null }

// Re-reads live references from the library and reports what changed, so the user
// decides before anything is loaded.
export function resolvePackage(pkg: ContextPackage, library: Article[]): ResolvedSource[] {
  const saved = new Map(library.filter(a => !a.deleted && a.text).map(a => [a.url, a]));
  return pkg.sources.map(s => {
    const base = { id: crypto.randomUUID(), included: s.included, mode: s.mode };
    if (s.kind === 'snapshot') return { title: s.title, url: s.url, status: 'snapshot', lostSelections: 0, item: { ...base, selected: s.selected, source: s.source! } };
    const article = saved.get(s.url);
    if (!article) return { title: s.title, url: s.url, status: 'missing', lostSelections: 0, item: null };
    const source = sourceFromArticle(article);
    if (sourceFingerprint(source) === s.fingerprint) return { title: source.title, url: s.url, status: 'unchanged', lostSelections: 0, item: { ...base, selected: s.selected, source } };
    const item: WorkspaceSource = { ...base, selected: [], source };
    const { selected, lost } = s.mode === 'excerpts' || s.mode === 'sections' ? indexesFromKeys(item, s.selectedKeys) : { selected: [], lost: 0 };
    return { title: source.title, url: s.url, status: 'changed', lostSelections: lost, item: { ...item, selected } };
  });
}

export function workspaceFromPackage(pkg: ContextPackage, resolved: ResolvedSource[]): Workspace {
  // Redaction settings are not stored in packages (custom terms can be sensitive); the caller keeps its own.
  return { ...pkg.settings, redact: validateRedact(DEFAULT_REDACT), sources: resolved.flatMap(r => r.item ? [r.item] : []) };
}
