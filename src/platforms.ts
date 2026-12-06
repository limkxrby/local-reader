// AI platform shortcuts. Local Reader only opens a new tab at the address below after a
// user click; it never injects text, submits prompts or reads anything from these sites.

export const PLATFORMS = [
  { id: 'chatgpt', name: 'ChatGPT', url: 'https://chatgpt.com/' },
  { id: 'claude', name: 'Claude', url: 'https://claude.ai/new' },
  { id: 'gemini', name: 'Gemini', url: 'https://gemini.google.com/app' },
  { id: 'grok', name: 'Grok', url: 'https://grok.com/' },
  { id: 'perplexity', name: 'Perplexity', url: 'https://www.perplexity.ai/' },
] as const;

export type PlatformId = typeof PLATFORMS[number]['id'] | 'custom' | 'none';
export const PLATFORM_IDS: PlatformId[] = [...PLATFORMS.map(p => p.id), 'custom', 'none'];

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// HTTPS only, except plain HTTP for a model UI running on this computer.
// Rejects javascript:, data:, file:, chrome: and other schemes, and embedded credentials.
export function validateCustomPlatformUrl(value: string): string {
  const input = value.trim();
  if (!input) throw new Error('Enter the web address of your AI assistant.');
  if (input.length > 2000) throw new Error('That address is too long.');
  let url: URL;
  try { url = new URL(input); } catch { throw new Error('Enter a full address starting with https://'); }
  const local = LOCAL_HOSTS.has(url.hostname) || url.hostname.endsWith('.localhost');
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new Error('Only https:// addresses are allowed (http:// only for localhost).');
  }
  if (url.username || url.password) throw new Error('Addresses with a user name or password are not allowed.');
  return url.href;
}

export interface PlatformTarget { name: string; url: string }

export function platformTarget(id: PlatformId, customName: string, customUrl: string): PlatformTarget | null {
  if (id === 'none') return null;
  if (id === 'custom') {
    try { return { name: customName.trim() || 'Custom AI', url: validateCustomPlatformUrl(customUrl) }; }
    catch { return null; }
  }
  const platform = PLATFORMS.find(p => p.id === id);
  return platform ? { name: platform.name, url: platform.url } : null;
}
