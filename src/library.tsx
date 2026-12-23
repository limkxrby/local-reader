import { ModeSwitch, useClassic } from './ModeSwitch';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { getSettings, importBookmarks, listArticles, listCollections, listPackages, listPrompts, listResponses, restoreBackup } from './storage';
import { makeBackup, type Article } from './model';
import { parseFullBackup } from './backup';
import type { Collection, ContextPackage } from './collections';
import { CollectionView, NewCollection } from './ResearchLibrary';
import { ResponseDetail, ResponsesView } from './ResponseLibrary';
import type { AiResponse } from './responses';
import { downloadFile, makeZip, obsidianFileName, obsidianNote, obsidianVault } from './formats';
import { estimateTokens, formatTokens } from './tokens';
import { parsePocketCsv, type PocketImport } from './pocket';
import { sanitizeContent } from './sanitize';
import { Downloads } from './Downloads';
import { Reader } from './Reader';
import { parseOmnivore } from './omnivore';
import { articleMarkdown, downloadMarkdown } from './research';
import './theme.css';
import './library.css';

type Route = { article: string; collection: string; creating: boolean; responses: boolean; response: string };
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function App() {
  const classic = useClassic();
  const params = new URLSearchParams(location.search);
  const [articles, setArticles] = useState<Article[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [packages, setPackages] = useState<ContextPackage[]>([]);
  const [responses, setResponses] = useState<AiResponse[]>([]);
  const [requested, setRoute] = useState<Route>({ article: params.get('article') || '', collection: params.get('collection') || '', creating: false, responses: params.has('responses'), response: params.get('response') || '' });
  const route = classic ? { ...requested, collection: '', creating: false, responses: false, response: '' } : requested;
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState(params.get('error') || '');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const upload = useRef<HTMLInputElement>(null);
  const pocketUpload = useRef<HTMLInputElement>(null);
  const omnivoreUpload = useRef<HTMLInputElement>(null);
  const [importSource, setImportSource] = useState('Pocket');
  const [view, setView] = useState('all');
  const [sort, setSort] = useState('newest');
  const [tagFilter, setTagFilter] = useState('');
  const [pocketPreview, setPocketPreview] = useState<PocketImport | null>(null);
  const active = articles.find(article => article.url === route.article);
  const collection = collections.find(c => c.id === route.collection);
  const response = responses.find(r => r.id === route.response);
  const tokens = useMemo(() => classic ? new Map<string, number>() : new Map(articles.map(a => [a.url, a.text ? estimateTokens(a.text) : 0])), [articles, classic]);
  const live = articles.filter(a => !a.deleted);
  const filtered = useMemo(() => {
    const words = query.toLocaleLowerCase().trim().split(/\s+/).filter(Boolean);
    return articles.filter(a => (view === 'trash' ? a.deleted : !a.deleted) && (view === 'favorite' ? a.favorite : ['unread','read','archived'].includes(view) ? a.state === view : true) && (!tagFilter || a.tags.includes(tagFilter)) && words.every(word => `${a.title} ${a.byline} ${a.text} ${a.url} ${a.tags.join(' ')} ${a.notes} ${a.annotations.map(h => h.quote + ' ' + h.note).join(' ')}`.toLocaleLowerCase().includes(word)))
      .sort((a,b) => sort === 'title' ? a.title.localeCompare(b.title) : sort === 'oldest' ? a.savedAt - b.savedAt : b.savedAt - a.savedAt);
  }, [articles, query, view, sort, tagFilter]);
  const activeCollections = collections.filter(c => !c.archived);
  const archivedCollections = collections.filter(c => c.archived);

  async function refresh() {
    try {
      const [a, c, p, r] = await Promise.all([listArticles(), listCollections(), listPackages(), listResponses()]);
      setArticles(a); setCollections(c); setPackages(p); setResponses(r);
    } catch { setMessage('Your library could not be opened. Check browser storage availability and try again.'); }
    finally { setLoading(false); }
  }
  useEffect(() => {
    omnivoreUpload.current?.setAttribute('webkitdirectory', '');
    void refresh();
    const focus = () => { void refresh(); };
    window.addEventListener('focus', focus);
    return () => window.removeEventListener('focus', focus);
  }, []);
  useEffect(() => {
    if (pocketPreview) document.querySelector<HTMLButtonElement>('.import-dialog button')?.focus();
  }, [pocketPreview]);

  function navigate(next: Partial<Route>) {
    const target = { article: '', collection: '', creating: false, responses: false, response: '', ...next };
    setRoute(target);
    const address = new URL(location.href);
    address.search = '';
    if (target.article) address.searchParams.set('article', target.article);
    else if (target.collection) address.searchParams.set('collection', target.collection);
    else if (target.response) address.searchParams.set('response', target.response);
    else if (target.responses) address.searchParams.set('responses', '');
    history.replaceState(null, '', address);
    window.scrollTo(0, 0);
  }
  const openArticle = (url: string) => navigate({ article: url, collection: url ? route.collection : '' });

  async function exportLibrary() {
    setBusy(true);
    try {
      const [all, prompts, settings, allCollections, allPackages, allResponses] = await Promise.all([listArticles(), listPrompts(), getSettings(), listCollections(), listPackages(), listResponses()]);
      const backup = makeBackup(all, { prompts, settings, collections: allCollections, packages: allPackages, responses: allResponses });
      const url = URL.createObjectURL(new Blob([backup], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `local-reader-${new Date().toISOString().slice(0, 10)}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      setMessage('Backup download started. Keep the file somewhere safe.');
    } catch { setMessage('Backup failed. Your saved articles are still on this device.'); }
    finally { setBusy(false); }
  }

  async function restore(file?: File) {
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > 50_000_000) throw new Error('Choose a backup smaller than 50 MB.');
      const contents = parseFullBackup(await file.text());
      const incoming = contents.articles.map(article => {
        const clean = sanitizeContent(article.content, article.url);
        const template = document.createElement('template');
        template.innerHTML = clean;
        return { ...article, content: clean, text: template.content.textContent?.trim() || '' };
      });
      const added = await restoreBackup({ ...contents, articles: incoming });
      await refresh();
      const extras = [added.prompts && plural(added.prompts, 'prompt'), added.collections && plural(added.collections, 'collection'), added.packages && plural(added.packages, 'context package'), added.responses && plural(added.responses, 'AI response')].filter(Boolean);
      setMessage(`Restored ${plural(added.articles, 'article')}${extras.length ? ` and ${extras.join(', ')}` : ''}. Existing items were kept.`);
    } catch (error) { setMessage(error instanceof Error ? `${error.message} Nothing was changed.`.replace('changed. Nothing was changed.', 'changed.') : 'Could not restore this backup. Nothing was changed.'); }
    finally { setBusy(false); if (upload.current) upload.current.value = ''; }
  }

  async function previewPocket(file?: File) {
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > 10_000_000) throw new Error('Choose a Pocket CSV smaller than 10 MB.');
      setImportSource('Pocket'); setPocketPreview(parsePocketCsv(await file.text()));
    } catch (error) { setMessage(error instanceof Error ? error.message : 'Could not read this Pocket CSV.'); }
    finally { setBusy(false); if (pocketUpload.current) pocketUpload.current.value = ''; }
  }

  async function previewOmnivore(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true);
    try { setImportSource('Omnivore'); setPocketPreview(await parseOmnivore(Array.from(files))); }
    catch (e) { setMessage(e instanceof Error ? e.message : 'Could not import this export.'); }
    finally { setBusy(false); if (omnivoreUpload.current) omnivoreUpload.current.value = ''; }
  }

  async function importPocket() {
    if (!pocketPreview) return;
    setBusy(true);
    try {
      const added = await importBookmarks(pocketPreview.articles);
      await refresh();
      setPocketPreview(null);
      setMessage(`Imported ${added} ${importSource} bookmark${added === 1 ? '' : 's'}. ${pocketPreview.articles.length - added + pocketPreview.skipped} duplicate or invalid row${pocketPreview.articles.length - added + pocketPreview.skipped === 1 ? ' was' : 's were'} skipped.`);
    } catch { setMessage('Pocket import failed. Your existing library was not changed.'); }
    finally { setBusy(false); }
  }

  const collectionsOf = (url: string) => collections.filter(c => c.articleUrls.includes(url)).map(c => c.name);
  function exportObsidian(name: string, list: Article[], description = '') {
    const zip = makeZip(obsidianVault(name, list, { description, collectionsOf }));
    downloadFile(zip, `${obsidianFileName(name)}.zip`, 'application/zip');
    setMessage(`Obsidian export started: ${plural(list.length, 'note')} in a ZIP file. Unzip it into your vault.`);
  }
  const openResponse = (id: string) => navigate({ responses: true, response: id });
  const openCollection = (id: string) => navigate({ collection: id });
  const onLibraryHome = !route.collection && !route.creating && !route.article && !route.responses;

  const collectionButton = (c: Collection) => <li key={c.id}><button className="navitem" aria-current={route.collection === c.id && !route.article ? 'page' : undefined} onClick={() => navigate({ collection: c.id })}>
    <span className="nav-name">{c.name}</span><span className="nav-count">{c.articleUrls.length}</span></button></li>;

  return <>
    <header className="top">
      <a className="brand" href="library.html" onClick={e => { e.preventDefault(); setView('all'); navigate({}); }}><img src="icons/icon-32.png" srcSet="icons/icon-48.png 1.5x, icons/icon-64.png 2x, icons/icon-128.png 4x" alt="" width="32" height="32" /><span>Local Reader</span></a>
      <ModeSwitch />
      {!classic && <nav aria-label="Sections">
        <a href="context.html">Context Builder</a>
        <a href="context.html#prompts">Prompt library</a>
        <a href="context.html#settings">Settings</a>
        <a href="library.html" aria-current="page">Library</a>
      </nav>}
      <span className="local" title="Stored on this device. Nothing is uploaded."><span aria-hidden="true" />Stored locally</span>
    </header>
    <div className={classic ? 'library-layout classic' : 'library-layout'}>
      <aside className="sidebar">
        <nav aria-label="Library">
          <ul className="nav-list">
            <li><button className="navitem" aria-current={onLibraryHome && view !== 'trash' ? 'page' : undefined} onClick={() => { setView('all'); navigate({}); }}><span className="nav-name">All articles</span><span className="nav-count">{live.length}</span></button></li>
            {!classic && <li><button className="navitem" aria-current={route.responses ? 'page' : undefined} onClick={() => navigate({ responses: true })}><span className="nav-name">AI responses</span><span className="nav-count">{responses.length}</span></button></li>}
            <li><button className="navitem" aria-current={onLibraryHome && view === 'trash' ? 'page' : undefined} onClick={() => { setView('trash'); navigate({}); }}><span className="nav-name">Trash</span><span className="nav-count">{articles.length - live.length}</span></button></li>
          </ul>
          {!classic && <>
          <div className="nav-heading"><h2>Collections</h2><button className="icon" aria-label="New collection" onClick={() => navigate({ creating: true })}>+</button></div>
          {activeCollections.length ? <ul className="nav-list">{activeCollections.map(collectionButton)}</ul> : <p className="nav-empty">Group articles by project. <button className="link" onClick={() => navigate({ creating: true })}>Create one</button></p>}
          {archivedCollections.length > 0 && <details className="archived"><summary>Archived ({archivedCollections.length})</summary><ul className="nav-list">{archivedCollections.map(collectionButton)}</ul></details>}
          </>}
        </nav>
        <div className="sidebar-bottom">
          <h2>Your data</h2>
          <button disabled={busy || loading} onClick={() => void exportLibrary()}>Export backup</button>
          <button disabled={busy || loading || !filtered.length} onClick={() => { downloadMarkdown(filtered.map(articleMarkdown).join('\n---\n\n'), 'local-reader-research.md'); setMessage(`Markdown download started for ${filtered.length} articles in the current view.`); }}>Export current view as Markdown</button>
          {!classic && <button disabled={busy || loading || !filtered.length} onClick={() => exportObsidian(view === 'trash' ? 'Local Reader trash' : 'Local Reader', filtered)}>Export current view for Obsidian</button>}
          <button disabled={busy || loading} onClick={() => upload.current?.click()}>Restore backup</button>
          <button disabled={busy || loading} onClick={() => pocketUpload.current?.click()}>Import Pocket CSV</button>
          <button disabled={busy || loading} onClick={() => omnivoreUpload.current?.click()}>Import Omnivore folder</button>
          <small>Extract the Omnivore ZIP first, then choose its folder. Backups include all saved data from both modes, including trash.</small>
          <a className="privacy-link" href="privacy.html">Privacy &amp; data</a>
          <input ref={omnivoreUpload} className="visually-hidden" type="file" multiple aria-label="Choose Omnivore export folder" onChange={e => void previewOmnivore(e.target.files)} />
          <input ref={upload} className="visually-hidden" type="file" accept=".json,application/json" aria-label="Restore backup file" onChange={event => void restore(event.target.files?.[0])} />
          <input ref={pocketUpload} className="visually-hidden" type="file" accept=".csv,text/csv" aria-label="Choose Pocket CSV" onChange={event => void previewPocket(event.target.files?.[0])} />
        </div>
      </aside>
      <main>
        {message && <div className="notice" role="status"><span>{message}</span><button aria-label="Dismiss message" onClick={() => setMessage('')}>×</button></div>}
        {pocketPreview && <div className="dialog-backdrop" role="presentation"><section className="import-dialog" role="dialog" aria-modal="true" aria-labelledby="import-title" onKeyDown={e => {
          if (e.key === 'Escape' && !busy) setPocketPreview(null);
          if (e.key === 'Tab') {
            const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')];
            const first = buttons[0], last = buttons[buttons.length-1];
            if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
            else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
          }
        }}>
          <button className="dialog-close" aria-label="Close import" disabled={busy} onClick={() => setPocketPreview(null)}>×</button>
          <p className="eyebrow">{importSource} import</p><h2 id="import-title">{pocketPreview.articles.length} bookmark{pocketPreview.articles.length === 1 ? '' : 's'} ready to import.</h2>
          <p>{importSource === 'Pocket' ? 'Links, titles, dates, tags, archived status, and favorites will be kept. Offline text must be downloaded separately.' : 'Metadata and available article HTML will be kept. Highlight Markdown is preserved in article notes. PDF files remain bookmarks.'} No pages are contacted during import. Existing URLs are kept.</p>
          {pocketPreview.skipped > 0 && <p className="import-warning">{pocketPreview.skipped} invalid or repeated row{pocketPreview.skipped === 1 ? ' was' : 's were'} skipped in the preview.</p>}
          <ul>{pocketPreview.articles.slice(0, 3).map(item => <li key={item.url}><strong>{item.title}</strong><span>{new URL(item.url).hostname}{item.tags.length ? ` · ${item.tags.join(', ')}` : ''}</span></li>)}</ul>
          {pocketPreview.articles.length > 3 && <p className="more-preview">Plus {pocketPreview.articles.length - 3} more.</p>}
          <div className="dialog-actions"><button disabled={busy} onClick={() => setPocketPreview(null)}>Cancel</button><button className="primary" disabled={busy} onClick={() => void importPocket()}>Import bookmarks</button></div>
        </section></div>}
        {active ? <>
          <button className="back" onClick={() => openArticle('')}>← Back to {collection && route.collection ? collection.name : 'library'}</button>
          <article className="reader">
            <p className="eyebrow">{new URL(active.url).hostname} · {active.text ? 'Saved for offline reading' : 'Imported bookmark'}</p>
            <h1>{active.title}</h1>
            <p className="byline">{active.byline || (active.source === 'pocket' ? 'Imported Pocket bookmark' : 'Saved article')}{active.text ? ` · ${Math.max(1, Math.ceil(active.text.split(/\s+/).length / 220))} min read${classic ? '' : ` · ${formatTokens(tokens.get(active.url) ?? 0)} (estimate)`}` : ''}</p>
            <Reader key={active.url} article={active} refresh={refresh} message={setMessage} collections={collections} />
            <footer><a href={active.url} target="_blank" rel="noopener noreferrer">Visit original page ↗</a>
              {!classic && <button type="button" className="link" onClick={() => { downloadFile(obsidianNote(active, { collections: collectionsOf(active.url) }), `${obsidianFileName(active.title)}.md`, 'text/markdown;charset=utf-8'); setMessage('Obsidian note download started.'); }}>Export for Obsidian</button>}<p>{active.source === 'saved' ? 'Text-only copy' : `Imported from ${active.source}`} · saved {new Date(active.savedAt).toLocaleDateString()}</p></footer>
          </article>
        </> : route.creating ? <NewCollection collections={collections} onCancel={() => navigate({})} onCreated={async c => { await refresh(); navigate({ collection: c.id }); setMessage(`Created “${c.name}”. Add articles to it.`); }} />
        : route.response ? (response ? <ResponseDetail key={response.id} response={response} collections={collections} packages={packages} refresh={refresh} message={setMessage} back={() => navigate({ responses: true })} openCollection={openCollection} />
          : loading ? <p role="status">Opening response…</p> : <div className="empty"><h2>This response no longer exists.</h2><button onClick={() => navigate({ responses: true })}>Back to AI responses</button></div>)
        : route.responses ? <ResponsesView responses={responses} collections={collections} packages={packages} refresh={refresh} message={setMessage} openResponse={openResponse} openCollection={openCollection} />
        : route.collection ? (collection ? <CollectionView key={collection.id} collection={collection} collections={collections} articles={articles} packages={packages} responses={responses} tokens={tokens} refresh={refresh} message={setMessage} openArticle={openArticle} openResponse={openResponse} exportObsidian={exportObsidian} onDeleted={() => navigate({})} />
          : loading ? <p role="status">Opening collection…</p> : <div className="empty"><h2>This collection no longer exists.</h2><button onClick={() => navigate({})}>Back to library</button></div>)
        : <>
          <div className="library-heading"><div><h1>{view === 'trash' ? 'Trash' : 'Library'}</h1><p>{view === 'trash' ? 'Trashed articles stay here and in backups until you restore them.' : 'Saved articles, highlights and notes, kept on this device.'}</p></div><span className="count">{live.length} saved</span></div>
          <label className="search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search titles, authors, or article text" aria-label="Search library" value={query} onChange={event => setQuery(event.target.value)} /></label>
          <div className="filters"><label>Show<select aria-label="Show" value={view} onChange={e => setView(e.target.value)}><option value="all">All articles</option><option value="unread">Unread</option><option value="read">Read</option><option value="archived">Archived</option><option value="favorite">Favorites</option><option value="trash">Trash</option></select></label><label>Tag<select aria-label="Tag" value={tagFilter} onChange={e => setTagFilter(e.target.value)}><option value="">All tags</option>{[...new Set(articles.flatMap(a => a.tags))].sort().map(t => <option key={t}>{t}</option>)}</select></label><label>Sort<select aria-label="Sort" value={sort} onChange={e => setSort(e.target.value)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="title">Title</option></select></label></div>
          <Downloads articles={live} refresh={refresh} />
          <div className="list-heading"><span>{query ? 'Search results' : view === 'trash' ? 'In trash' : 'Saved articles'}</span><span>{filtered.length} shown</span></div>
          {loading ? <p role="status">Opening your library…</p> : filtered.length ? <div className="article-list">{filtered.map(article => {
            const inCollections = classic ? [] : collections.filter(c => c.articleUrls.includes(article.url));
            return <button className="article-card" key={article.url} onClick={() => openArticle(article.url)}>
              <div><p className="source">{new URL(article.url).hostname.replace(/^www\./, '')}</p><h2>{article.title}</h2><p className="excerpt">{article.text ? article.text.slice(0, 180) : 'Imported link — offline text has not been saved yet.'}</p><p className="metadata">{article.text ? `${Math.max(1, Math.ceil(article.text.split(/\s+/).length / 220))} min read${classic ? '' : ` · ${formatTokens(tokens.get(article.url) ?? 0)}`}` : 'Bookmark'} <span>·</span> {new Date(article.savedAt).toLocaleDateString()} <span>·</span> {article.text ? 'Offline text' : 'Pocket import'}{article.tags.length ? ` · ${article.tags.slice(0, 3).join(', ')}` : ''}{article.annotations.length ? ` · ${plural(article.annotations.length, 'highlight')}` : ''}{inCollections.length ? ` · ${inCollections.map(c => c.name).slice(0, 2).join(', ')}` : ''}</p></div><span className="arrow" aria-hidden="true">→</span>
            </button>;
          })}</div> : <div className="empty"><span className="empty-symbol" aria-hidden="true">▤</span><h2>{query ? 'No matching reads' : view === 'trash' ? 'Trash is empty' : 'Nothing saved yet'}</h2><p>{query ? 'Try another word from the title or article.' : 'Open an article, then click the Local Reader toolbar button and choose Save article.'}</p>{!query && view !== 'trash' && <small>Right-click the extension icon → Open your library to return. Saved copies keep text, links and tables; images and video are not included.</small>}</div>}
        </>}
      </main>
    </div>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
