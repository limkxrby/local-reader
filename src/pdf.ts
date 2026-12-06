import type { ContextSource } from './context';

// PDF text extraction with Mozilla pdf.js, loaded only when a PDF is read. Runs in this
// page and a local worker; no fonts, scripts or forms in the PDF are executed and nothing
// is uploaded. Scanned PDFs without a text layer are reported, not guessed (no OCR).

export const MAX_PDF_BYTES = 50_000_000;
export const MAX_PDF_PAGES = 2000;

interface TextItem { str: string; hasEOL: boolean; transform: number[]; height: number }

// Groups positioned text into lines and paragraphs. A paragraph ends where the vertical
// gap is clearly larger than the line height. Hyphenated line breaks are joined.
export function pageText(items: TextItem[]): string {
  const lines: { text: string; y: number; height: number }[] = [];
  let current = { text: '', y: NaN, height: 0 };
  const flush = () => { if (current.text.trim()) lines.push({ ...current, text: current.text.replace(/\s+/g, ' ').trim() }); current = { text: '', y: NaN, height: 0 }; };
  for (const item of items) {
    const y = item.transform?.[5] ?? NaN;
    if (current.text && Number.isFinite(current.y) && Number.isFinite(y) && Math.abs(y - current.y) > Math.max(2, (item.height || current.height) * 0.6)) flush();
    if (!current.text) { current.y = y; current.height = item.height || 0; }
    current.text += item.str;
    current.height = Math.max(current.height, item.height || 0);
    if (item.hasEOL) flush();
  }
  flush();
  const paragraphs: string[] = [];
  let buffer = '';
  lines.forEach((line, i) => {
    const previous = lines[i - 1];
    const gap = previous ? previous.y - line.y : 0;
    if (buffer && previous && (gap > Math.max(previous.height, line.height) * 1.7 || gap < 0)) { paragraphs.push(buffer); buffer = ''; }
    buffer = !buffer ? line.text : /[A-Za-z]-$/.test(buffer) && /^[a-z]/.test(line.text) ? buffer.slice(0, -1) + line.text : `${buffer} ${line.text}`;
  });
  if (buffer) paragraphs.push(buffer);
  // PDF text is plain text: characters that would start Markdown headings, quotes or fences are escaped.
  return paragraphs.map(p => p.replace(/^(#{1,6}\s|>|```|~~~)/, m => `\\${m}`)).join('\n\n');
}

// PDF dates look like D:20240115093000+01'00'.
export function pdfDate(value: unknown): string {
  const m = typeof value === 'string' ? value.match(/^D:(\d{4})(\d{2})?(\d{2})?/) : null;
  return m ? [m[1], m[2] ?? '01', m[3] ?? '01'].join('-') : '';
}

export async function pdfToSource(data: ArrayBuffer, meta: { url: string; name: string }, signal?: AbortSignal): Promise<ContextSource> {
  if (data.byteLength > MAX_PDF_BYTES) throw new Error('This PDF is larger than 50 MB.');
  const bytes = new Uint8Array(data);
  if (new TextDecoder().decode(bytes.subarray(0, 1024)).indexOf('%PDF-') < 0) throw new Error('This file is not a PDF.');
  // The legacy build includes polyfills: the modern build needs very recent Chrome versions
  // (it calls Promise.try and Map.prototype.getOrInsertComputed without a fallback).
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdf.worker.min.mjs', location.href).href;
  // No WebAssembly (the extension's security policy does not allow it) and no font loading.
  const task = pdfjs.getDocument({ data: bytes, useWasm: false, disableFontFace: true, enableXfa: false, disableAutoFetch: true, stopAtErrors: false });
  signal?.addEventListener('abort', () => void task.destroy(), { once: true });
  let doc;
  try { doc = await task.promise; }
  catch (error) {
    if (signal?.aborted) throw new Error('Stopped.');
    if ((error as { name?: string })?.name === 'PasswordException') throw new Error('This PDF is password-protected. Local Reader does not open protected files.');
    throw new Error('This PDF could not be read. It may be damaged.');
  }
  try {
    const info = (await doc.getMetadata().catch(() => null))?.info as Record<string, unknown> | undefined;
    const pages: string[] = [];
    const count = Math.min(doc.numPages, MAX_PDF_PAGES);
    for (let n = 1; n <= count; n++) {
      if (signal?.aborted) throw new Error('Stopped.');
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      pages.push(pageText(content.items.flatMap(i => 'str' in i ? [i as TextItem] : [])));
      page.cleanup();
    }
    if (!pages.some(p => p.trim())) throw new Error('This PDF has no text layer. It may be a scanned image; Local Reader does not run text recognition (OCR).');
    const skipped = doc.numPages > count ? `\n\n[${doc.numPages - count} more pages were not read: the limit is ${MAX_PDF_PAGES} pages.]` : '';
    const title = typeof info?.Title === 'string' && info.Title.trim() ? info.Title.trim() : meta.name.replace(/\.pdf$/i, '');
    return {
      title: title.slice(0, 500), url: meta.url, author: typeof info?.Author === 'string' ? info.Author.trim().slice(0, 500) : '',
      published: pdfDate(info?.CreationDate), captured: Date.now(),
      // Each page is a section, so "Custom sections" can pick pages.
      content: pages.map((text, i) => `## Page ${i + 1}\n\n${text.trim() || '(No text on this page.)'}`).join('\n\n') + skipped,
      highlights: [], notes: '',
    };
  } finally { await task.destroy(); }
}

// A PDF open in a tab is downloaded again with cookies left out, under the site access
// the user granted for this collection. Sign-in-only PDFs therefore fail rather than leak.
// Downloads a PDF tab's file again, without cookies or referrer. Only http(s) addresses are
// accepted, redirects are not followed (no other address is contacted), and the size limit is
// enforced while reading, so an oversized file is never held in memory in full.
export async function fetchPdf(url: string, signal?: AbortSignal): Promise<ArrayBuffer> {
  let address: URL;
  try { address = new URL(url); } catch { throw new Error('This PDF address is not valid.'); }
  if (!['http:', 'https:'].includes(address.protocol) || address.username || address.password) throw new Error('Only PDFs on http or https websites can be collected.');
  const timeout = AbortSignal.timeout(60_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let response: Response;
  try { response = await fetch(address.href, { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store', redirect: 'manual', signal: combined }); }
  catch { throw new Error(signal?.aborted ? 'Cancelled.' : timeout.aborted ? 'The PDF took longer than 60 seconds to download.' : 'The PDF could not be downloaded. It may need you to sign in.'); }
  if (response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)) throw new Error('This PDF address redirects to another page, so it was not read.');
  if (!response.ok) throw new Error(`The site returned HTTP ${response.status}.`);
  if (Number(response.headers.get('content-length')) > MAX_PDF_BYTES) throw new Error('This PDF is larger than 50 MB.');
  if (!response.body) return new ArrayBuffer(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_PDF_BYTES) throw new Error('This PDF is larger than 50 MB.');
      chunks.push(chunk.value);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('50 MB')) throw error;
    throw new Error(signal?.aborted ? 'Cancelled.' : timeout.aborted ? 'The PDF took longer than 60 seconds to download.' : 'The PDF download was interrupted.');
  } finally { await reader.cancel().catch(() => {}); }
  const data = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { data.set(c, at); at += c.byteLength; }
  return data.buffer;
}

export const localPdfUrl = (name: string) => `file:///${encodeURIComponent(name.slice(0, 200))}`;
