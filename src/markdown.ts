// Converts already-sanitised article HTML (see sanitize.ts) into readable Markdown.
// Only the tags the sanitiser allows are handled; anything else contributes its text.

const BLOCKS = new Set(['P', 'DIV', 'SECTION', 'ARTICLE', 'FIGURE', 'FIGCAPTION', 'HEADER', 'FOOTER', 'MAIN', 'ASIDE', 'CAPTION']);

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const longestRun = (text: string, char: string) => Math.max(0, ...(text.match(new RegExp(`${char === '`' ? '`' : '~'}+`, 'g')) ?? []).map(run => run.length));

function children(node: Node): string {
  let out = '';
  for (const child of Array.from(node.childNodes)) out += convert(child);
  return out;
}

function wrap(marker: string, inner: string): string {
  if (!inner.trim() || inner.includes('\n')) return inner;
  const lead = inner.match(/^\s*/)![0];
  const trail = inner.match(/\s*$/)![0];
  return `${lead}${marker}${inner.trim()}${marker}${trail}`;
}

function link(element: Element): string {
  const text = oneLine(children(element));
  const href = element.getAttribute('href') || '';
  if (!/^https?:\/\//i.test(href)) return text;
  const safeHref = href.replace(/[()\s<>]/g, char => encodeURIComponent(char));
  if (!text || text === href) return `<${safeHref}>`;
  return `[${text.replace(/([[\]])/g, '\\$1')}](${safeHref})`;
}

function inlineCode(element: Element): string {
  const text = (element.textContent || '').replace(/\n/g, ' ');
  if (!text) return '';
  const fence = '`'.repeat(longestRun(text, '`') + 1);
  const pad = text.startsWith('`') || text.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${text}${pad}${fence}`;
}

function codeBlock(element: Element): string {
  const text = (element.textContent || '').replace(/\n+$/, '');
  if (!text.trim()) return '';
  const fence = '`'.repeat(Math.max(3, longestRun(text, '`') + 1));
  return `\n\n${fence}\n${text}\n${fence}\n\n`;
}

function list(element: Element, ordered: boolean): string {
  let index = 1;
  const items = Array.from(element.children).filter(child => child.tagName === 'LI').map(item => {
    const marker = ordered ? `${index++}. ` : '- ';
    const body = children(item).replace(/\n{2,}/g, '\n').trim();
    return marker + body.split('\n').map((line, at) => at === 0 || !line ? line : ' '.repeat(marker.length) + line).join('\n');
  }).filter(item => item.trim().length > 2);
  return items.length ? `\n\n${items.join('\n')}\n\n` : '';
}

function blockquote(element: Element): string {
  const body = tidy(children(element));
  if (!body) return '';
  return `\n\n${body.split('\n').map(line => line ? `> ${line}` : '>').join('\n')}\n\n`;
}

function table(element: Element): string {
  const rows = Array.from(element.querySelectorAll('tr')).filter(row => row.closest('table') === element)
    .map(row => Array.from(row.children).filter(cell => cell.tagName === 'TD' || cell.tagName === 'TH')
      .map(cell => oneLine(children(cell)).replace(/\|/g, '\\|')));
  const width = Math.max(0, ...rows.map(row => row.length));
  if (!width) return '';
  const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? '').join(' | ')} |`;
  const caption = element.querySelector('caption');
  const title = caption ? `${oneLine(caption.textContent || '')}\n\n` : '';
  return `\n\n${title}${[line(rows[0]), line(Array(width).fill('---')), ...rows.slice(1).map(line)].join('\n')}\n\n`;
}

function convert(node: Node): string {
  if (node.nodeType === 3) return (node.textContent || '').replace(/\s+/g, ' ');
  if (node.nodeType !== 1) return '';
  const element = node as Element;
  const tag = element.tagName.toUpperCase();
  if (/^H[1-6]$/.test(tag)) {
    const text = oneLine(children(element));
    return text ? `\n\n${'#'.repeat(Number(tag[1]))} ${text}\n\n` : '';
  }
  if (BLOCKS.has(tag)) {
    const body = children(element).trim();
    return body ? `\n\n${body}\n\n` : '';
  }
  switch (tag) {
    case 'BR': return '\n';
    case 'HR': return '\n\n---\n\n';
    case 'STRONG': case 'B': return wrap('**', children(element));
    case 'EM': case 'I': return wrap('*', children(element));
    case 'S': case 'DEL': return wrap('~~', children(element));
    case 'CODE': return element.closest('pre') ? element.textContent || '' : inlineCode(element);
    case 'PRE': return codeBlock(element);
    case 'A': return link(element);
    case 'UL': return list(element, false);
    case 'OL': return list(element, true);
    case 'BLOCKQUOTE': return blockquote(element);
    case 'TABLE': return table(element);
    case 'SCRIPT': case 'STYLE': case 'TEMPLATE': case 'NOSCRIPT': return '';
    default: return children(element);
  }
}

// Removes stray whitespace outside fenced code and limits blank lines to one.
function tidy(markdown: string): string {
  const lines = markdown.split('\n');
  let fence = '';
  const out: string[] = [];
  for (const raw of lines) {
    const marker = raw.trim().match(/^(`{3,})$/)?.[1];
    if (fence) {
      out.push(raw);
      if (marker && marker.length >= fence.length) fence = '';
      continue;
    }
    if (marker) { fence = marker; out.push(raw.trim()); continue; }
    out.push(raw.replace(/[ \t]+$/, '').replace(/^ (?! )/, ''));
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function htmlToMarkdown(html: string): string {
  const template = document.createElement('template');
  template.innerHTML = html;
  return tidy(children(template.content));
}
