import type { Article } from './model';

const heading = (text: string) => text.replace(/[\r\n]+/g, ' ').replace(/([\\`*_{}\[\]<>#])/g, '\\$1');
const quote = (text: string) => text.split(/\r?\n/).map(line => `> ${line}`).join('\n');

export function articleMarkdown(article: Article): string {
  const parts = [`# ${heading(article.title)}`, `Source: <${article.url.replace(/>/g, '%3E')}>`, `Saved: ${new Date(article.savedAt).toISOString()}`];
  if (article.byline) parts.push(`Author: ${heading(article.byline)}`);
  if (article.tags.length) parts.push(`Tags: ${article.tags.map(heading).join(', ')}`);
  if (article.notes.trim()) parts.push(`## Personal notes\n\n${article.notes}`);
  if (article.annotations.length) parts.push(`## Saved highlights\n\n${article.annotations.map(h => `${quote(h.quote)}${h.note.trim() ? `\n\nPersonal note: ${h.note}` : ''}`).join('\n\n')}`);
  parts.push(`## Saved source text\n\n${article.text || 'Bookmark only; no offline text saved.'}`);
  return parts.join('\n\n') + '\n';
}


export function downloadMarkdown(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
