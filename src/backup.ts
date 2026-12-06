import { MAX_COLLECTIONS, MAX_PACKAGES, validateCollection, validatePackage, type Collection, type ContextPackage } from './collections';
import { parseBackupContents, type BackupContents } from './model';
import { MAX_RESPONSES, validateResponse, type AiResponse } from './responses';

// Full 2.0 backup: articles, prompts and AI settings (model.ts) plus research
// collections, saved context packages and AI responses. The format stays version 3 with optional
// keys, so Local Reader 1.x can still restore the articles from a 2.0 backup.
export interface FullBackup extends BackupContents { collections: Collection[]; packages: ContextPackage[]; responses: AiResponse[] }

function list<T>(value: unknown, max: number, label: string, validate: (value: unknown) => T, id: (item: T) => string): T[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max) throw new Error(`This backup has an invalid ${label} list.`);
  const items = value.map(item => {
    try { return validate(item); } catch (error) { throw new Error(`This backup has an invalid ${label}: ${error instanceof Error ? error.message : 'unreadable record'}`); }
  });
  if (new Set(items.map(id)).size !== items.length) throw new Error(`This backup repeats a ${label} id.`);
  return items;
}

export function parseFullBackup(text: string): FullBackup {
  let data: Record<string, unknown>;
  try { data = JSON.parse(text); } catch { throw new Error('This file is not valid JSON. Choose a Local Reader backup.'); }
  const base = parseBackupContents(data);
  return {
    ...base,
    collections: list(data.collections, MAX_COLLECTIONS, 'collection', validateCollection, c => c.id),
    packages: list(data.contextPackages, MAX_PACKAGES, 'context package', validatePackage, p => p.id),
    responses: list(data.aiResponses, MAX_RESPONSES, 'AI response', validateResponse, r => r.id),
  };
}
