import { memo, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { copyText } from './ai';
import { AddSaved, CollectDocs, CollectTabs } from './Collect';
import { formatDate, isLocalFile, localFileName, sourceFromArticle, type ContextSource } from './context';
import { EXPORT_FORMATS, downloadFile, type ExportFormat } from './formats';
import { localPdfUrl, pdfToSource } from './pdf';
import { REDACT_PATTERNS, parseTerms, type RedactPattern } from './redact';
import type { Collected } from './tabs';
import { validateArticle, type Article } from './model';
import { PLATFORMS, platformTarget, type PlatformId } from './platforms';
import { NO_TEMPLATE, findPrompt, type AiSettings, type PromptTemplate } from './prompts';
import { clearDraft, deletePackage, getDraft, getWorkspace, listArticles, listCollections, listPackages, openWorkspaceWriter, savePackage, saveWorkspace, takeHandoff, updateSettings } from './storage';
import { resolvePackage, workspaceFromPackage, type Collection, type ContextPackage, type ResolvedSource } from './collections';
import { OpenPackages, ReviewPackage, SavePackage } from './Packages';
import { TemplateSelect } from './TemplateSelect';
import { TOKEN_ESTIMATE_NOTE, countWords, estimateTokens, formatNumber, formatTokens } from './tokens';
import {
  BUDGET_PRESETS, CONTENT_MODES, MAX_BUDGET, MAX_SOURCES, blocksOf, buildPackage, comparableUrl, emptyWorkspace, modeLabel, newSource, splitSections,
  type ContentMode, type PackageReport, type Similarity, type SourceReport, type Workspace, type WorkspaceSource,
} from './workspace';

const domain = (url: string) => isLocalFile(url) ? 'Local file' : (() => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } })();
const slug = (text: string) => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'context';
const clip = (text: string, max: number) => text.length > max ? `${text.slice(0, max).trimEnd()}…` : text;

interface Notice { text: string; details?: string[]; action?: { label: string; run: () => void } }

function addSources(ws: Workspace, list: ContextSource[]) {
  const known = new Map(ws.sources.map(s => [comparableUrl(s.source.url), s]));
  const added: WorkspaceSource[] = [];
  const skipped: WorkspaceSource[] = [];
  let full = 0;
  for (const source of list) {
    const existing = known.get(comparableUrl(source.url));
    if (existing) { skipped.push(existing); continue; }
    if (ws.sources.length + added.length >= MAX_SOURCES) { full++; continue; }
    const item = newSource({ ...source, published: formatDate(source.published) });
    added.push(item);
    known.set(comparableUrl(source.url), item);
  }
  return { ws: { ...ws, sources: [...ws.sources, ...added] }, added, skipped, full };
}

