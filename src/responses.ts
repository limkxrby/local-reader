// AI responses the user pastes or imports by hand, kept on this device next to the
// research they answer. Local Reader never contacts an AI assistant to fetch them.

export interface AiResponse {
  id: string;
  title: string;
  assistant: string;     // free text, e.g. "Claude" or "Ollama (llama3.2)"
  prompt: string;        // the question asked, optional
  content: string;       // the response, shown as plain text
  collectionId: string;  // optional link to a research collection
  packageId: string;     // optional link to the context package it answers
  // The sources the citation ids referred to when the response was linked or imported.
  // Kept with the response so later changes to a package never remap [S1] silently.
  sources: CitedSource[];
  respondedAt: number;   // when the answer was given (defaults to the import time)
  createdAt: number;
  updatedAt: number;
}

export interface CitedSource { id: string; title: string; url: string }

export const MAX_RESPONSES = 5000;
export const MAX_CITED_SOURCES = 200;

export function validateSources(value: unknown): CitedSource[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_CITED_SOURCES) throw new Error('Invalid response sources.');
  const ids = new Set<string>();
  return value.map(item => {
    const v = (item ?? {}) as Record<string, unknown>;
    if (typeof v.id !== 'string' || !/^S\d{1,3}$/.test(v.id) || ids.has(v.id)) throw new Error('Invalid response source id.');
    ids.add(v.id);
    const title = typeof v.title === 'string' ? v.title.slice(0, 1000) : '';
    let url = typeof v.url === 'string' ? v.url.slice(0, 20_000) : '';
    // Only web addresses and local file names are kept; anything else is dropped.
    if (url && !/^(https?:\/\/|file:\/\/\/)/i.test(url)) url = '';
    return { id: v.id, title, url };
  });
}
export const MAX_RESPONSE_LENGTH = 2_000_000;
export const MAX_IMPORT_FILES = 50;

const isTime = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const text = (value: unknown, max: number, field: string, fallback = '') => {
  const v = value ?? fallback;
  if (typeof v !== 'string' || v.length > max) throw new Error(`Invalid response ${field}.`);
  return v;
};

export function validateResponse(value: unknown): AiResponse {
  if (!value || typeof value !== 'object') throw new Error('Invalid AI response.');
  const r = value as Record<string, unknown>;
  if (typeof r.id !== 'string' || !r.id || r.id.length > 100) throw new Error('Invalid response id.');
  const title = text(r.title, 500, 'title').trim();
  const content = text(r.content, MAX_RESPONSE_LENGTH, 'text');
  if (!title) throw new Error('A response needs a title.');
  if (!content.trim()) throw new Error('A response needs some text.');
  if (!isTime(r.createdAt) || !isTime(r.updatedAt)) throw new Error('Invalid response dates.');
  return {
    id: r.id, title, content, assistant: text(r.assistant, 200, 'assistant').trim(), prompt: text(r.prompt, 100_000, 'prompt'),
    collectionId: text(r.collectionId, 100, 'collection'), packageId: text(r.packageId, 100, 'package'), sources: validateSources(r.sources),
    respondedAt: isTime(r.respondedAt) ? r.respondedAt : r.createdAt, createdAt: r.createdAt, updatedAt: r.updatedAt,
  };
}

export function newResponse(fields: Partial<Omit<AiResponse, 'id' | 'createdAt' | 'updatedAt'>> & { title: string; content: string }): AiResponse {
  const now = Date.now();
  return validateResponse({ assistant: '', prompt: '', collectionId: '', packageId: '', sources: [], respondedAt: now, ...fields, id: crypto.randomUUID(), createdAt: now, updatedAt: now });
}

