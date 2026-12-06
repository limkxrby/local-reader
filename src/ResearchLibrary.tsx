import { useMemo, useState } from 'react';
import { Modal } from './Collect';
import { SUGGESTED_COLLECTIONS, newCollection, resolvePackage, type Collection, type ContextPackage } from './collections';
import type { Article } from './model';
import type { AiResponse } from './responses';
import { storageLabel } from './Packages';
import { articleMarkdown, downloadMarkdown } from './research';
import { createCollection, deleteCollection, deletePackage, saveHandoff, updateCollection } from './storage';
import { formatNumber, formatTokens } from './tokens';

const host = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return url; } };
const day = (time: number) => new Date(time).toLocaleDateString();
const slug = (text: string) => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'collection';

export function NewCollection({ collections, onCreated, onCancel }: { collections: Collection[]; onCreated: (c: Collection) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [error, setError] = useState('');
  const used = new Set(collections.map(c => c.name.toLocaleLowerCase()));
  return <form className="panel collection-form" aria-labelledby="new-collection-title" onSubmit={async e => {
    e.preventDefault();
    try { const c = newCollection(name, description); await createCollection(c); onCreated(c); }
    catch (err) { setError(err instanceof Error ? err.message : 'The collection could not be created.'); }
  }}>
    <h1 id="new-collection-title">New collection</h1>
    <p className="muted">Group saved articles for a project. Articles stay in your library; a collection only lists them.</p>
    <label className="field"><span>Name</span><input autoFocus required maxLength={200} value={name} onChange={e => setName(e.target.value)} /></label>
    <div className="suggestions" aria-label="Suggested names">
      {SUGGESTED_COLLECTIONS.filter(s => !used.has(s.toLocaleLowerCase())).map(s => <button type="button" key={s} className="chip" onClick={() => setName(s)}>{s}</button>)}
    </div>
    <label className="field"><span>Description (optional)</span><textarea rows={3} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} /></label>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button className="primary">Create collection</button><button type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

type Filter = 'all' | 'unread' | 'read' | 'favorite' | 'annotated';
type Sort = 'order' | 'newest' | 'title' | 'largest';

export function CollectionView({ collection, collections, articles, packages, responses, tokens, refresh, message, openArticle, openResponse, exportObsidian, onDeleted }: {
  collection: Collection; collections: Collection[]; articles: Article[]; packages: ContextPackage[]; responses: AiResponse[]; tokens: Map<string, number>;
  refresh: () => Promise<void>; message: (text: string) => void; openArticle: (url: string) => void; openResponse: (id: string) => void;
  exportObsidian: (name: string, list: Article[], description?: string) => void; onDeleted: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(collection.name);
  const [description, setDescription] = useState(collection.description);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('order');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const byUrl = useMemo(() => new Map(articles.map(a => [a.url, a])), [articles]);
  const members = collection.articleUrls.map((url, index) => ({ url, index, article: byUrl.get(url) }));
  const available = members.filter(m => m.article && !m.article.deleted && m.article.text);
  const total = available.reduce((n, m) => n + (tokens.get(m.url) ?? 0), 0);
  const own = packages.filter(p => p.collectionId === collection.id);
  const answers = responses.filter(r => r.collectionId === collection.id);
  const targets = collections.filter(c => c.id !== collection.id && !c.archived);

  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = members.filter(({ article: a, url }) => {
    if (!a) return !words.length && filter === 'all';
    if (filter === 'unread' && a.state !== 'unread') return false;
    if (filter === 'read' && a.state !== 'read') return false;
    if (filter === 'favorite' && !a.favorite) return false;
    if (filter === 'annotated' && !a.annotations.length && !a.notes.trim()) return false;
    const haystack = `${a.title} ${a.byline} ${url} ${a.text} ${a.notes} ${a.annotations.map(h => `${h.quote} ${h.note}`).join(' ')}`.toLocaleLowerCase();
    return words.every(w => haystack.includes(w));
  }).sort((x, y) => sort === 'order' ? x.index - y.index
    : sort === 'newest' ? (y.article?.savedAt ?? 0) - (x.article?.savedAt ?? 0)
    : sort === 'title' ? (x.article?.title ?? x.url).localeCompare(y.article?.title ?? y.url)
    : (tokens.get(y.url) ?? 0) - (tokens.get(x.url) ?? 0));
  const reorderable = sort === 'order' && !words.length && filter === 'all';
  const selectable = shown.filter(m => m.article && !m.article.deleted && m.article.text);
  const allChecked = selectable.length > 0 && selectable.every(m => checked.has(m.url));

  async function change(fn: (c: Collection) => Collection, done?: string) {
    try { await updateCollection(collection.id, fn); await refresh(); if (done) message(done); }
    catch (error) { message(error instanceof Error ? error.message : 'The collection could not be updated.'); }
  }
  const move = (url: string, delta: number) => change(c => {
    const list = [...c.articleUrls];
    const i = list.indexOf(url);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return c;
    [list[i], list[j]] = [list[j], list[i]];
    return { ...c, articleUrls: list };
  });
  const title = (m: { url: string; article?: Article }) => m.article?.title || m.url;

  async function build() {
    const urls = collection.articleUrls.filter(url => checked.has(url));
    try { await saveHandoff(urls); location.href = 'context.html?source=handoff'; }
    catch { message('The Context Builder could not be opened. Try again.'); }
  }

  function exportMarkdown() {
    const parts = [`# ${collection.name}`, collection.description, `Exported from Local Reader on ${new Date().toLocaleDateString('en-CA')}. ${available.length} article${available.length === 1 ? '' : 's'}.`]
      .filter(Boolean).join('\n\n');
    downloadMarkdown(`${parts}\n\n---\n\n${available.map(m => articleMarkdown(m.article!)).join('\n---\n\n')}`, `${slug(collection.name)}-${new Date().toLocaleDateString('en-CA')}.md`);
    message(`Markdown download started for ${available.length} article${available.length === 1 ? '' : 's'} in “${collection.name}”.`);
  }

  return <section className="collection" aria-labelledby="collection-title">
    <div className="collection-head">
      {editing ? <form className="collection-form inline" onSubmit={e => { e.preventDefault(); if (!name.trim()) return; setEditing(false); void change(c => ({ ...c, name: name.trim(), description: description.trim() }), 'Collection updated.'); }}>
        <label className="field"><span>Collection name</span><input autoFocus required maxLength={200} value={name} onChange={e => setName(e.target.value)} /></label>
        <label className="field"><span>Description</span><textarea rows={2} maxLength={2000} value={description} onChange={e => setDescription(e.target.value)} /></label>
        <div className="actions"><button className="primary">Save</button><button type="button" onClick={() => { setEditing(false); setName(collection.name); setDescription(collection.description); }}>Cancel</button></div>
      </form> : <div>
        <p className="eyebrow">Collection{collection.archived ? ' · Archived' : ''}</p>
        <h1 id="collection-title">{collection.name}</h1>
        {collection.description && <p className="description">{collection.description}</p>}
        <p className="stats">{members.length} source{members.length === 1 ? '' : 's'} · {formatTokens(total)} (estimate) · updated {day(collection.updatedAt)} · {own.length} saved package{own.length === 1 ? '' : 's'}</p>
      </div>}
      {!editing && <div className="head-actions">
        <button type="button" onClick={() => setEditing(true)}>Rename</button>
        <button type="button" onClick={() => void change(c => ({ ...c, archived: !c.archived }), collection.archived ? 'Collection restored from the archive.' : 'Collection archived. Its articles are unchanged.')}>{collection.archived ? 'Unarchive' : 'Archive'}</button>
        <button type="button" disabled={!available.length} onClick={exportMarkdown}>Export Markdown</button>
        <button type="button" disabled={!available.length} onClick={() => exportObsidian(collection.name, available.map(m => m.article!), collection.description)}>Export for Obsidian</button>
        <button type="button" className="danger" onClick={async () => {
          if (!confirm(`Delete the collection “${collection.name}”? The articles stay in your library; saved packages and AI responses are kept.`)) return;
          try { await deleteCollection(collection.id); await refresh(); message('Collection deleted. Its articles are still in your library.'); onDeleted(); }
          catch { message('The collection could not be deleted.'); }
        }}>Delete</button>
      </div>}
    </div>

    <div className="collection-tools">
      <label className="search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search titles, text, highlights and notes" aria-label="Search this collection" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <label>Show<select aria-label="Filter collection" value={filter} onChange={e => setFilter(e.target.value as Filter)}><option value="all">All sources</option><option value="unread">Unread</option><option value="read">Read</option><option value="favorite">Favorites</option><option value="annotated">With highlights or notes</option></select></label>
      <label>Sort<select aria-label="Sort collection" value={sort} onChange={e => setSort(e.target.value as Sort)}><option value="order">Collection order</option><option value="newest">Newest saved</option><option value="title">Title</option><option value="largest">Largest first</option></select></label>
      <button type="button" onClick={() => setAdding(true)}>Add articles</button>
    </div>

    <div className="build-bar">
      <label className="check"><input type="checkbox" disabled={!selectable.length} checked={allChecked} onChange={e => setChecked(e.target.checked ? new Set(selectable.map(m => m.url)) : new Set())} /> Select all shown</label>
      <span className="muted">{checked.size} selected · {formatTokens([...checked].reduce((n, url) => n + (tokens.get(url) ?? 0), 0))}</span>
      <button type="button" className="primary" disabled={!checked.size || checked.size > 50} onClick={() => void build()}>Build AI context{checked.size ? ` (${checked.size})` : ''}</button>
      {checked.size > 50 && <span className="error">Choose up to 50 sources.</span>}
    </div>

    {!members.length ? <div className="empty small-empty"><h2>No articles yet</h2><p>Choose <strong>Add articles</strong>, or open an article and add it to this collection from the reader.</p></div> :
      !shown.length ? <p className="muted">No sources match.</p> :
      <ul className="collection-list" aria-label="Collection sources">
        {shown.map(m => {
          const a = m.article;
          const unavailable = !a ? 'Not in your library' : a.deleted ? 'In trash' : !a.text ? 'Bookmark without text' : '';
          return <li key={m.url} className={unavailable ? 'unavailable' : ''}>
            <input type="checkbox" aria-label={`Select ${title(m)}`} disabled={Boolean(unavailable)} checked={checked.has(m.url)} onChange={e => setChecked(cur => { const next = new Set(cur); if (e.target.checked) next.add(m.url); else next.delete(m.url); return next; })} />
            <div className="item-text">
              {a ? <button type="button" className="item-title" onClick={() => openArticle(m.url)}>{a.title}</button> : <span className="item-title">{m.url}</span>}
              <span className="item-meta">{host(m.url)}{a?.text ? ` · ${formatTokens(tokens.get(m.url) ?? 0)}` : ''}{a ? ` · ${a.state}` : ''}{a?.annotations.length ? ` · ${a.annotations.length} highlight${a.annotations.length === 1 ? '' : 's'}` : ''}{a?.notes.trim() ? ' · notes' : ''}{unavailable ? ` · ${unavailable}` : ''}</span>
            </div>
            <div className="item-actions">
              {reorderable && <>
                <button type="button" className="icon" aria-label={`Move ${title(m)} up`} disabled={m.index === 0} onClick={() => void move(m.url, -1)}>↑</button>
                <button type="button" className="icon" aria-label={`Move ${title(m)} down`} disabled={m.index === members.length - 1} onClick={() => void move(m.url, 1)}>↓</button>
              </>}
              {targets.length > 0 && <select aria-label={`Move ${title(m)} to another collection`} value="" onChange={async e => {
                const target = targets.find(c => c.id === e.target.value);
                if (!target) return;
                try {
                  await updateCollection(target.id, c => ({ ...c, articleUrls: c.articleUrls.includes(m.url) ? c.articleUrls : [...c.articleUrls, m.url] }));
                  await updateCollection(collection.id, c => ({ ...c, articleUrls: c.articleUrls.filter(u => u !== m.url) }));
                  await refresh(); message(`Moved to “${target.name}”.`);
                } catch (error) { message(error instanceof Error ? error.message : 'Could not move the article.'); }
              }}>
                <option value="">Move to…</option>
                {targets.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>}
              <button type="button" className="icon" aria-label={`Remove ${title(m)} from collection`} onClick={() => void change(c => ({ ...c, articleUrls: c.articleUrls.filter(u => u !== m.url) }), 'Removed from the collection. The article is still in your library.')}>✕</button>
            </div>
          </li>;
        })}
      </ul>}

    <section className="packages" aria-labelledby="packages-title">
      <h2 id="packages-title">Saved context packages</h2>
      {!own.length ? <p className="muted">None yet. In the Context Builder, choose <strong>Save package</strong> and pick this collection.</p> :
        <ul className="collection-list" aria-label="Packages in this collection">
          {own.map(p => {
            const status = resolvePackage(p, articles);
            const changed = status.filter(r => r.status === 'changed').length;
            const missing = status.filter(r => r.status === 'missing').length;
            return <li key={p.id}>
              <div className="item-text">
                <span className="item-title">{p.name}</span>
                <span className="item-meta">{storageLabel(p.storage)} · {p.sources.length} source{p.sources.length === 1 ? '' : 's'} · saved {day(p.updatedAt)}
                  {changed ? ` · ${changed} changed since saved` : ''}{missing ? ` · ${missing} unavailable` : ''}</span>
              </div>
              <div className="item-actions">
                <a className="button-link" href={`context.html?package=${encodeURIComponent(p.id)}`}>Open in Context Builder</a>
                <button type="button" className="icon" aria-label={`Delete package ${p.name}`} onClick={async () => {
                  if (!confirm(`Delete the package “${p.name}”? Its sources stay in your library.`)) return;
                  await deletePackage(p.id); await refresh(); message('Package deleted.');
                }}>✕</button>
              </div>
            </li>;
          })}
        </ul>}
    </section>

    <section className="packages" aria-labelledby="answers-title">
      <h2 id="answers-title">AI responses</h2>
      {!answers.length ? <p className="muted">None yet. Paste an answer from your AI assistant under <strong>AI responses</strong> and link it to this collection.</p> :
        <ul className="collection-list" aria-label="AI responses in this collection">
          {answers.map(r => <li key={r.id}><div className="item-text">
            <button type="button" className="item-title" onClick={() => openResponse(r.id)}>{r.title}</button>
            <span className="item-meta">{r.assistant || 'Assistant not stated'} · {day(r.respondedAt)}</span>
          </div></li>)}
        </ul>}
    </section>

    {adding && <AddToCollection articles={articles} collection={collection} onClose={() => setAdding(false)} onAdd={async urls => {
      setAdding(false);
      await change(c => ({ ...c, articleUrls: [...c.articleUrls, ...urls.filter(u => !c.articleUrls.includes(u))] }), `Added ${urls.length} article${urls.length === 1 ? '' : 's'} to “${collection.name}”.`);
    }} />}
  </section>;
}

function AddToCollection({ articles, collection, onAdd, onClose }: { articles: Article[]; collection: Collection; onAdd: (urls: string[]) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const inCollection = new Set(collection.articleUrls);
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = articles.filter(a => !a.deleted && words.every(w => `${a.title} ${a.url} ${a.byline} ${a.tags.join(' ')}`.toLocaleLowerCase().includes(w))).slice(0, 300);
  const footer = <>
    <span className="muted grow">{checked.size} selected</span>
    <button type="button" onClick={onClose}>Cancel</button>
    <button type="button" className="primary" disabled={!checked.size} onClick={() => onAdd([...checked])}>Add {checked.size || ''} to collection</button>
  </>;
  return <Modal title={`Add articles to “${collection.name}”`} onClose={onClose} footer={footer} wide>
    <label className="field"><span>Search your library</span><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Title, website, author or tag" /></label>
    {!shown.length ? <p className="muted">No articles match.</p> : <ul className="tab-list" aria-label="Library articles">
      {shown.map(a => {
        const added = inCollection.has(a.url);
        return <li key={a.url} className={added ? 'blocked' : ''}>
          <input type="checkbox" id={`add-${a.url}`} disabled={added} checked={checked.has(a.url)} onChange={e => setChecked(cur => { const next = new Set(cur); if (e.target.checked) next.add(a.url); else next.delete(a.url); return next; })} />
          <label htmlFor={`add-${a.url}`}><span className="tab-title">{a.title}</span><span className="tab-domain">{host(a.url)}{a.text ? '' : ' · bookmark'}</span></label>
          <span className="tab-status note">{added ? 'Already in this collection.' : ''}</span>
        </li>;
      })}
    </ul>}
    <p className="muted small">{formatNumber(articles.filter(a => !a.deleted).length)} articles in your library.</p>
  </Modal>;
}

// Shown in the reader: which collections hold this article, with add and remove.
export function Membership({ url, collections, refresh, message }: { url: string; collections: Collection[]; refresh: () => Promise<void>; message: (text: string) => void }) {
  const holding = collections.filter(c => c.articleUrls.includes(url));
  const others = collections.filter(c => !c.archived && !c.articleUrls.includes(url));
  const set = async (c: Collection, add: boolean) => {
    try {
      await updateCollection(c.id, current => ({ ...current, articleUrls: add ? [...current.articleUrls.filter(u => u !== url), url] : current.articleUrls.filter(u => u !== url) }));
      await refresh();
      message(add ? `Added to “${c.name}”.` : `Removed from “${c.name}”. The article is still in your library.`);
    } catch (error) { message(error instanceof Error ? error.message : 'The collection could not be updated.'); }
  };
  return <div className="membership">
    <span className="membership-label">Collections</span>
    {holding.length ? holding.map(c => <span key={c.id} className="chip on">{c.name}<button type="button" aria-label={`Remove from ${c.name}`} onClick={() => void set(c, false)}>✕</button></span>) : <span className="muted">Not in a collection</span>}
    {others.length > 0 && <select aria-label="Add to collection" value="" onChange={e => { const c = others.find(o => o.id === e.target.value); if (c) void set(c, true); }}>
      <option value="">Add to collection…</option>
      {others.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
    </select>}
  </div>;
}