export function Builder({ settings, prompts, articles, say, templateId, setTemplateId }: { settings: AiSettings; prompts: PromptTemplate[]; articles: Article[]; say: (text: string) => void; templateId: string; setTemplateId: (id: string) => void }) {
  const [ws, setWs] = useState<Workspace | null>(null);
  const [selectedId, setSelectedId] = useState('');
  const [dialog, setDialog] = useState<'collect' | 'docs' | 'saved' | 'save-package' | 'packages' | null>(null);
  const [reading, setReading] = useState('');
  const pdfInput = useRef<HTMLInputElement>(null);
  const [review, setReview] = useState<{ pkg: ContextPackage; resolved: ResolvedSource[] } | null>(null);
  const [loaded, setLoaded] = useState<ContextPackage | null>(null);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [packages, setPackages] = useState<ContextPackage[]>([]);
  const [generation, setGeneration] = useState(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [loadError, setLoadError] = useState('');
  const [library, setLibrary] = useState(articles);
  const [platform, setPlatform] = useState<PlatformId>(settings.preferredPlatform === 'none' ? 'chatgpt' : settings.preferredPlatform);

  // Fresh page text keeps the notes and highlights already saved for the same address.
  const fromArticle = (article: Article, captured?: number) => {
    const saved = library.find(a => a.url === article.url && !a.deleted);
    const merged = saved && saved !== article ? validateArticle({ ...article, notes: saved.notes, annotations: saved.annotations }) : article;
    return sourceFromArticle(merged, { captured: captured ?? (saved === article ? article.savedAt : Date.now()) });
  };

  useEffect(() => {
    const fallback = emptyWorkspace({ promptId: templateId, includeHighlights: settings.includeHighlights, includeNotes: settings.includeNotes });
    void (async () => {
      let next = fallback;
      try { next = await getWorkspace(fallback); } catch { setLoadError('Your previous sources could not be opened. Your library is unchanged.'); }
      const params = new URLSearchParams(location.search);
      let incoming: ContextSource[] = [];
      let packageId = '';
      try {
        if (params.get('source') === 'draft') {
          const draft = await getDraft();
          if (draft) { incoming = [fromArticle(draft.article, draft.createdAt)]; await clearDraft(); }
          else if (!next.sources.length) setLoadError('The page preview is no longer available. Open the page and use Preview & edit again.');
        } else if (params.get('article')) {
          const article = (await listArticles()).find(a => a.url === params.get('article') && !a.deleted);
          if (article) incoming = [sourceFromArticle(article)];
          else setLoadError('That saved article is no longer in your library.');
        } else if (params.get('source') === 'handoff') {
          const urls = await takeHandoff();
          const saved = new Map((await listArticles()).filter(a => !a.deleted && a.text).map(a => [a.url, a]));
          incoming = urls.flatMap(url => saved.has(url) ? [sourceFromArticle(saved.get(url)!)] : []);
          if (!incoming.length) setLoadError('The chosen articles are no longer available. Choose them again in your library.');
        } else if (params.get('package')) packageId = params.get('package')!;
      } catch { setLoadError('This source could not be opened. Your library is unchanged.'); }
      let selected = next.sources[0]?.id ?? '';
      if (incoming.length) {
        const result = addSources(next, incoming);
        next = result.ws;
        const item = result.added[0] ?? result.skipped[0];
        if (item) selected = item.id;
        const ids = new Set([...result.added, ...result.skipped].map(s => s.id));
        const others = next.sources.filter(s => !ids.has(s.id) && s.included).length;
        const what = incoming.length === 1 ? `“${clip(incoming[0].title, 60)}”` : `${result.added.length} article${result.added.length === 1 ? '' : 's'}`;
        const extra = `${result.skipped.length ? ` ${result.skipped.length} already in your sources ${result.skipped.length === 1 ? 'was' : 'were'} kept.` : ''}${result.full ? ` ${result.full} not added: the limit is ${MAX_SOURCES} sources.` : ''}`;
        if (result.added.length && others) {
          setNotice({ text: `Added ${what}. ${others} earlier source${others === 1 ? ' is' : 's are'} also included.${extra}`, action: { label: incoming.length === 1 ? 'Use only this page' : 'Use only these', run: () => { setWs(w => w && { ...w, sources: w.sources.map(s => ({ ...s, included: ids.has(s.id) })) }); setNotice(null); } } });
        } else if (result.added.length) { if (extra) setNotice({ text: `Added ${what}.${extra}` }); }
        else if (result.skipped.length) setNotice({ text: incoming.length === 1 ? 'This page is already in your sources. The existing copy is kept.' : `These articles are already in your sources.${extra}` });
        else if (result.full) setNotice({ text: `The Context Builder holds up to ${MAX_SOURCES} sources. Remove one to add more.` });
      }
      setWs(next);
      setSelectedId(selected);
      if (next.promptId === NO_TEMPLATE || findPrompt(next.promptId, prompts)) setTemplateId(next.promptId);
      if (params.get('collect')) setDialog('collect');
      if (packageId) {
        const pkg = (await listPackages().catch(() => [])).find(p => p.id === packageId);
        if (pkg) await openPackage(pkg);
        else setLoadError('That context package no longer exists.');
      }
      if (location.search) history.replaceState(null, '', location.pathname + location.hash);
    })();
  }, []);

  // Keep the chosen template in the workspace, including choices made in the prompt library.
  useEffect(() => { setWs(w => w && w.promptId !== templateId ? { ...w, promptId: templateId } : w); }, [templateId]);

  // Saved on this device shortly after each change, so a reload keeps the sources.
  // A change still waiting for its timer is written at once when the page is hidden or closed.
  const firstSave = useRef(true);
  const pending = useRef<Workspace | null>(null);
  useEffect(() => {
    if (!ws) return;
    pending.current = ws;
    const timer = setTimeout(() => {
      pending.current = null;
      saveWorkspace(ws).catch(() => say('Your sources could not be stored on this device. They stay open in this tab.'));
    }, firstSave.current ? 0 : 400);
    firstSave.current = false;
    return () => clearTimeout(timer);
  }, [ws]);
  useEffect(() => {
    let writer: Awaited<ReturnType<typeof openWorkspaceWriter>> | null = null;
    let active = true;
    openWorkspaceWriter().then(w => { if (active) writer = w; else w.close(); }).catch(() => undefined);
    const flush = (event: Event) => {
      if (!pending.current || !writer || (event.type === 'visibilitychange' && document.visibilityState !== 'hidden')) return;
      writer.save(pending.current);
      pending.current = null;
    };
    document.addEventListener('visibilitychange', flush);
    window.addEventListener('pagehide', flush);
    return () => { active = false; writer?.close(); document.removeEventListener('visibilitychange', flush); window.removeEventListener('pagehide', flush); };
  }, []);

  // The latest sources, so additions made between renders are counted correctly.
  const wsRef = useRef(ws);
  wsRef.current = ws;
  const deferred = useDeferredValue(ws);
  const report = useMemo(() => deferred ? buildPackage(deferred, findPrompt(deferred.promptId, prompts)) : null, [deferred, prompts]);
  const existing = useMemo(() => new Set((ws?.sources ?? []).map(s => comparableUrl(s.source.url))), [ws?.sources]);

  // Live references are read again from the library and every difference is shown first.
  async function openPackage(pkg: ContextPackage) {
    const fresh = await listArticles().catch(() => library);
    setLibrary(fresh);
    setDialog(null);
    setReview({ pkg, resolved: resolvePackage(pkg, fresh) });
  }
  function confirmPackage() {
    if (!review) return;
    // Redaction choices stay as they are: packages never store them.
    const next = { ...workspaceFromPackage(review.pkg, review.resolved), redact: ws!.redact };
    setWs(next);
    setSelectedId(next.sources[0]?.id ?? '');
    if (next.promptId === NO_TEMPLATE || findPrompt(next.promptId, prompts)) setTemplateId(next.promptId);
    setLoaded(review.pkg);
    setGeneration(g => g + 1);
    const left = review.resolved.filter(r => !r.item).length;
    setNotice({ text: `Opened “${clip(review.pkg.name, 60)}”.${left ? ` ${left} unavailable source${left === 1 ? ' was' : 's were'} left out.` : ''}` });
    setReview(null);
  }
  async function showPackages(which: 'save-package' | 'packages') {
    const [c, p, a] = await Promise.all([listCollections().catch(() => []), listPackages().catch(() => []), listArticles().catch(() => library)]);
    setCollections(c); setPackages(p); setLibrary(a);
    setDialog(which);
  }

  if (!ws || !report) return <p role="status" className="muted">Opening sources…</p>;

  const update = (change: Partial<Workspace>) => setWs(w => w && { ...w, ...change });
  const setSource = (id: string, change: (item: WorkspaceSource) => Partial<WorkspaceSource>) =>
    setWs(w => w && { ...w, sources: w.sources.map(s => s.id === id ? { ...s, ...change(s) } : s) });
  const move = (id: string, delta: number) => setWs(w => {
    if (!w) return w;
    const index = w.sources.findIndex(s => s.id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= w.sources.length) return w;
    const sources = [...w.sources];
    [sources[index], sources[target]] = [sources[target], sources[index]];
    return { ...w, sources };
  });
  const remove = (id: string) => {
    const index = ws.sources.findIndex(s => s.id === id);
    const item = ws.sources[index];
    if (!item) return;
    setWs(w => w && { ...w, sources: w.sources.filter(s => s.id !== id) });
    if (selectedId === id) setSelectedId(ws.sources[index + 1]?.id ?? ws.sources[index - 1]?.id ?? '');
    setNotice({ text: `Removed “${clip(item.source.title, 60)}”.`, action: { label: 'Undo', run: () => {
      setWs(w => w && !w.sources.some(s => s.id === id) ? { ...w, sources: [...w.sources.slice(0, index), item, ...w.sources.slice(index)] } : w);
      setSelectedId(id); setNotice(null);
    } } });
  };
  const add = (list: ContextSource[]) => {
    const result = addSources(wsRef.current!, list);
    wsRef.current = result.ws;
    setWs(w => {
      if (!w) return w;
      const known = new Set(w.sources.map(s => comparableUrl(s.source.url)));
      const fresh = result.added.filter(item => !known.has(comparableUrl(item.source.url)));
      return fresh.length ? { ...w, sources: [...w.sources, ...fresh].slice(0, MAX_SOURCES) } : w;
    });
    return result;
  };

  const current = ws.sources.find(s => s.id === selectedId) ?? ws.sources[0];
  const reports = new Map(report.included.map(r => [r.id, r]));
  const sid = (id: string) => reports.get(id)?.sid;
  const target = platformTarget(platform, settings.customPlatformName, settings.customPlatformUrl);
  const template = findPrompt(ws.promptId, prompts);
  const includedItems = ws.sources.filter(s => s.included);
  const highlightCount = includedItems.reduce((n, s) => n + s.source.highlights.length, 0);
  const noteCount = includedItems.filter(s => s.source.notes.trim()).length;

  async function copy(openTarget: boolean) {
    if (!report?.output) return;
    try {
      await copyText(report.output);
      const over = report.budget?.over ? ` It is ${formatTokens(report.budget.over)} over your budget.` : '';
      if (openTarget && target) {
        await chrome.tabs.create({ url: target.url });
        say(`Copied ${formatTokens(report.tokens)} and opened ${target.name}. Paste with Ctrl+V (⌘V on Mac).${over}`);
      } else say(`Copied ${formatTokens(report.tokens)}. Paste it into your AI assistant.${over}`);
    } catch (error) { say(error instanceof Error ? error.message : 'Could not copy.'); }
  }

  function download() {
    if (!report?.output) return;
    const single = report.included.length === 1 ? report.included[0].title : '';
    const name = slug(single || ws!.objective || 'research-context');
    const format = EXPORT_FORMATS.find(f => f.id === ws!.format)!;
    downloadFile(report.output, `${name}-${new Date().toLocaleDateString('en-CA')}.${format.extension}`, `${format.mime};charset=utf-8`);
    say(`${format.label} download started.`);
  }

  // PDFs chosen from this computer are read here; only the file name is kept, never its path.
  async function addPdfs(files: FileList | null) {
    const list = [...(files ?? [])].slice(0, 10);
    if (pdfInput.current) pdfInput.current.value = '';
    if (!list.length) return;
    const failed: string[] = [];
    let added = 0;
    for (const file of list) {
      setReading(`Reading “${clip(file.name, 60)}”…`);
      try {
        const source = await pdfToSource(await file.arrayBuffer(), { url: localPdfUrl(file.name), name: file.name });
        const result = add([source]);
        if (result.added[0]) { added++; setSelectedId(result.added[0].id); }
        else failed.push(`${file.name}: ${result.full ? `The Context Builder holds up to ${MAX_SOURCES} sources.` : 'Already in your sources.'}`);
      } catch (error) { failed.push(`${file.name}: ${error instanceof Error ? error.message : 'This PDF could not be read.'}`); }
    }
    setReading('');
    if (files && files.length > 10) failed.push(`${files.length - 10} more not read: choose up to 10 PDFs at a time.`);
    const summary = added ? `Added ${added} PDF${added === 1 ? '' : 's'}.` : 'No PDF was added.';
    setNotice({ text: failed.length ? `${summary} Not added:` : summary, details: failed });
  }

  const dialogs = <>
    {dialog === 'collect' && <CollectTabs existing={existing} onClose={() => setDialog(null)} onAdd={(collected: Collected) => {
      const source = collected.kind === 'pdf' ? collected.source : fromArticle(collected.article);
      const first = add([source]).added[0];
      if (first) setSelectedId(id => id || first.id);
      return estimateTokens(source.content);
    }} />}
    {dialog === 'docs' && <CollectDocs existing={existing} onClose={() => setDialog(null)} onAdd={article => {
      const source = fromArticle(article);
      const first = add([source]).added[0];
      if (first) setSelectedId(id => id || first.id);
      return estimateTokens(source.content);
    }} />}
    <input ref={pdfInput} className="visually-hidden" type="file" accept=".pdf,application/pdf" multiple aria-label="Choose PDF files" tabIndex={-1} onChange={e => void addPdfs(e.target.files)} />
    {dialog === 'saved' && <AddSaved articles={library} existing={existing} onClose={() => setDialog(null)} onAdd={list => {
      const { added, full } = add(list.map(a => sourceFromArticle(a)));
      setDialog(null);
      if (added[0]) setSelectedId(added[0].id);
      say(`Added ${added.length} saved article${added.length === 1 ? '' : 's'}.${full ? ` ${full} not added: the limit is ${MAX_SOURCES} sources.` : ''}`);
    }} />}
    {dialog === 'save-package' && <SavePackage ws={ws} library={library} collections={collections} loaded={loaded} onClose={() => setDialog(null)} onSave={async pkg => {
      await savePackage(pkg);
      setLoaded(pkg); setDialog(null);
      say(`Saved the package “${clip(pkg.name, 60)}” on this device.`);
    }} />}
    {dialog === 'packages' && <OpenPackages packages={packages} collections={collections} onClose={() => setDialog(null)} onOpen={pkg => void openPackage(pkg)} onDelete={async pkg => {
      await deletePackage(pkg.id);
      setPackages(list => list.filter(p => p.id !== pkg.id));
      if (loaded?.id === pkg.id) setLoaded(null);
      say(`Deleted the package “${clip(pkg.name, 60)}”. Its sources are still in your library.`);
    }} />}
    {review && <ReviewPackage pkg={review.pkg} resolved={review.resolved} replacing={ws.sources.length} onClose={() => setReview(null)} onConfirm={confirmPackage} />}
  </>;
  const openDialog = async (which: 'collect' | 'docs' | 'saved') => {
    if (which === 'saved') setLibrary(await listArticles().catch(() => library));
    setDialog(which);
  };

  // Dialogs stay at one place in the tree so adding the first source does not reset them.
  const body = !ws.sources.length ? <section className="empty-state" aria-labelledby="empty-title">
    <h1 id="empty-title">Build AI-ready context</h1>
    {loadError && <p className="error" role="alert">{loadError}</p>}
    <p>Gather web pages and saved articles into one package for your AI assistant, with citations, content choices and a token budget. Everything runs on this device.</p>
    <div className="empty-actions">
      <button type="button" className="primary" onClick={() => void openDialog('collect')}>Collect open tabs</button>
      <button type="button" onClick={() => void openDialog('saved')}>Add saved articles</button>
      <button type="button" onClick={() => void openDialog('docs')}>Collect documentation</button>
      <button type="button" disabled={Boolean(reading)} onClick={() => pdfInput.current?.click()}>Add PDF files</button>
      <button type="button" onClick={() => void showPackages('packages')}>Open a saved package</button>
    </div>
    {reading && <p role="status" className="muted">{reading}</p>}
    {notice && <p role="status" className="muted">{notice.text}</p>}
    <p className="muted small">You can also open any page, then choose <strong>Preview &amp; edit</strong> from the Local Reader toolbar button.</p>
  </section> : <div className="workspace">
    <section className="panel sources" aria-labelledby="sources-title">
      <div className="panel-head">
        <h2 id="sources-title">Sources <span className="count">{report.included.length} of {ws.sources.length} included</span></h2>
      </div>
      <div className="add-row">
        <button type="button" onClick={() => void openDialog('collect')}>Collect tabs</button>
        <button type="button" onClick={() => void openDialog('saved')}>Add saved</button>
        <button type="button" onClick={() => void openDialog('docs')}>Docs</button>
        <button type="button" disabled={Boolean(reading)} onClick={() => pdfInput.current?.click()}>PDF</button>
        <button type="button" onClick={() => void showPackages('packages')}>Packages</button>
      </div>
      {reading && <p role="status" className="muted small">{reading}</p>}
      {loadError && <p className="error" role="alert">{loadError}</p>}
      {notice && <div className="notice" role="status"><span>{notice.text}{notice.details?.length ? <ul className="notice-list">{notice.details.map(d => <li key={d}>{d}</li>)}</ul> : null}</span>{notice.action && <button type="button" className="link" onClick={notice.action.run}>{notice.action.label}</button>}<button type="button" className="icon" aria-label="Dismiss" onClick={() => setNotice(null)}>✕</button></div>}
      <ol className="source-list">
        {ws.sources.map((item, index) => {
          const r = reports.get(item.id);
          const dup = report.duplicates.get(item.id);
          const like = report.similar.get(item.id);
          const title = item.source.title || 'Untitled source';
          return <li key={item.id} className={`${item.id === current?.id ? 'current' : ''}${item.included ? '' : ' excluded'}`}>
            <input type="checkbox" checked={item.included} aria-label={`Include ${title}`} onChange={e => setSource(item.id, () => ({ included: e.target.checked }))} />
            <button type="button" className="source-pick" aria-current={item.id === current?.id ? 'true' : undefined} onClick={() => setSelectedId(item.id)}>
              <span className="source-title"><span className="sid">{r?.sid ?? '—'}</span>{title}</span>
              <span className="source-sub">{domain(item.source.url)} · {item.included && r ? formatTokens(r.tokens) : 'excluded'}{item.mode !== 'full' ? ` · ${modeLabel(item.mode)}` : ''}</span>
              {dup && <span className="flag">Duplicate of {sid(dup) ?? 'an excluded source'}</span>}
              {like && <span className="flag">{like.contained ? 'Mostly contained in' : `${Math.round(like.similarity * 100)}% similar to`} {sid(like.of) ?? 'an excluded source'}</span>}
              {r?.empty && <span className="flag">No passages selected</span>}
            </button>
            <span className="row-actions">
              <button type="button" className="icon" aria-label={`Move ${title} up`} disabled={index === 0} onClick={() => move(item.id, -1)}>↑</button>
              <button type="button" className="icon" aria-label={`Move ${title} down`} disabled={index === ws.sources.length - 1} onClick={() => move(item.id, 1)}>↓</button>
              <button type="button" className="icon" aria-label={`Remove ${title}`} onClick={() => remove(item.id)}>✕</button>
            </span>
          </li>;
        })}
      </ol>
      <div className="list-foot">
        <button type="button" className="link" disabled={ws.sources.every(s => s.included)} onClick={() => update({ sources: ws.sources.map(s => ({ ...s, included: true })) })}>Include all</button>
        <button type="button" className="link danger" onClick={() => {
          if (!confirm(`Remove all ${ws.sources.length} sources from the Context Builder? Your saved library is not affected.`)) return;
          update({ sources: [] }); setNotice(null); say('Sources cleared.');
        }}>Clear all</button>
      </div>
    </section>

    <div className="main-col">
      {current && <SourceDetail key={current.id} item={current} report={reports.get(current.id)} duplicateOf={report.duplicates.get(current.id)} similar={report.similar.get(current.id)} sid={sid}
        optimizeOn={ws.optimize.enabled} onChange={change => setSource(current.id, change)} onRemove={() => remove(current.id)} />}

      <section className="panel config" aria-labelledby="config-title">
        <h2 id="config-title">Research configuration</h2>
        <label className="field"><span>Research objective (optional)</span><input value={ws.objective} maxLength={1000} placeholder="For example: evaluate market demand" onChange={e => update({ objective: e.target.value })} /></label>
        <TemplateSelect id="template" label="Prompt template" value={templateId} onChange={setTemplateId} prompts={prompts} favorites={settings.favoritePromptIds} />
        {template && <p className="template-body">{template.body}</p>}
        <label className="field"><span>Custom instructions (optional)</span><textarea rows={3} value={ws.customInstructions} maxLength={20000} onChange={e => update({ customInstructions: e.target.value })} /></label>
        <div className="checks">
          <label><input type="checkbox" checked={ws.includeHighlights && highlightCount > 0} disabled={!highlightCount} onChange={e => update({ includeHighlights: e.target.checked })} /> Include highlights ({highlightCount})</label>
          <label><input type="checkbox" checked={ws.includeNotes && noteCount > 0} disabled={!noteCount} onChange={e => update({ includeNotes: e.target.checked })} /> Include notes ({noteCount})</label>
        </div>
        <Budget key={`budget-${generation}`} value={ws.budget} onChange={budget => update({ budget })} />
        <fieldset className="optimize">
          <legend>Optimisation</legend>
          <label className="check"><input type="checkbox" checked={ws.optimize.enabled} onChange={e => update({ optimize: { ...ws.optimize, enabled: e.target.checked } })} /> Optimise content {report.savedTokens > 0 && <span className="muted">({ws.optimize.enabled ? 'saves' : 'would save'} {formatTokens(report.savedTokens)})</span>}</label>
          <div className="sub-checks">
            <label><input type="checkbox" checked={ws.optimize.duplicates} onChange={e => update({ optimize: { ...ws.optimize, duplicates: e.target.checked } })} /> Remove repeated paragraphs</label>
            <label><input type="checkbox" checked={ws.optimize.boilerplate} onChange={e => update({ optimize: { ...ws.optimize, boilerplate: e.target.checked } })} /> Remove boilerplate (share and newsletter lines, text repeated across pages of the same site)</label>
            <label><input type="checkbox" checked={ws.optimize.whitespace} onChange={e => update({ optimize: { ...ws.optimize, whitespace: e.target.checked } })} /> Tidy whitespace</label>
          </div>
          <p className="muted small">Headings, code blocks and tables are never changed. Each source lists exactly what is removed.</p>
        </fieldset>
        <Redaction key={`redaction-${generation}`} ws={ws} report={report} onChange={redact => update({ redact })} />
      </section>

      <section className="panel preview" aria-labelledby="preview-title">
        <div className="panel-head"><h2 id="preview-title">Export preview</h2><span className="muted">{EXPORT_FORMATS.find(f => f.id === ws.format)!.label} · {formatNumber(report.output.length)} characters · {formatTokens(report.tokens)}</span></div>
        {report.output ? <pre tabIndex={0} aria-label="Exact text that will be copied">{report.output}</pre> : <p className="muted">Include at least one source to build an export.</p>}
      </section>
    </div>

    <Summary report={report} ws={ws} sources={ws.sources}
      onMode={(id, mode) => { setSource(id, item => ({ mode, selected: mode === 'sections' ? splitSections(blocksOf(item.source.content)).map((_, i) => i) : [] })); setSelectedId(id); }}
      onExclude={id => setSource(id, () => ({ included: false }))}
      onOptimize={() => update({ optimize: { ...ws.optimize, enabled: true } })}
      actions={<>
        <label className="field format-field" htmlFor="export-format"><span>Export format</span>
          <select id="export-format" value={ws.format} onChange={e => update({ format: e.target.value as ExportFormat })}>
            {EXPORT_FORMATS.map(f => <option key={f.id} value={f.id}>{f.label}</option>)}
          </select></label>
        <div className="actions">
          <button type="button" className="primary" disabled={!report.output} onClick={() => void copy(false)}>Copy context</button>
          <button type="button" disabled={!report.output} onClick={download}>Download {EXPORT_FORMATS.find(f => f.id === ws.format)!.label}</button>
          <button type="button" onClick={() => void showPackages('save-package')}>Save package</button>
        </div>
        {loaded && <p className="muted small">Opened from the package “{clip(loaded.name, 60)}”.</p>}
        <div className="open-row">
          <label className="visually-hidden" htmlFor="builder-platform">AI assistant to open</label>
          <select id="builder-platform" value={platform} onChange={e => { setPlatform(e.target.value as PlatformId); void updateSettings({ preferredPlatform: e.target.value as PlatformId }); }}>
            {PLATFORMS.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            <option value="custom" disabled={!platformTarget('custom', settings.customPlatformName, settings.customPlatformUrl)}>{settings.customPlatformName || 'Custom'}{platformTarget('custom', settings.customPlatformName, settings.customPlatformUrl) ? '' : ' (set up in Settings)'}</option>
          </select>
          <button type="button" disabled={!target || !report.output} onClick={() => void copy(true)}>Copy &amp; open</button>
        </div>
        <p className="muted small">Opening an assistant starts a new tab. You paste the context yourself; Local Reader never sends it.</p>
      </>} />
  </div>;
  return <>{body}{dialogs}</>;
}

function Budget({ value, onChange }: { value: number; onChange: (value: number) => void }) {
  const [custom, setCustom] = useState(value > 0 && !BUDGET_PRESETS.includes(value));
  const [draft, setDraft] = useState(value > 0 ? String(value) : '');
  return <div className="budget">
    <label className="field" htmlFor="budget"><span>Target token budget</span>
      <select id="budget" value={custom ? 'custom' : String(value)} onChange={e => {
        if (e.target.value === 'custom') { setCustom(true); setDraft(value ? String(value) : '24000'); onChange(value || 24_000); return; }
        setCustom(false); onChange(Number(e.target.value));
      }}>
        <option value="0">No budget</option>
        {BUDGET_PRESETS.map(b => <option key={b} value={b}>{formatNumber(b)} tokens</option>)}
        <option value="custom">Custom…</option>
      </select>
    </label>
    {custom && <label className="field"><span>Custom budget (tokens)</span>
      <input type="number" inputMode="numeric" min={100} max={MAX_BUDGET} step={100} value={draft} onChange={e => {
        setDraft(e.target.value);
        const n = Math.round(Number(e.target.value));
        if (Number.isFinite(n) && n >= 100 && n <= MAX_BUDGET) onChange(n);
      }} /></label>}
    <p className="muted small">A research budget you choose, not a model’s context limit. Nothing is cut automatically.</p>
  </div>;
}

function Summary({ report, ws, sources, onMode, onExclude, onOptimize, actions }: { report: PackageReport; ws: Workspace; sources: WorkspaceSource[]; onMode: (id: string, mode: ContentMode) => void; onExclude: (id: string) => void; onOptimize: () => void; actions: ReactNode }) {
  const budget = report.budget;
  const pct = budget ? Math.round(budget.used * 100) : 0;
  const partial = report.included.filter(r => r.mode !== 'full');
  const dupes = [...report.duplicates].map(([id, of]) => ({ item: sources.find(s => s.id === id)!, of: sources.find(s => s.id === of)! })).filter(d => d.item && d.of);
  const similar = [...report.similar].map(([id, s]) => ({ item: sources.find(x => x.id === id)!, of: sources.find(x => x.id === s.of)!, s })).filter(d => d.item && d.of);
  const sidOf = (id: string) => report.included.find(r => r.id === id)?.sid;
  return <aside className="panel summary-panel" aria-labelledby="summary-title">
    <h2 id="summary-title">Context summary</h2>
    <div className="summary" aria-live="polite">
      <div><span>Sources</span><strong>{report.included.length}</strong></div>
      <div><span>Total</span><strong>{formatTokens(report.tokens)}</strong></div>
      <div><span>Budget</span><strong>{budget ? formatNumber(budget.budget) : 'None'}</strong></div>
      <div><span>{budget?.over ? 'Over budget' : 'Remaining'}</span><strong className={budget?.over ? 'over' : ''}>{budget ? `${budget.over ? '+' : ''}${formatNumber(budget.over || budget.remaining)}` : '—'}</strong></div>
    </div>
    {budget && <div className={`meter${budget.over ? ' over' : ''}`} role="meter" aria-label="Token budget used" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(pct, 100)} aria-valuetext={`${pct}% of ${formatNumber(budget.budget)} tokens`}>
      <span style={{ width: `${Math.min(pct, 100)}%` }} />
    </div>}
    {budget && <p className="muted small">{pct}% of your budget used.</p>}
    {budget && budget.over > 0 && <div className="over-box" role="alert">
      <p><strong>About {formatNumber(budget.over)} tokens over budget.</strong> Nothing has been cut. To reduce the package, include fewer passages from the largest sources, exclude a source{!ws.optimize.enabled && report.savedTokens ? ', or turn on optimisation' : ''}.</p>
      <ul className="largest">
        {budget.largest.map(r => <li key={r.id}>
          <span><span className="sid">{r.sid}</span>{clip(r.title, 48)} <span className="muted">{formatTokens(r.tokens)}</span></span>
          <span className="largest-actions">
            {r.mode !== 'sections' && r.mode !== 'excerpts' && <button type="button" className="small-button" onClick={() => onMode(r.id, 'sections')}>Choose sections</button>}
            <button type="button" className="small-button" onClick={() => onExclude(r.id)}>Exclude</button>
          </span>
        </li>)}
      </ul>
      {!ws.optimize.enabled && report.savedTokens > 0 && <button type="button" className="small-button" onClick={onOptimize}>Turn on optimisation (saves {formatTokens(report.savedTokens)})</button>}
    </div>}
    <h3>Excluded or reduced content</h3>
    <ul className="reduced">
      {report.excluded.map(item => <li key={item.id}>Excluded: {clip(item.source.title || 'Untitled source', 60)}</li>)}
      {partial.map(r => <li key={r.id}><span className="sid">{r.sid}</span>{r.mode === 'excerpts' ? `${r.picked} of ${r.passages} passages` : r.mode === 'sections' ? `${r.sections?.chosen ?? 0} of ${r.sections?.total ?? 0} sections` : modeLabel(r.mode).toLocaleLowerCase()}{r.empty ? ' — nothing selected' : ''}</li>)}
      {report.removedCount > 0 && <li>Optimisation removed {report.removedCount} repeated or boilerplate paragraph{report.removedCount === 1 ? '' : 's'}.</li>}
      {dupes.map(d => <li key={d.item.id} className="warn-item">“{clip(d.item.source.title, 40)}” duplicates {sidOf(d.of.id) ?? `“${clip(d.of.source.title, 40)}”`}.</li>)}
      {similar.map(d => <li key={d.item.id} className="warn-item">“{clip(d.item.source.title, 40)}” {d.s.contained ? 'is mostly contained in' : `is ${Math.round(d.s.similarity * 100)}% similar to`} {sidOf(d.of.id) ?? `“${clip(d.of.source.title, 40)}”`}.</li>)}
      {report.redaction && report.redaction.total > 0 && <li>Redacted {report.redaction.total} item{report.redaction.total === 1 ? '' : 's'} ({Object.entries(report.redaction.byTag).map(([tag, n]) => `${n} ${tag.toLocaleLowerCase()}`).join(', ')}).</li>}
      {!report.excluded.length && !partial.length && !report.removedCount && !dupes.length && !similar.length && !report.redaction?.total && <li className="muted">Nothing. Every included source is complete.</li>}
    </ul>
    <p className="muted small">Content is never shortened automatically. {TOKEN_ESTIMATE_NOTE}</p>
    {actions}
  </aside>;
}

function SourceDetail({ item, report, duplicateOf, similar, sid, optimizeOn, onChange, onRemove }: { item: WorkspaceSource; report?: SourceReport; duplicateOf?: string; similar?: Similarity; sid: (id: string) => string | undefined; optimizeOn: boolean; onChange: (change: (item: WorkspaceSource) => Partial<WorkspaceSource>) => void; onRemove: () => void }) {
  const { source } = item;
  const edit = (change: Partial<ContextSource>) => onChange(current => ({
    source: { ...current.source, ...change },
    original: current.original ?? { title: current.source.title, author: current.source.author, published: current.source.published, content: current.source.content },
    ...(change.content !== undefined ? { selected: [] } : {}),
  }));
  const reset = () => onChange(current => current.original ? { source: { ...current.source, ...current.original }, original: undefined, selected: [] } : {});
  const setMode = (mode: ContentMode) => onChange(current => ({ mode, selected: mode === current.mode ? current.selected : mode === 'sections' ? splitSections(blocksOf(current.source.content)).map((_, i) => i) : [] }));
  const words = useMemo(() => countWords(source.content), [source.content]);
  const tokens = useMemo(() => estimateTokens(source.content), [source.content]);
  const id = report?.sid;

  return <section className="panel source" aria-labelledby="source-title">
    <div className="panel-head">
      <h2 id="source-title">{id ? <span className="sid">{id}</span> : <span className="sid">Excluded</span>} Selected source</h2>
      <button type="button" className="link" disabled={!item.original} onClick={reset}>Reset edits</button>
    </div>
    {duplicateOf && <p className="warning">This source has the same address or text as {sid(duplicateOf) ?? 'an excluded source'}. <button type="button" className="link" onClick={onRemove}>Remove it</button></p>}
    {similar && <p className="warning">{similar.contained ? `Most of this text also appears in ${sid(similar.of) ?? 'an excluded source'}.` : `About ${Math.round(similar.similarity * 100)}% of this text matches ${sid(similar.of) ?? 'an excluded source'}.`} Keeping both adds repeated content. <button type="button" className="link" onClick={onRemove}>Remove it</button></p>}
    <label className="field"><span>Title</span><input value={source.title} maxLength={500} onChange={e => edit({ title: e.target.value })} /></label>
    <p className="meta">{isLocalFile(source.url) ? <span>Local file “{localFileName(source.url)}”</span> : <a href={source.url} target="_blank" rel="noopener noreferrer">{domain(source.url)}</a>} · captured {formatDate(source.captured)} · {formatNumber(words)} words · {formatTokens(tokens)} in full</p>
    <div className="grid2">
      <label className="field"><span>Author</span><input value={source.author} maxLength={500} placeholder="Not stated" onChange={e => edit({ author: e.target.value })} /></label>
      <label className="field"><span>Publication date</span><input value={source.published} maxLength={100} placeholder="Not stated" onChange={e => edit({ published: e.target.value })} /></label>
    </div>
    <fieldset className="modes">
      <legend>Content to include</legend>
      {CONTENT_MODES.map(m => <div key={m.id} className={`mode${item.mode === m.id ? ' on' : ''}`} onClick={() => setMode(m.id)}>
        <label><input type="radio" name={`mode-${item.id}`} checked={item.mode === m.id} aria-describedby={`hint-${m.id}`} onChange={() => setMode(m.id)} /> <strong>{m.label}</strong></label>
        <small id={`hint-${m.id}`}>{m.hint}</small>
      </div>)}
    </fieldset>

    {item.mode === 'full' && <>
      <label className="field grow"><span>Extracted content (Markdown). Edits change only this export, not your saved article.</span>
        <textarea className="content" value={source.content} spellCheck={false} onChange={e => edit({ content: e.target.value })} />
      </label>
      {!source.content.trim() && <p className="warning" role="alert">No content is included. The export will contain metadata only.</p>}
    </>}
    {(item.mode === 'excerpts' || item.mode === 'sections') && <Picker content={source.content} mode={item.mode} selected={item.selected} onSelect={selected => onChange(() => ({ selected }))} />}
    {item.mode === 'highlights' && <div className="mode-note">
      {source.highlights.length || source.notes.trim() ? <p>{source.highlights.length} highlight{source.highlights.length === 1 ? '' : 's'}{source.notes.trim() ? ' and article notes' : ''} will be included. The full text is left out.</p>
        : <p className="warning">No highlights or notes are saved for this page. Save it to your library and add highlights there, or choose another mode.</p>}
    </div>}
    {item.mode === 'metadata' && <p className="mode-note muted">Only the title, address, author and dates are included, so the AI knows the source exists without reading it.</p>}

    {report && report.removed.length > 0 && <details className="removed">
      <summary>Optimisation {optimizeOn ? 'removed' : 'would remove'} {report.removed.length} paragraph{report.removed.length === 1 ? '' : 's'} ({formatTokens(report.savedTokens)})</summary>
      <ul>{report.removed.map((r, i) => <li key={i}><span className="tag">{r.reason === 'repeated' ? 'Repeated' : 'Boilerplate'}</span> {clip(r.text, 200)}</li>)}</ul>
    </details>}
  </section>;
}

// Passages or sections to include, chosen by the user. Split deterministically at blank
// lines and headings; code blocks and tables stay whole.
const Picker = memo(function Picker({ content, mode, selected, onSelect }: { content: string; mode: 'excerpts' | 'sections'; selected: number[]; onSelect: (selected: number[]) => void }) {
  const blocks = blocksOf(content);
  const items = useMemo(() => mode === 'sections'
    ? splitSections(blocks).map(s => ({ label: s.title, kind: s.level ? `H${s.level}` : '', level: s.level, tokens: estimateTokens(blocks.slice(s.start, s.end).map(b => b.text).join('\n\n')) }))
    : blocks.map(b => ({ label: b.text, kind: b.kind === 'text' ? '' : b.kind === 'heading' ? 'Heading' : b.kind === 'code' ? 'Code' : 'Table', level: 0, tokens: estimateTokens(b.text) })), [blocks, mode]);
  const chosen = new Set(selected);
  const total = items.filter((_, i) => chosen.has(i)).reduce((n, item) => n + item.tokens, 0);
  const noun = mode === 'sections' ? 'section' : 'passage';
  if (!items.length) return <p className="warning">This source has no extracted text to choose from.</p>;
  return <div className="picker">
    <div className="picker-head">
      <span>{formatNumber(chosen.size)} of {formatNumber(items.length)} {noun}s selected · {formatTokens(total)}</span>
      <span><button type="button" className="link" onClick={() => onSelect(items.map((_, i) => i))}>Select all</button><button type="button" className="link" onClick={() => onSelect([])}>Clear</button></span>
    </div>
    <ul aria-label={mode === 'sections' ? 'Sections to include' : 'Passages to include'}>
      {items.map((item, i) => <li key={i} style={mode === 'sections' && item.level > 1 ? { paddingLeft: `${(item.level - 1) * 14}px` } : undefined}>
        <label><input type="checkbox" checked={chosen.has(i)} onChange={e => onSelect(e.target.checked ? [...selected, i] : selected.filter(n => n !== i))} />
          <span className="passage">{item.kind && <span className="tag">{item.kind}</span>} {clip(item.label.replace(/^#+\s*/, ''), mode === 'sections' ? 140 : 260)}</span>
          <span className="muted small nowrap">{formatTokens(item.tokens)}</span></label>
      </li>)}
    </ul>
  </div>;
});

// Pattern and manual redaction for the export only; saved articles never change.
function Redaction({ ws, report, onChange }: { ws: Workspace; report: PackageReport; onChange: (redact: Workspace['redact']) => void }) {
  const [terms, setTerms] = useState(ws.redact.terms.join('\n'));
  const r = ws.redact;
  const toggle = (id: RedactPattern, on: boolean) => onChange({ ...r, patterns: on ? [...r.patterns, id] : r.patterns.filter(p => p !== id) });
  const summary = report.redaction;
  return <fieldset className="optimize redaction">
    <legend>Redaction</legend>
    <label className="check"><input type="checkbox" checked={r.enabled} onChange={e => onChange({ ...r, enabled: e.target.checked })} /> Redact sensitive information {summary && <span className="muted">({summary.total} item{summary.total === 1 ? '' : 's'} redacted)</span>}</label>
    <div className="sub-checks">
      {REDACT_PATTERNS.map(p => <label key={p.id}><input type="checkbox" disabled={!r.enabled} checked={r.patterns.includes(p.id)} onChange={e => toggle(p.id, e.target.checked)} /> {p.label}</label>)}
    </div>
    <label className="field"><span>Always redact these words or phrases (one per line)</span>
      <textarea rows={3} value={terms} disabled={!r.enabled} spellCheck={false} placeholder={'Client name\nProject codename'} onChange={e => { setTerms(e.target.value); onChange({ ...r, terms: parseTerms(e.target.value) }); }} /></label>
    {summary && summary.items.length > 0 && <details className="removed">
      <summary>Show what is redacted ({summary.items.length} distinct value{summary.items.length === 1 ? '' : 's'})</summary>
      <ul>{summary.items.map(item => <li key={item.placeholder}><span className="tag">{item.placeholder}</span> {clip(item.original, 120)}</li>)}</ul>
    </details>}
    <p className="muted small">Each value is replaced with a numbered placeholder such as [EMAIL 1] in the copy, download and preview. Saved articles are not changed. Patterns can miss or over-match, so check the preview before sharing. Words listed here stay in this browser and are not saved in packages or backups.</p>
  </fieldset>;
}