// Reads a .md or .txt file: optional front matter (title, assistant, model, date, prompt and
// source lines such as S1: "Title | https://…"), otherwise the first heading or the file name
// is the title. Nothing is executed or rendered.
export function parseResponseFile(name: string, raw: string): Pick<AiResponse, 'title' | 'assistant' | 'prompt' | 'content' | 'respondedAt' | 'sources'> {
  if (raw.length > MAX_RESPONSE_LENGTH) throw new Error(`“${name}” is larger than 2 MB.`);
  let body = raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const meta: Record<string, string> = {};
  const front = body.match(/^---\n([\s\S]*?)\n---\n?/);
  if (front) {
    for (const row of front[1].split('\n')) {
      const m = row.match(/^([A-Za-z_][A-Za-z0-9_]*):\s*(.*)$/);
      if (!m) continue;
      let value = m[2].trim();
      if (/^".*"$/.test(value)) { try { value = JSON.parse(value); } catch { value = value.slice(1, -1); } }
      else value = value.replace(/^'(.*)'$/, '$1');
      meta[/^S\d{1,3}$/.test(m[1]) ? m[1] : m[1].toLocaleLowerCase()] = value;
    }
    body = body.slice(front[0].length);
  }
  body = body.trim();
  if (!body) throw new Error(`“${name}” has no text.`);
  const heading = body.match(/^#\s+(.+)$/m)?.[1];
  const title = (meta.title || heading || name.replace(/\.(md|markdown|txt)$/i, '') || 'AI response').slice(0, 500);
  const assistant = [meta.assistant || meta.platform, meta.model && !(meta.assistant || '').includes(meta.model) ? `(${meta.model})` : ''].filter(Boolean).join(' ').slice(0, 200);
  const date = Date.parse(meta.date || meta.created || '');
  const sources = Object.keys(meta).filter(k => /^S\d{1,3}$/.test(k)).slice(0, MAX_CITED_SOURCES).map(id => {
    const [title, url = ''] = meta[id].split(/\s+\|\s+(?=\S+$)/);
    return { id, title, url };
  });
  return { title, assistant, prompt: (meta.prompt || '').slice(0, 100_000), content: body, respondedAt: Number.isFinite(date) ? date : Date.now(), sources: validateSources(sources) };
}

// Citation ids such as [S1] or [S2, S5] in the order they first appear.
export function citedIds(content: string): string[] {
  const ids = new Set<string>();
  for (const group of content.matchAll(/\[(S\d{1,3}(?:\s*[,;]\s*S\d{1,3})*)\]/g)) {
    for (const id of group[1].split(/\s*[,;]\s*/)) ids.add(id);
  }
  return [...ids];
}

const oneLine = (value: string) => value.replace(/[\r\n]+/g, ' ').trim();
export function responseMarkdown(r: AiResponse, extras: { collection?: string; packageName?: string } = {}): string {
  const front = ['---', `title: ${JSON.stringify(r.title)}`];
  if (r.assistant) front.push(`assistant: ${JSON.stringify(r.assistant)}`);
  front.push(`date: ${new Date(r.respondedAt).toISOString()}`);
  if (extras.collection) front.push(`collection: ${JSON.stringify(extras.collection)}`);
  if (extras.packageName) front.push(`package: ${JSON.stringify(extras.packageName)}`);
  for (const source of r.sources) front.push(`${source.id}: ${JSON.stringify(source.url ? `${source.title} | ${source.url}` : source.title)}`);
  front.push('---');
  const parts = [front.join('\n'), `# ${oneLine(r.title)}`];
  if (r.prompt.trim()) parts.push(`## Prompt\n\n${r.prompt.trim()}`);
  parts.push(`## Response\n\n${r.content.trim()}`);
  return parts.join('\n\n') + '\n';
}

// The citation ids of a package's export: its included sources in order.
export function packageSources(pkg: { sources: { included: boolean; title: string; url: string }[] }): CitedSource[] {
  return pkg.sources.filter(s => s.included).map((s, i) => ({ id: `S${i + 1}`, title: s.title, url: s.url }));
}
export const sameSources = (a: CitedSource[], b: CitedSource[]) => a.length === b.length && a.every((s, i) => s.id === b[i].id && s.url === b[i].url && s.title === b[i].title);
