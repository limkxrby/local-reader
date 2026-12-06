import { useRef, useState } from 'react';
import type { Collection, ContextPackage } from './collections';
import { downloadFile } from './formats';
import { PLATFORMS } from './platforms';
import { MAX_IMPORT_FILES, citedIds, newResponse, packageSources, parseResponseFile, responseMarkdown, sameSources, type AiResponse } from './responses';
import { addResponses, deleteResponse, updateResponse } from './storage';
import { formatTokens, estimateTokens } from './tokens';

// The AI response library: answers the user copies out of any assistant and pastes or
// imports here. Responses are plain text: nothing in them is rendered as HTML or run.

const day = (time: number) => new Date(time).toLocaleDateString();
const slug = (text: string) => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'response';
const ASSISTANTS = [...PLATFORMS.map(p => p.name), 'Ollama (local)'];

type Draft = Pick<AiResponse, 'title' | 'assistant' | 'prompt' | 'content' | 'collectionId' | 'packageId' | 'sources'>;

// Linking a package records its sources now; keeping the same link keeps the recorded list.
function withSources(draft: Draft, previous: Draft | null, packages: ContextPackage[]): Draft {
  if (!draft.packageId) return previous?.packageId ? { ...draft, sources: [] } : draft;
  if (previous && previous.packageId === draft.packageId && previous.sources.length) return { ...draft, sources: previous.sources };
  const pkg = packages.find(p => p.id === draft.packageId);
  return pkg ? { ...draft, sources: packageSources(pkg) } : draft;
}

