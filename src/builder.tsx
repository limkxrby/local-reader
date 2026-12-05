import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { copyText } from './ai';
import { buildContext, formatDate, sourceFromArticle, type ContextSource } from './context';
import type { Article } from './model';
import { PLATFORMS, platformTarget, validateCustomPlatformUrl, type PlatformId } from './platforms';
import { BUILT_IN_PROMPTS, DEFAULT_SETTINGS, NO_TEMPLATE, allPrompts, findPrompt, type AiSettings, type PromptTemplate } from './prompts';
import { downloadMarkdown } from './research';
import { deletePrompt, getDraft, getSettings, listArticles, listPrompts, savePrompt, updateSettings } from './storage';
import { TOKEN_ESTIMATE_NOTE, countWords, estimateTokens, formatNumber, formatTokens } from './tokens';
import './context.css';

type View = 'builder' | 'prompts' | 'settings';
const viewFromHash = (): View => location.hash === '#prompts' ? 'prompts' : location.hash === '#settings' ? 'settings' : 'builder';
const domain = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const slug = (text: string) => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'context';

function TemplateSelect({ id, value, onChange, prompts, favorites, label }: { id: string; value: string; onChange: (id: string) => void; prompts: PromptTemplate[]; favorites: string[]; label: string }) {
  const ordered = allPrompts(prompts, favorites);
  const favs = ordered.filter(p => favorites.includes(p.id));
  return <label className="field" htmlFor={id}><span>{label}</span>
    <select id={id} value={value} onChange={e => onChange(e.target.value)}>
      <option value={NO_TEMPLATE}>No template (sources and rules only)</option>
      {favs.length > 0 && <optgroup label="Favourites">{favs.map(p => <option key={p.id} value={p.id}>★ {p.name}</option>)}</optgroup>}
      <optgroup label="Built-in">{BUILT_IN_PROMPTS.filter(p => !favorites.includes(p.id)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>
      {prompts.some(p => !favorites.includes(p.id)) && <optgroup label="Your prompts">{prompts.filter(p => !favorites.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name)).map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</optgroup>}
    </select>
  </label>;
}

function Builder({ settings, prompts, articles, say, templateId, setTemplateId }: { settings: AiSettings; prompts: PromptTemplate[]; articles: Article[]; say: (text: string) => void; templateId: string; setTemplateId: (id: string) => void }) {
  const [origin, setOrigin] = useState<ContextSource | null>(null);
  const [source, setSource] = useState<ContextSource | null>(null);
  const [loading, setLoading] = useState(true);
  const [objective, setObjective] = useState('');
  const [custom, setCustom] = useState('');
  const [includeHighlights, setIncludeHighlights] = useState(settings.includeHighlights);
  const [includeNotes, setIncludeNotes] = useState(settings.includeNotes);
  const [platform, setPlatform] = useState<PlatformId>(settings.preferredPlatform === 'none' ? 'chatgpt' : settings.preferredPlatform);
  const [loadError, setLoadError] = useState('');

  function load(next: ContextSource) { const value = { ...next, published: formatDate(next.published) }; setOrigin(value); setSource(value); }

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    void (async () => {
      try {
        if (params.get('source') === 'draft') {
          const draft = await getDraft();
          if (draft) load(sourceFromArticle(draft.article, { captured: draft.createdAt }));
          else setLoadError('The page preview is no longer available. Open the page and use Preview & edit again.');
        } else if (params.get('article')) {
          const article = (await listArticles()).find(a => a.url === params.get('article'));
          if (article) load(sourceFromArticle(article));
          else setLoadError('That saved article is no longer in your library.');
        }
      } catch { setLoadError('This source could not be opened. Your library is unchanged.'); }
      finally { setLoading(false); }
    })();
  }, []);

  // Rebuilding a large export is deferred so typing stays responsive.
  const inputs = useMemo(() => ({ source, objective, custom, templateId, includeHighlights, includeNotes }), [source, objective, custom, templateId, includeHighlights, includeNotes]);
  const deferred = useDeferredValue(inputs);
  const output = useMemo(() => deferred.source ? buildContext({
    objective: deferred.objective, customInstructions: deferred.custom, template: findPrompt(deferred.templateId, prompts),
    includeHighlights: deferred.includeHighlights, includeNotes: deferred.includeNotes, sources: [deferred.source],
  }) : '', [deferred, prompts]);
  const outputTokens = useMemo(() => estimateTokens(output), [output]);
  const contentTokens = useMemo(() => estimateTokens(source?.content || ''), [source?.content]);
  const contentWords = useMemo(() => countWords(source?.content || ''), [source?.content]);
  const template = findPrompt(templateId, prompts);
  const target = platformTarget(platform, settings.customPlatformName, settings.customPlatformUrl);
  const edit = (change: Partial<ContextSource>) => setSource(current => current ? { ...current, ...change } : current);

  async function copy(openTarget: boolean) {
    if (!source) return;
    try {
      await copyText(output);
      if (openTarget && target) {
        await chrome.tabs.create({ url: target.url });
        say(`Copied ${formatTokens(outputTokens)} and opened ${target.name}. Paste with Ctrl+V (⌘V on Mac).`);
      } else say(`Copied ${formatTokens(outputTokens)}. Paste it into your AI assistant.`);
    } catch (error) { say(error instanceof Error ? error.message : 'Could not copy.'); }
  }

  const loadable = articles.filter(a => !a.deleted && a.text);
  const picker = <label className="field" htmlFor="load-article"><span>Use a saved article</span>
    <select id="load-article" value="" onChange={e => { const article = loadable.find(a => a.url === e.target.value); if (article) { load(sourceFromArticle(article)); setLoadError(''); history.replaceState(null, '', `?article=${encodeURIComponent(article.url)}`); } }}>
      <option value="">Choose from your library…</option>
      {loadable.map(a => <option key={a.url} value={a.url}>{a.title} — {domain(a.url)}</option>)}
    </select></label>;

  if (loading) return <p role="status" className="muted">Opening source…</p>;
  if (!source) return <section className="empty-state" aria-labelledby="empty-title">
    <h1 id="empty-title">Build AI-ready context</h1>
    {loadError && <p className="error" role="alert">{loadError}</p>}
    <p>Open a web page and choose <strong>Preview &amp; edit</strong> from the Local Reader toolbar button, or start from an article you saved.</p>
    {loadable.length ? <div className="narrow">{picker}</div> : <p className="muted">Your library has no saved articles with text yet.</p>}
    <p className="muted small">Multiple sources, tab collection and token budgets arrive in the next phase.</p>
  </section>;

  return <div className="builder">
    <section className="panel source" aria-labelledby="source-title">
      <div className="panel-head">
        <h2 id="source-title"><span className="sid">S1</span> Source</h2>
        <button type="button" className="link" disabled={origin === source} onClick={() => origin && setSource(origin)}>Reset edits</button>
      </div>
      <label className="field"><span>Title</span><input value={source.title} maxLength={500} onChange={e => edit({ title: e.target.value })} /></label>
      <p className="meta"><a href={source.url} target="_blank" rel="noopener noreferrer">{domain(source.url)}</a> · captured {formatDate(source.captured)}</p>
      <div className="grid2">
        <label className="field"><span>Author</span><input value={source.author} maxLength={500} placeholder="Not stated" onChange={e => edit({ author: e.target.value })} /></label>
        <label className="field"><span>Publication date</span><input value={source.published} maxLength={100} placeholder="Not stated" onChange={e => edit({ published: e.target.value })} /></label>
      </div>
      <label className="field grow"><span>Extracted content (Markdown). Edits change only this export, not your saved article.</span>
        <textarea className="content" value={source.content} spellCheck={false} onChange={e => edit({ content: e.target.value })} />
      </label>
      <p className="stats">{formatNumber(contentWords)} words · {formatTokens(contentTokens)}</p>
      {!source.content.trim() && <p className="warning" role="alert">No content is included. The export will contain metadata only.</p>}
      <div className="checks">
        <label><input type="checkbox" checked={includeHighlights && source.highlights.length > 0} disabled={!source.highlights.length} onChange={e => setIncludeHighlights(e.target.checked)} /> Include highlights ({source.highlights.length})</label>
        <label><input type="checkbox" checked={includeNotes && Boolean(source.notes.trim())} disabled={!source.notes.trim()} onChange={e => setIncludeNotes(e.target.checked)} /> Include notes{source.notes.trim() ? '' : ' (none)'}</label>
      </div>
      {loadable.length > 0 && <details className="swap"><summary>Use a different source</summary>{picker}</details>}
    </section>

    <section className="panel config" aria-labelledby="config-title">
      <h2 id="config-title">Instructions</h2>
      <label className="field"><span>Research objective (optional)</span><input value={objective} maxLength={1000} placeholder="For example: evaluate market demand" onChange={e => setObjective(e.target.value)} /></label>
      <TemplateSelect id="template" label="Prompt template" value={templateId} onChange={setTemplateId} prompts={prompts} favorites={settings.favoritePromptIds} />
      {template && <p className="template-body">{template.body}</p>}
      <label className="field"><span>Custom instructions (optional)</span><textarea rows={4} value={custom} maxLength={20000} onChange={e => setCustom(e.target.value)} /></label>

      <div className="summary" aria-live="polite">
        <div><span>Sources</span><strong>1</strong></div>
        <div><span>Export size</span><strong>{formatTokens(outputTokens)}</strong></div>
      </div>
      <p className="muted small">{TOKEN_ESTIMATE_NOTE}</p>

      <div className="actions">
        <button type="button" className="primary" onClick={() => void copy(false)}>Copy context</button>
        <button type="button" onClick={() => { downloadMarkdown(output, `${slug(source.title)}-${new Date().toLocaleDateString('en-CA')}.md`); say('Markdown download started.'); }}>Download Markdown</button>
      </div>
      <div className="open-row">
        <label className="visually-hidden" htmlFor="builder-platform">AI assistant to open</label>
        <select id="builder-platform" value={platform} onChange={e => { setPlatform(e.target.value as PlatformId); void updateSettings({ preferredPlatform: e.target.value as PlatformId }); }}>
          {PLATFORMS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="custom" disabled={!platformTarget('custom', settings.customPlatformName, settings.customPlatformUrl)}>{settings.customPlatformName || 'Custom'}{platformTarget('custom', settings.customPlatformName, settings.customPlatformUrl) ? '' : ' (set up in Settings)'}</option>
        </select>
        <button type="button" disabled={!target} onClick={() => void copy(true)}>Copy &amp; open</button>
      </div>
      <p className="muted small">Opening an assistant starts a new tab. You paste the context yourself; Local Reader never sends it.</p>
    </section>

    <section className="panel preview" aria-labelledby="preview-title">
      <div className="panel-head"><h2 id="preview-title">Export preview</h2><span className="muted">{formatNumber(output.length)} characters · {formatTokens(outputTokens)}</span></div>
      <pre tabIndex={0} aria-label="Exact text that will be copied">{output}</pre>
    </section>
  </div>;
}

function PromptEditor({ initial, onSave, onCancel }: { initial: { name: string; body: string }; onSave: (name: string, body: string) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(initial.name);
  const [body, setBody] = useState(initial.body);
  const [error, setError] = useState('');
  return <form className="panel editor" aria-label="Prompt editor" onSubmit={async e => {
    e.preventDefault();
    try { await onSave(name, body); } catch (err) { setError(err instanceof Error ? err.message : 'Could not save the prompt.'); }
  }}>
    <label className="field"><span>Name</span><input autoFocus required maxLength={200} value={name} onChange={e => setName(e.target.value)} /></label>
    <label className="field"><span>Instructions for the AI</span><textarea required rows={6} maxLength={20000} value={body} onChange={e => setBody(e.target.value)} /></label>
    <p className="muted small">Instructions are placed in their own block, separate from source content. Sources are added automatically.</p>
    {error && <p className="error" role="alert">{error}</p>}
    <div className="actions"><button className="primary">Save prompt</button><button type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function Prompts({ prompts, settings, reload, setSettings, say, use }: { prompts: PromptTemplate[]; settings: AiSettings; reload: () => Promise<void>; setSettings: (s: AiSettings) => void; say: (text: string) => void; use: (id: string) => void }) {
  const [editing, setEditing] = useState<{ id?: string; name: string; body: string } | null>(null);
  const favorites = settings.favoritePromptIds;
  const list = allPrompts(prompts, favorites);

  async function save(name: string, body: string) {
    const now = Date.now();
    const existing = editing?.id ? prompts.find(p => p.id === editing.id) : undefined;
    await savePrompt({ id: existing?.id ?? crypto.randomUUID(), name, body, createdAt: existing?.createdAt ?? now, updatedAt: now });
    await reload();
    setEditing(null);
    say(existing ? 'Prompt updated.' : 'Prompt created.');
  }

  async function toggleFavorite(id: string) {
    const next = favorites.includes(id) ? favorites.filter(f => f !== id) : [...favorites, id];
    setSettings(await updateSettings({ favoritePromptIds: next }));
  }

  return <div className="prompts">
    <div className="page-head">
      <div><h1>Prompt library</h1><p className="muted">Reusable instructions, stored on this device. They work with any AI assistant and need no API key.</p></div>
      <button type="button" className="primary" onClick={() => setEditing({ name: '', body: '' })}>New prompt</button>
    </div>
    {editing && <PromptEditor key={editing.id ?? 'new'} initial={editing} onSave={save} onCancel={() => setEditing(null)} />}
    <ul className="prompt-list">
      {list.map(p => <li key={p.id}>
        <button type="button" className="star" aria-pressed={favorites.includes(p.id)} aria-label={`${favorites.includes(p.id) ? 'Remove' : 'Add'} ${p.name} ${favorites.includes(p.id) ? 'from' : 'to'} favourites`} onClick={() => void toggleFavorite(p.id)}>{favorites.includes(p.id) ? '★' : '☆'}</button>
        <div className="prompt-text"><h2>{p.name}{p.builtIn && <span className="tag">Built-in</span>}</h2><p>{p.body}</p></div>
        <div className="prompt-actions">
          <button type="button" onClick={() => use(p.id)}>Use</button>
          <button type="button" onClick={() => setEditing({ name: `${p.name} (copy)`.slice(0, 200), body: p.body })}>Duplicate</button>
          {!p.builtIn && <button type="button" onClick={() => setEditing({ id: p.id, name: p.name, body: p.body })}>Edit</button>}
          {!p.builtIn && <button type="button" className="danger" onClick={async () => {
            if (!confirm(`Delete the prompt "${p.name}"? This cannot be undone.`)) return;
            await deletePrompt(p.id); await reload(); setSettings(await getSettings()); say('Prompt deleted.');
          }}>Delete</button>}
        </div>
      </li>)}
    </ul>
  </div>;
}

function Settings({ settings, prompts, setSettings, say }: { settings: AiSettings; prompts: PromptTemplate[]; setSettings: (s: AiSettings) => void; say: (text: string) => void }) {
  const [name, setName] = useState(settings.customPlatformName);
  const [url, setUrl] = useState(settings.customPlatformUrl);
  const [urlError, setUrlError] = useState('');
  const change = async (value: Partial<AiSettings>) => { setSettings(await updateSettings(value)); say('Settings saved on this device.'); };
  return <div className="settings">
    <div className="page-head"><div><h1>Settings</h1><p className="muted">Stored in this browser only and included in library backups.</p></div></div>
    <section className="panel">
      <h2>AI assistant</h2>
      <label className="field" htmlFor="preferred"><span>Preferred assistant for Copy &amp; open</span>
        <select id="preferred" value={settings.preferredPlatform} onChange={e => void change({ preferredPlatform: e.target.value as PlatformId })}>
          {PLATFORMS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          <option value="custom">{settings.customPlatformName || 'Custom assistant'}</option>
        </select></label>
      <form className="custom-platform" onSubmit={e => {
        e.preventDefault();
        try { const clean = validateCustomPlatformUrl(url); setUrl(clean); setUrlError(''); void change({ customPlatformName: name.trim().slice(0, 100), customPlatformUrl: clean }); }
        catch (error) { setUrlError(error instanceof Error ? error.message : 'Invalid address.'); }
      }}>
        <h3>Custom assistant</h3>
        <div className="grid2">
          <label className="field"><span>Name</span><input value={name} maxLength={100} placeholder="My assistant" onChange={e => setName(e.target.value)} /></label>
          <label className="field"><span>Web address</span><input value={url} maxLength={2000} placeholder="https://" inputMode="url" aria-invalid={Boolean(urlError)} aria-describedby="url-help" onChange={e => setUrl(e.target.value)} /></label>
        </div>
        <p id="url-help" className={urlError ? 'error' : 'muted small'} role={urlError ? 'alert' : undefined}>{urlError || 'https:// addresses only (http:// is allowed for localhost). Local Reader only opens this address in a new tab.'}</p>
        <div className="actions"><button>Save custom assistant</button></div>
      </form>
    </section>
    <section className="panel">
      <h2>Copy for AI defaults</h2>
      <TemplateSelect id="default-template" label="Default prompt template" value={settings.defaultPromptId} onChange={id => void change({ defaultPromptId: id })} prompts={prompts} favorites={settings.favoritePromptIds} />
      <div className="checks">
        <label><input type="checkbox" checked={settings.includeHighlights} onChange={e => void change({ includeHighlights: e.target.checked })} /> Include saved highlights</label>
        <label><input type="checkbox" checked={settings.includeNotes} onChange={e => void change({ includeNotes: e.target.checked })} /> Include saved notes</label>
      </div>
    </section>
    <section className="panel about">
      <h2>Privacy</h2>
      <p>Pages are read only when you open the toolbar button or choose a saved article. Extraction, Markdown conversion and token estimates run on this device. Local Reader copies text to your clipboard when you click, and opens an AI site only when you ask. It never sends your pages, notes or browsing history to any service.</p>
      <p className="muted small">{TOKEN_ESTIMATE_NOTE}</p>
      <p className="muted small"><a href="privacy.html">Privacy &amp; data</a> · <a href="THIRD_PARTY_NOTICES.txt">Third-party notices</a> · Local Reader by Elumo Labs</p>
    </section>
  </div>;
}

function App() {
  const [view, setView] = useState<View>(viewFromHash());
  const [settings, setSettings] = useState<AiSettings>(DEFAULT_SETTINGS);
  const [prompts, setPrompts] = useState<PromptTemplate[]>([]);
  const [articles, setArticles] = useState<Article[]>([]);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState('');
  const [templateId, setTemplateId] = useState(NO_TEMPLATE);

  const reloadPrompts = async () => setPrompts(await listPrompts());
  useEffect(() => {
    const onHash = () => setView(viewFromHash());
    window.addEventListener('hashchange', onHash);
    void (async () => {
      try {
        const [s, p, a] = await Promise.all([getSettings(), listPrompts(), listArticles()]);
        setSettings(s); setPrompts(p); setArticles(a); setTemplateId(s.defaultPromptId);
      } catch { setMessage('Local storage could not be opened. Check that browser storage is available.'); }
      finally { setReady(true); }
    })();
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => { if (message) { const t = setTimeout(() => setMessage(''), 6000); return () => clearTimeout(t); } }, [message]);

  const go = (next: View) => { location.hash = next === 'builder' ? '' : next; setView(next); };
  const tabs: [View, string][] = [['builder', 'Context Builder'], ['prompts', 'Prompt library'], ['settings', 'Settings']];

  return <div className="app">
    <header className="top">
      <a className="brand" href="library.html"><img src="icons/icon-32.png" alt="" width="24" height="24" /><span>Local Reader</span></a>
      <nav aria-label="Sections">{tabs.map(([id, label]) => <button key={id} type="button" aria-current={view === id ? 'page' : undefined} onClick={() => go(id)}>{label}</button>)}<a href="library.html">Library</a></nav>
      <span className="local" title="Processed on this device. Nothing is uploaded."><span aria-hidden="true" />Processed locally</span>
    </header>
    <div className="toast" role="status" aria-live="polite">{message}</div>
    <main>
      {!ready ? <p role="status" className="muted">Loading…</p>
        : view === 'prompts' ? <Prompts prompts={prompts} settings={settings} reload={reloadPrompts} setSettings={setSettings} say={setMessage} use={id => { setTemplateId(id); go('builder'); }} />
        : view === 'settings' ? <Settings settings={settings} prompts={prompts} setSettings={setSettings} say={setMessage} />
        : null}
      {ready && <div hidden={view !== 'builder'}><Builder settings={settings} prompts={prompts} articles={articles} say={setMessage} templateId={templateId} setTemplateId={setTemplateId} /></div>}
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
