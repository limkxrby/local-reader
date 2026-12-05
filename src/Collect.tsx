import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Article } from './model';
import { COLLECT_CONCURRENCY, MAX_COLLECT, alreadyGranted, collectTab, hasTabAccess, listTabs, requestTabAccess, runLimited, sitePattern, type TabCandidate } from './tabs';
import { formatTokens } from './tokens';
import { comparableUrl } from './workspace';

export function Modal({ title, onClose, busy = false, children, footer, wide = false }: { title: string; onClose: () => void; busy?: boolean; children: ReactNode; footer: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
    return () => dialog.close();
  }, []);
  return <dialog ref={ref} className={`modal${wide ? ' wide' : ''}`} aria-labelledby={titleId} onCancel={event => { event.preventDefault(); if (!busy) onClose(); }}>
    <div className="modal-head"><h2 id={titleId}>{title}</h2><button type="button" className="icon" aria-label="Close" disabled={busy} onClick={onClose}>✕</button></div>
    <div className="modal-body">{children}</div>
    <div className="modal-foot">{footer}</div>
  </dialog>;
}

type State = { state: 'waiting' | 'reading' | 'done' | 'failed' | 'stopped'; text?: string };

// Lists open tabs and reads only the ones the user ticks, after Chrome grants access
// to those sites for this collection. Access added here is removed when it finishes.
export function CollectTabs({ existing, onAdd, onClose }: { existing: Set<string>; onAdd: (article: Article) => number; onClose: () => void }) {
  const [access, setAccess] = useState<'checking' | 'needed' | 'granted'>('checking');
  const [allWindows, setAllWindows] = useState(false);
  const [tabs, setTabs] = useState<TabCandidate[] | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());
  const [status, setStatus] = useState<Record<number, State>>({});
  const [running, setRunning] = useState(false);
  const [error, setError] = useState('');
  const granted = useRef<Set<string>>(new Set());
  const stop = useRef(false);

  async function refresh(all = allWindows) {
    setError('');
    try {
      const list = await listTabs(all);
      granted.current = await alreadyGranted([...new Set(list.filter(t => !t.reason).map(t => sitePattern(t.url)))]);
      setTabs(list);
      setChecked(current => new Set([...current].filter(id => list.some(t => t.tabId === id))));
    } catch { setError('Open tabs could not be listed. Try again.'); }
  }

  useEffect(() => {
    void hasTabAccess().then(ok => { setAccess(ok ? 'granted' : 'needed'); if (ok) void refresh(); }, () => setAccess('needed'));
  }, []);

  const blocked = (tab: TabCandidate) => tab.reason || (tab.duplicateOf !== undefined ? 'Same address as another tab.' : '')
    || (existing.has(comparableUrl(tab.url)) && status[tab.tabId]?.state !== 'done' ? 'Already in your sources.' : '');
  const eligible = useMemo(() => (tabs ?? []).filter(t => !blocked(t) && status[t.tabId]?.state !== 'done'), [tabs, existing, status]);
  const allChecked = eligible.length > 0 && eligible.every(t => checked.has(t.tabId));
  const toggle = (id: number, on: boolean) => setChecked(current => { const next = new Set(current); if (on) next.add(id); else next.delete(id); return next; });

  async function collect(ids: number[]) {
    if (!tabs || !ids.length || running) return;
    setError('');
    const targets = tabs.filter(t => ids.includes(t.tabId));
    const patterns = [...new Set(targets.map(t => sitePattern(t.url)))];
    // Called directly from the click so Chrome can show its permission prompt.
    const ok = await chrome.permissions.request({ origins: patterns }).catch(() => false);
    if (!ok) { setError('Site access was not granted, so no tabs were read. Choose Collect again to allow it.'); return; }
    const added = patterns.filter(p => !granted.current.has(p));
    stop.current = false;
    setRunning(true);
    setStatus(current => ({ ...current, ...Object.fromEntries(targets.map(t => [t.tabId, { state: 'waiting' } as State])) }));
    try {
      await runLimited(targets, COLLECT_CONCURRENCY, async tab => {
        setStatus(current => ({ ...current, [tab.tabId]: { state: 'reading' } }));
        try {
          const article = await collectTab(tab.tabId);
          if (stop.current) { setStatus(current => ({ ...current, [tab.tabId]: { state: 'stopped', text: 'Stopped before it was added.' } })); return; }
          const tokens = onAdd(article);
          setStatus(current => ({ ...current, [tab.tabId]: { state: 'done', text: `Added · ${formatTokens(tokens)}` } }));
        } catch (err) {
          const message = (err instanceof Error ? err.message : '').replace(/^Uncaught Error: /, '') || 'This tab could not be read.';
          setStatus(current => ({ ...current, [tab.tabId]: { state: 'failed', text: message } }));
        }
      }, () => stop.current);
    } finally {
      setStatus(current => Object.fromEntries(Object.entries(current).map(([id, s]) => [id, s.state === 'waiting' ? { state: 'stopped', text: 'Not read.' } : s])));
      if (added.length) await chrome.permissions.remove({ origins: added }).catch(() => false);
      setChecked(new Set());
      setRunning(false);
    }
  }

  const done = Object.values(status).filter(s => s.state === 'done').length;
  const footer = access !== 'granted' ? <button type="button" onClick={onClose}>Cancel</button> : <>
    <span className="muted small grow">{running ? 'Reading tabs on this device…' : checked.size > MAX_COLLECT ? `Select up to ${MAX_COLLECT} tabs at a time.` : done ? `${done} added to your sources.` : `${checked.size} selected`}</span>
    {running ? <button type="button" onClick={() => { stop.current = true; }}>Stop</button>
      : <button type="button" onClick={onClose}>{done ? 'Done' : 'Cancel'}</button>}
    <button type="button" className="primary" disabled={running || !checked.size || checked.size > MAX_COLLECT} onClick={() => void collect([...checked])}>Collect {checked.size || ''} tab{checked.size === 1 ? '' : 's'}</button>
  </>;

  return <Modal title="Collect open tabs" onClose={onClose} busy={running} footer={footer} wide>
    {access === 'checking' && <p role="status" className="muted">Checking access…</p>}
    {access === 'needed' && <div className="permission">
      <p>To list your open tabs, Chrome will ask you to let Local Reader <strong>read your browsing history</strong>. Local Reader uses this only to show the titles and addresses of open tabs in this panel. Nothing is read from a page until you choose it, and nothing is sent anywhere.</p>
      <p className="muted small">When you collect, Chrome also asks for access to the sites you picked. Access added for a collection is removed when it finishes. You can remove tab access at any time in Settings.</p>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="button" className="primary" onClick={async () => {
        const ok = await requestTabAccess().catch(() => false);
        if (ok) { setAccess('granted'); await refresh(); } else setError('Tab access was not granted. Nothing was read.');
      }}>Allow tab access</button>
    </div>}
    {access === 'granted' && <>
      <div className="collect-bar">
        <fieldset className="segmented" disabled={running}>
          <legend className="visually-hidden">Tabs to show</legend>
          <label><input type="radio" name="scope" checked={!allWindows} onChange={() => { setAllWindows(false); void refresh(false); }} /> This window</label>
          <label><input type="radio" name="scope" checked={allWindows} onChange={() => { setAllWindows(true); void refresh(true); }} /> All windows</label>
        </fieldset>
        <label className="check"><input type="checkbox" disabled={running || !eligible.length} checked={allChecked} onChange={e => setChecked(e.target.checked ? new Set(eligible.map(t => t.tabId)) : new Set())} /> Select all readable tabs ({eligible.length})</label>
        <button type="button" className="link" disabled={running} onClick={() => void refresh()}>Refresh list</button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {!tabs ? <p role="status" className="muted">Listing tabs…</p> : !tabs.length ? <p className="muted">No other tabs are open{allWindows ? '' : ' in this window'}.</p> :
        <ul className="tab-list" aria-label="Open tabs">
          {tabs.map(tab => {
            const reason = blocked(tab);
            const s = status[tab.tabId];
            return <li key={tab.tabId} className={reason ? 'blocked' : ''}>
              <input type="checkbox" id={`tab-${tab.tabId}`} disabled={Boolean(reason) || running || s?.state === 'done'} checked={checked.has(tab.tabId)} onChange={e => toggle(tab.tabId, e.target.checked)} />
              <label htmlFor={`tab-${tab.tabId}`}><span className="tab-title">{tab.title}</span><span className="tab-domain">{tab.domain || tab.url.slice(0, 80) || 'Unknown address'}</span></label>
              <span className={`tab-status ${s?.state ?? (reason ? 'note' : '')}`} aria-live="polite">
                {s ? s.state === 'waiting' ? 'Waiting' : s.state === 'reading' ? 'Reading…' : s.text : reason}
              </span>
              {s?.state === 'failed' && !running && <button type="button" className="small-button" onClick={() => void collect([tab.tabId])} aria-label={`Retry ${tab.title}`}>Retry</button>}
            </li>;
          })}
        </ul>}
      <p className="muted small">Pages are read on this device, two at a time. Restricted pages, PDFs and unloaded tabs are skipped.</p>
    </>}
  </Modal>;
}