function ResponseForm({ initial, collections, packages, onSave, onCancel }: { initial: Draft; collections: Collection[]; packages: ContextPackage[]; onSave: (draft: Draft) => Promise<void>; onCancel: () => void }) {
  const [draft, setDraft] = useState(initial);
  const [error, setError] = useState('');
  const set = (change: Partial<Draft>) => setDraft(d => ({ ...d, ...change }));
  return <form className="panel response-form" aria-label="AI response" onSubmit={async e => {
    e.preventDefault();
    try { await onSave({ ...draft, title: draft.title.trim() || draft.content.trim().split('\n')[0].slice(0, 120) }); }
    catch (err) { setError(err instanceof Error ? err.message : 'The response could not be saved.'); }
  }}>
    <label className="field"><span>Response</span><textarea required rows={10} maxLength={2_000_000} value={draft.content} placeholder="Paste the answer you copied from your AI assistant." onChange={e => set({ content: e.target.value })} /></label>
    <div className="grid2">
      <label className="field"><span>Title (optional)</span><input maxLength={500} value={draft.title} placeholder="First line of the response" onChange={e => set({ title: e.target.value })} /></label>
      <label className="field"><span>Assistant (optional)</span><input maxLength={200} list="assistant-names" value={draft.assistant} onChange={e => set({ assistant: e.target.value })} /></label>
    </div>
    <datalist id="assistant-names">{ASSISTANTS.map(a => <option key={a} value={a} />)}</datalist>
    <label className="field"><span>Question or prompt (optional)</span><textarea rows={2} maxLength={100_000} value={draft.prompt} onChange={e => set({ prompt: e.target.value })} /></label>
    <div className="grid2">
      <label className="field"><span>Collection (optional)</span><select value={draft.collectionId} onChange={e => set({ collectionId: e.target.value })}>
        <option value="">None</option>{collections.map(c => <option key={c.id} value={c.id}>{c.name}{c.archived ? ' (archived)' : ''}</option>)}</select></label>
      <label className="field"><span>Context package it answers (optional)</span><select value={draft.packageId} onChange={e => set({ packageId: e.target.value })}>
        <option value="">None</option>{packages.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
    </div>
    <p className="muted small">Linking a context package lets Local Reader show which sources the citations such as [S1] refer to. Stored on this device only.</p>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button className="primary">Save response</button><button type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

export function ResponsesView({ responses, collections, packages, refresh, message, openResponse, openCollection }: {
  responses: AiResponse[]; collections: Collection[]; packages: ContextPackage[]; refresh: () => Promise<void>; message: (text: string) => void;
  openResponse: (id: string) => void; openCollection: (id: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [collectionId, setCollectionId] = useState('');
  const files = useRef<HTMLInputElement>(null);
  const names = new Map(collections.map(c => [c.id, c.name]));
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = responses.filter(r => (!collectionId || r.collectionId === collectionId)
    && words.every(w => `${r.title} ${r.assistant} ${r.prompt} ${r.content}`.toLocaleLowerCase().includes(w)));

  async function importFiles(list: FileList | null) {
    const chosen = [...(list ?? [])];
    if (files.current) files.current.value = '';
    if (!chosen.length) return;
    try {
      if (chosen.length > MAX_IMPORT_FILES) throw new Error(`Choose up to ${MAX_IMPORT_FILES} files at a time.`);
      const parsed = await Promise.all(chosen.map(async file => {
        if (file.size > 2_000_000) throw new Error(`“${file.name}” is larger than 2 MB.`);
        return newResponse({ ...parseResponseFile(file.name, await file.text()), collectionId });
      }));
      await addResponses(parsed);
      await refresh();
      message(`Imported ${parsed.length} AI response${parsed.length === 1 ? '' : 's'}.`);
    } catch (error) { message(`${error instanceof Error ? error.message : 'These files could not be imported.'} Nothing was imported.`); }
  }

  return <section className="responses" aria-labelledby="responses-title">
    <div className="library-heading">
      <div><h1 id="responses-title">AI responses</h1><p>Answers you copy from any AI assistant, kept with your research on this device. Local Reader never connects to an assistant.</p></div>
      <span className="count">{responses.length} saved</span>
    </div>
    <div className="collection-tools">
      <label className="search"><span aria-hidden="true">⌕</span><input type="search" placeholder="Search responses" aria-label="Search responses" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <label>Collection<select aria-label="Filter by collection" value={collectionId} onChange={e => setCollectionId(e.target.value)}><option value="">All</option>{collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <button type="button" className="primary" onClick={() => setAdding(true)}>Add response</button>
      <button type="button" onClick={() => files.current?.click()}>Import files</button>
      <input ref={files} className="visually-hidden" type="file" multiple accept=".md,.markdown,.txt,text/markdown,text/plain" aria-label="Choose response files" onChange={e => void importFiles(e.target.files)} />
    </div>
    {adding && <ResponseForm initial={{ title: '', assistant: '', prompt: '', content: '', collectionId, packageId: '', sources: [] }} collections={collections} packages={packages} onCancel={() => setAdding(false)} onSave={async draft => {
      const r = newResponse(withSources(draft, null, packages));
      await addResponses([r]);
      setAdding(false);
      await refresh();
      message(`Saved “${r.title}”.`);
    }} />}
    {!responses.length ? <div className="empty small-empty"><h2>No AI responses yet</h2><p>Copy an answer from your AI assistant and choose <strong>Add response</strong>, or import Markdown or text files. Files with front matter (title, assistant, model, date) keep those details.</p></div>
      : !shown.length ? <p className="muted">No responses match.</p>
      : <ul className="collection-list" aria-label="AI responses">
        {shown.map(r => {
          const cited = citedIds(r.content).length;
          return <li key={r.id}>
            <div className="item-text">
              <button type="button" className="item-title" onClick={() => openResponse(r.id)}>{r.title}</button>
              <span className="item-meta">{r.assistant || 'Assistant not stated'} · {day(r.respondedAt)} · {formatTokens(estimateTokens(r.content))}{cited ? ` · cites ${cited} source${cited === 1 ? '' : 's'}` : ''}
                {r.collectionId && names.has(r.collectionId) ? <> · <button type="button" className="link" onClick={() => openCollection(r.collectionId)}>{names.get(r.collectionId)}</button></> : ''}</span>
            </div>
          </li>;
        })}
      </ul>}
  </section>;
}

export function ResponseDetail({ response, collections, packages, refresh, message, back, openCollection }: {
  response: AiResponse; collections: Collection[]; packages: ContextPackage[]; refresh: () => Promise<void>; message: (text: string) => void; back: () => void; openCollection: (id: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const collection = collections.find(c => c.id === response.collectionId);
  const pkg = packages.find(p => p.id === response.packageId);
  // Citations resolve against the sources recorded with the response, never a later package order.
  const sources = new Map(response.sources.map(s => [s.id, s]));
  const changed = pkg && response.sources.length > 0 && !sameSources(response.sources, packageSources(pkg));
  const cited = citedIds(response.content);

  if (editing) return <ResponseForm initial={response} collections={collections} packages={packages} onCancel={() => setEditing(false)} onSave={async draft => {
    await updateResponse(response.id, current => ({ ...current, ...withSources(draft, current, packages) }));
    setEditing(false);
    await refresh();
    message('Response updated.');
  }} />;

  return <article className="response-detail" aria-labelledby="response-title">
    <button className="back" onClick={back}>← Back to AI responses</button>
    <p className="eyebrow">AI response · {response.assistant || 'Assistant not stated'} · {day(response.respondedAt)}</p>
    <h1 id="response-title">{response.title}</h1>
    <p className="stats">{formatTokens(estimateTokens(response.content))} (estimate)
      {collection && <> · <button type="button" className="link" onClick={() => openCollection(collection.id)}>{collection.name}</button></>}
      {pkg && <> · package “{pkg.name}”</>}</p>
    <div className="head-actions">
      <button type="button" onClick={() => setEditing(true)}>Edit</button>
      <button type="button" onClick={() => { downloadFile(responseMarkdown(response, { collection: collection?.name, packageName: pkg?.name }), `${slug(response.title)}.md`, 'text/markdown;charset=utf-8'); message('Markdown download started.'); }}>Export Markdown</button>
      <button type="button" className="danger" onClick={async () => {
        if (!confirm(`Delete the AI response “${response.title}”? This cannot be undone.`)) return;
        await deleteResponse(response.id); await refresh(); message('Response deleted.'); back();
      }}>Delete</button>
    </div>
    {response.prompt.trim() && <section className="response-block"><h2>Question or prompt</h2><div className="response-text">{response.prompt}</div></section>}
    <section className="response-block"><h2>Response</h2><div className="response-text" tabIndex={0}>{response.content}</div></section>
    {cited.length > 0 && <section className="response-block" aria-labelledby="cited-title">
      <h2 id="cited-title">Cited sources</h2>
      {!response.sources.length && <p className="muted small">No source list is recorded for this response. Link it to the context package it answers (Edit) to see which source each id refers to.</p>}
      {response.packageId && !pkg && response.sources.length > 0 && <p className="muted small">The linked context package was deleted. The sources recorded with this response are shown.</p>}
      {changed && <p className="warning small">The linked package has changed since this response was saved. Citations show the sources as they were when the response was linked, not the package’s current order.</p>}
      <ul className="cited">
        {cited.map(id => {
          const s = sources.get(id);
          return <li key={id}><span className="sid">{id}</span>{s ? (s.url.startsWith('http') ? <a href={s.url} target="_blank" rel="noopener noreferrer">{s.title || s.url}</a> : <span>{s.title}</span>) : <span className="muted">{response.sources.length ? 'Not in the recorded sources' : 'Unknown source'}</span>}</li>;
        })}
      </ul>
    </section>}
  </article>;
}
