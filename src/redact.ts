// Removes sensitive details from an export before it is copied or downloaded. Runs on
// this device only and never changes saved articles. Each distinct value gets a numbered
// placeholder ([EMAIL 1], [EMAIL 2] …) so an AI can still tell repeated values apart.
// Pattern matching is a safety net, not a guarantee: the user reviews the preview.

export type RedactPattern = 'email' | 'phone' | 'card' | 'secret' | 'ip' | 'id';
export interface RedactOptions { enabled: boolean; patterns: RedactPattern[]; terms: string[] }

export const REDACT_PATTERNS: { id: RedactPattern; label: string; tag: string }[] = [
  { id: 'email', label: 'Email addresses', tag: 'EMAIL' },
  { id: 'phone', label: 'Phone numbers', tag: 'PHONE' },
  { id: 'card', label: 'Payment card numbers (checksum verified)', tag: 'CARD' },
  { id: 'secret', label: 'API keys, access tokens, passwords in settings and private keys', tag: 'SECRET' },
  { id: 'ip', label: 'IP addresses', tag: 'IP' },
  { id: 'id', label: 'US Social Security numbers', tag: 'ID' },
];
export const DEFAULT_REDACT: RedactOptions = { enabled: false, patterns: ['email', 'phone', 'card', 'secret'], terms: [] };
export const MAX_TERMS = 200;

export function validateRedact(value: unknown): RedactOptions {
  if (!value || typeof value !== 'object') return { ...DEFAULT_REDACT, patterns: [...DEFAULT_REDACT.patterns] };
  const v = value as Record<string, unknown>;
  const known = new Set(REDACT_PATTERNS.map(p => p.id));
  const patterns = Array.isArray(v.patterns) ? [...new Set(v.patterns.filter((p): p is RedactPattern => known.has(p as RedactPattern)))] : [...DEFAULT_REDACT.patterns];
  const terms = Array.isArray(v.terms) ? [...new Set(v.terms.filter((t): t is string => typeof t === 'string').map(t => t.trim().slice(0, 200)).filter(t => t.length >= 2))].slice(0, MAX_TERMS) : [];
  return { enabled: typeof v.enabled === 'boolean' ? v.enabled : false, patterns, terms };
}

export const parseTerms = (text: string) => [...new Set(text.split(/\r?\n/).map(t => t.trim()).filter(t => t.length >= 2))].slice(0, MAX_TERMS);

const digits = (text: string) => text.replace(/\D/g, '');
function luhn(number: string): boolean {
  let sum = 0;
  for (let i = 0; i < number.length; i++) {
    let d = Number(number[number.length - 1 - i]);
    if (i % 2) { d *= 2; if (d > 9) d -= 9; }
    sum += d;
  }
  return sum % 10 === 0;
}

interface Detector { tag: string; re: RegExp; valid?: (match: string) => boolean; group?: boolean; key?: (match: string) => string }

const DETECTORS: Record<RedactPattern, Detector[]> = {
  email: [{ tag: 'EMAIL', re: /(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/g, key: m => m.toLocaleLowerCase() }],
  // International (+), bracketed area codes, national trunk prefix (0…) and 3-3-4 numbers.
  // Plain runs of numbers such as years or measurements are left alone.
  phone: [{ tag: 'PHONE', re: /(?<![\w+.-])(?:\+\d{1,3}[ .-]?)?(?:\(\d{1,4}\)[ .-]?)?\d{2,4}(?:[ .-]\d{2,4}){1,4}(?![\w-])/g, key: digits,
    valid: m => { const n = digits(m).length; return n >= 9 && n <= 15 && (/^\+|\(/.test(m) || /^\d{3}[ .-]\d{3}[ .-]\d{4}$/.test(m) || /^0\d{1,4}[ .-]\d/.test(m)); } }],
  card: [{ tag: 'CARD', re: /(?<![\d-])\d(?:[ -]?\d){12,18}(?![\d-])/g, key: digits, valid: m => { const n = digits(m); return n.length >= 13 && n.length <= 19 && luhn(n); } }],
  secret: [
    { tag: 'SECRET', re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
    { tag: 'SECRET', re: /\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
    { tag: 'SECRET', re: /\bsk-(?:[A-Za-z0-9]+-)*[A-Za-z0-9_-]{20,}/g },
    { tag: 'SECRET', re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{22,})\b/g },
    { tag: 'SECRET', re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
    { tag: 'SECRET', re: /\bAIza[0-9A-Za-z_-]{35}\b/g },
    { tag: 'SECRET', re: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
    { tag: 'SECRET', re: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g },
    { tag: 'SECRET', re: /\bBearer\s+([A-Za-z0-9._~+/-]{20,}=*)/dg, group: true },
    { tag: 'SECRET', re: /\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret|secret[_-]?key|secret|password|passwd)\b["']?\s*[:=]\s*["']?([^\s"'<>,;]{8,})/dgi, group: true },
  ],
  ip: [{ tag: 'IP', re: /(?<![\d.])(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![\d.])/g }],
  id: [{ tag: 'ID', re: /(?<![\d-])(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}(?![\d-])/g }],
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface RedactionSummary { total: number; byTag: Record<string, number>; items: { placeholder: string; original: string }[] }

// One redactor is used for a whole export so the same value always gets the same placeholder.
export function createRedactor(options: RedactOptions) {
  const detectors = options.enabled ? options.patterns.flatMap(p => DETECTORS[p] ?? []) : [];
  const terms = options.enabled ? [...options.terms].sort((a, b) => b.length - a.length) : [];
  if (terms.length) detectors.push({ tag: 'REDACTED', re: new RegExp(`(?<![\\p{L}\\p{N}])(?:${terms.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`, 'giu'), key: m => m.toLocaleLowerCase() });
  const assigned = new Map<string, string>();
  const counters: Record<string, number> = {};
  const byTag: Record<string, number> = {};
  const items: RedactionSummary['items'] = [];
  let total = 0;

  function apply(text: string): string {
    if (!detectors.length || !text) return text;
    const found: { start: number; end: number; tag: string; key: string; value: string }[] = [];
    for (const d of detectors) {
      d.re.lastIndex = 0;
      for (const match of text.matchAll(d.re)) {
        const value = d.group ? match[1] : match[0];
        if (!value || (d.valid && !d.valid(value))) continue;
        const start = d.group ? match.indices![1]![0] : match.index!;
        found.push({ start, end: start + value.length, tag: d.tag, key: `${d.tag}:${d.key ? d.key(value) : value}`, value });
      }
    }
    if (!found.length) return text;
    found.sort((a, b) => a.start - b.start || b.end - a.end);
    let out = '';
    let at = 0;
    for (const f of found) {
      if (f.start < at) continue; // overlaps an earlier, longer match
      let placeholder = assigned.get(f.key);
      if (!placeholder) {
        counters[f.tag] = (counters[f.tag] ?? 0) + 1;
        placeholder = `[${f.tag} ${counters[f.tag]}]`;
        assigned.set(f.key, placeholder);
        if (items.length < 500) items.push({ placeholder, original: f.value });
      }
      out += text.slice(at, f.start) + placeholder;
      at = f.end;
      total++;
      byTag[f.tag] = (byTag[f.tag] ?? 0) + 1;
    }
    return out + text.slice(at);
  }
  return { apply, active: detectors.length > 0, summary: (): RedactionSummary => ({ total, byTag: { ...byTag }, items: [...items] }) };
}

export const redactText = (text: string, options: RedactOptions) => createRedactor(options).apply(text);
