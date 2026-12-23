import { ModeSwitch, useClassic } from './ModeSwitch';
import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Article } from './model';
import { PLATFORMS, validateCustomPlatformUrl, type PlatformId } from './platforms';
import { DEFAULT_SETTINGS, NO_TEMPLATE, allPrompts, type AiSettings, type PromptTemplate } from './prompts';
import { deletePrompt, getSettings, listArticles, listPrompts, savePrompt, updateSettings } from './storage';
import { hasTabAccess, removeTabAccess } from './tabs';
import { TemplateSelect } from './TemplateSelect';
import { TOKEN_ESTIMATE_NOTE } from './tokens';
import { Builder } from './ContextWorkspace';
import './theme.css';
import './context.css';

type View = 'builder' | 'prompts' | 'settings';
const viewFromHash = (): View => location.hash === '#prompts' ? 'prompts' : location.hash === '#settings' ? 'settings' : 'builder';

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
  const [tabAccess, setTabAccess] = useState<boolean | null>(null);
  useEffect(() => { void hasTabAccess().then(setTabAccess, () => setTabAccess(false)); }, []);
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
    <section className="panel">
      <h2>Tab collection</h2>
      <p className="small">{tabAccess ? 'Local Reader may list the titles and addresses of your open tabs when you open Collect tabs. It reads a page only when you collect it.' : 'Tab access is off. Collect tabs asks for it the first time you use it.'}</p>
      {tabAccess && <div className="actions"><button type="button" onClick={async () => {
        const removed = await removeTabAccess().catch(() => false);
        setTabAccess(!removed);
        say(removed ? 'Tab access removed.' : 'Tab access could not be removed. Remove it in chrome://extensions instead.');
      }}>Remove tab access</button></div>}
    </section>
    <section className="panel about">
      <h2>Privacy</h2>
      <p>Pages are read only when you open the toolbar button, collect a tab or choose a saved article. Extraction, Markdown conversion and token estimates run on this device. Local Reader copies text to your clipboard when you click, and opens an AI site only when you ask. It never sends your pages, notes or browsing history to any service.</p>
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
      <a className="brand" href="library.html"><img src="icons/icon-32.png" srcSet="icons/icon-48.png 1.5x, icons/icon-64.png 2x, icons/icon-128.png 4x" alt="" width="32" height="32" /><span>Local Reader</span></a>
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

function ModeGate() {
  const classic = useClassic();
  const [opened, setOpened] = useState(!classic);
  useEffect(() => { if (!classic) setOpened(true); }, [classic]);
  return <>
    {classic && <main><h1>Classic Mode</h1><p>Switch to AI Research Mode to use the research tools.</p>
      <ModeSwitch /> <a href="library.html">Open library</a></main>}
    {opened && <div hidden={classic}><App /></div>}
  </>;
}

createRoot(document.getElementById('root')!).render(<ModeGate />);