export function AddSaved({ articles, existing, onAdd, onClose }: { articles: Article[]; existing: Set<string>; onAdd: (articles: Article[]) => void; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const available = articles.filter(a => !a.deleted && a.text);
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  const shown = available.filter(a => words.every(w => `${a.title} ${a.url} ${a.byline}`.toLocaleLowerCase().includes(w))).slice(0, 300);
  const footer = <>
    <span className="muted small grow">{checked.size} selected</span>
    <button type="button" onClick={onClose}>Cancel</button>
    <button type="button" className="primary" disabled={!checked.size} onClick={() => onAdd(available.filter(a => checked.has(a.url)))}>Add {checked.size || ''} article{checked.size === 1 ? '' : 's'}</button>
  </>;
  return <Modal title="Add saved articles" onClose={onClose} footer={footer} wide>
    {!available.length ? <p className="muted">Your library has no saved articles with text yet. Save a page from the toolbar first.</p> : <>
      <label className="field"><span>Search your library</span><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Title, website or author" /></label>
      <ul className="tab-list" aria-label="Saved articles">
        {shown.map(a => {
          const added = existing.has(comparableUrl(a.url));
          return <li key={a.url} className={added ? 'blocked' : ''}>
            <input type="checkbox" id={`saved-${a.url}`} disabled={added} checked={checked.has(a.url)} onChange={e => setChecked(current => { const next = new Set(current); if (e.target.checked) next.add(a.url); else next.delete(a.url); return next; })} />
            <label htmlFor={`saved-${a.url}`}><span className="tab-title">{a.title}</span><span className="tab-domain">{new URL(a.url).hostname.replace(/^www\./, '')}{a.annotations.length ? ` · ${a.annotations.length} highlight${a.annotations.length === 1 ? '' : 's'}` : ''}{a.notes.trim() ? ' · notes' : ''}</span></label>
            <span className="tab-status note">{added ? 'Already in your sources.' : ''}</span>
          </li>;
        })}
      </ul>
      {!shown.length && <p className="muted">No saved articles match.</p>}
    </>}
  </Modal>;
}
