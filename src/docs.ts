import { comparableUrl } from './workspace';

// Technical documentation collector: from one documentation page, list the pages it links
// to under the same address prefix, so the user can pick which ones to collect. Pages are
// fetched only after the user chooses them, without cookies, two at a time.

export const MAX_DOC_LINKS = 300;
export const MAX_DOC_PAGES = 25;

const SKIP_FILES = /\.(pdf|zip|gz|tgz|tar|7z|exe|dmg|msi|pkg|deb|rpm|png|jpe?g|gif|svg|webp|ico|mp4|mp3|webm|css|js|mjs|json|xml|rss|atom|txt|csv|woff2?|ttf)$/i;

// The folder of the start page: https://example.com/docs/guide/intro → https://example.com/docs/guide/
export function docScope(url: string): string {
  const u = new URL(url);
  return `${u.origin}${u.pathname.replace(/[^/]*$/, '')}`;
}

export function normalizeScope(scope: string, start: string): string {
  const s = new URL(scope.trim(), start);
  if (s.origin !== new URL(start).origin) throw new Error('The address prefix must be on the same website as the start page.');
  return `${s.origin}${s.pathname}`;
}

export interface DocLink { url: string; title: string }

// Links in document order (navigation first, as it appears), limited to http(s) pages under
// the prefix. Fragments are dropped and repeated addresses listed once.
export function documentationLinks(page: Document, pageUrl: string, scope: string): DocLink[] {
  const seen = new Set<string>();
  const links: DocLink[] = [];
  const add = (href: string, title: string) => {
    let u: URL;
    try { u = new URL(href, pageUrl); } catch { return; }
    if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password) return;
    u.hash = '';
    if (!u.href.startsWith(scope) || SKIP_FILES.test(u.pathname)) return;
    const key = comparableUrl(u.href);
    if (seen.has(key) || links.length >= MAX_DOC_LINKS) return;
    seen.add(key);
    links.push({ url: u.href, title: title.replace(/\s+/g, ' ').trim().slice(0, 300) || decodeURIComponent(u.pathname) });
  };
  add(pageUrl, page.querySelector('h1')?.textContent || page.title || '');
  for (const a of page.querySelectorAll<HTMLAnchorElement>('a[href]')) add(a.getAttribute('href')!, a.textContent || a.getAttribute('title') || '');
  return links;
}
