import { useMemo, useState } from 'react';
import { Modal } from './Collect';
import { packageFromWorkspace, type Collection, type ContextPackage, type PackageStorage, type ResolvedSource, type SnapshotReason } from './collections';
import type { Article } from './model';
import type { Workspace } from './workspace';

const REASONS: Record<SnapshotReason, string> = {
  'not-saved': 'not saved in your library',
  edited: 'edited in the Context Builder',
  differs: 'differs from the saved library copy',
  chosen: 'snapshot chosen',
};
const date = (time: number) => new Date(time).toLocaleDateString('en-CA');
export const storageLabel = (storage: PackageStorage) => storage === 'live' ? 'Live references' : 'Snapshot';

export function SavePackage({ ws, library, collections, loaded, onSave, onClose }: {
  ws: Workspace; library: Article[]; collections: Collection[]; loaded: ContextPackage | null;
  onSave: (pkg: ContextPackage) => Promise<void>; onClose: () => void;
}) {
  const [name, setName] = useState(loaded?.name ?? (ws.objective.trim().slice(0, 120) || ''));
  const [collectionId, setCollectionId] = useState(loaded?.collectionId && collections.some(c => c.id === loaded.collectionId) ? loaded.collectionId : '');
  const [storage, setStorage] = useState<PackageStorage>(loaded?.storage ?? 'live');
  const [replace, setReplace] = useState(Boolean(loaded));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const plan = useMemo(() => {
    try { return packageFromWorkspace(ws, { name: name.trim() || 'Untitled package', collectionId, storage }, library); } catch { return null; }
  }, [ws, library, collectionId, storage, name]);

  async function save() {
    setError('');
    if (!name.trim()) { setError('Give the package a name.'); return; }
    setBusy(true);
    try {
      const { pkg } = packageFromWorkspace(ws, { name, collectionId, storage, ...(replace && loaded ? { id: loaded.id, createdAt: loaded.createdAt } : {}) }, library);
      await onSave(pkg);
    } catch (err) { setError(err instanceof Error ? err.message : 'The package could not be saved.'); setBusy(false); }
  }

  const footer = <>
    <span className="grow" />
    <button type="button" onClick={onClose} disabled={busy}>Cancel</button>
    <button type="button" className="primary" disabled={busy || !plan} onClick={() => void save()}>{replace && loaded ? 'Update package' : 'Save package'}</button>
  </>;
  return <Modal title="Save context package" onClose={onClose} busy={busy} footer={footer}>
    <p className="muted small">Saves the sources, their order and content choices, the objective, prompt template, instructions, budget and optimisation settings on this device.</p>
    <label className="field"><span>Package name</span><input autoFocus value={name} maxLength={200} onChange={e => setName(e.target.value)} placeholder="For example: Pricing research, March" /></label>
    <label className="field"><span>Collection (optional)</span>
      <select value={collectionId} onChange={e => setCollectionId(e.target.value)}>
        <option value="">No collection</option>
        {collections.filter(c => !c.archived || c.id === collectionId).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select></label>
    <fieldset className="storage-choice">
      <legend>How sources are kept</legend>
      <label><input type="radio" name="storage" checked={storage === 'live'} onChange={() => setStorage('live')} aria-describedby="live-hint" /> <strong>Live references</strong></label>
      <small id="live-hint">Saved library articles are read again when you open the package, with their latest text, highlights and notes. If one changed or was removed, you are told before anything loads.</small>
      <label><input type="radio" name="storage" checked={storage === 'snapshot'} onChange={() => setStorage('snapshot')} aria-describedby="snapshot-hint" /> <strong>Snapshot</strong></label>
      <small id="snapshot-hint">Stores the exact text of every source as it is now. It never changes, and uses more storage.</small>
    </fieldset>
    {plan && <div className="plan" aria-live="polite">
      <p><strong>{ws.sources.length} source{ws.sources.length === 1 ? '' : 's'}:</strong> {plan.references} live reference{plan.references === 1 ? '' : 's'}, {ws.sources.length - plan.references} snapshot{ws.sources.length - plan.references === 1 ? '' : 's'}.</p>
      {storage === 'live' && plan.snapshots.length > 0 && <ul>{plan.snapshots.map((s, i) => <li key={i}>“{s.title}” is kept as a snapshot: {REASONS[s.reason]}.</li>)}</ul>}
    </div>}
    {loaded && <label className="check"><input type="checkbox" checked={replace} onChange={e => setReplace(e.target.checked)} /> Replace the saved package “{loaded.name}”</label>}
    {error && <p className="error" role="alert">{error}</p>}
  </Modal>;
}

export function OpenPackages({ packages, collections, onOpen, onDelete, onClose }: {
  packages: ContextPackage[]; collections: Collection[]; onOpen: (pkg: ContextPackage) => void; onDelete: (pkg: ContextPackage) => Promise<void>; onClose: () => void;
}) {
  const names = new Map(collections.map(c => [c.id, c.name]));
  return <Modal title="Saved context packages" onClose={onClose} footer={<button type="button" onClick={onClose}>Close</button>} wide>
    {!packages.length ? <p className="muted">No packages yet. Build a context, then choose <strong>Save package</strong> in the summary.</p> :
      <ul className="tab-list" aria-label="Saved packages">
        {packages.map(p => <li key={p.id} className="package-row">
          <span className="package-text"><span className="tab-title">{p.name}</span>
            <span className="tab-domain">{storageLabel(p.storage)} · {p.sources.length} source{p.sources.length === 1 ? '' : 's'}{p.collectionId && names.get(p.collectionId) ? ` · ${names.get(p.collectionId)}` : ''} · saved {date(p.updatedAt)}</span></span>
          <button type="button" className="small-button" onClick={() => onOpen(p)} aria-label={`Open ${p.name}`}>Open</button>
          <button type="button" className="small-button danger" aria-label={`Delete ${p.name}`} onClick={() => { if (confirm(`Delete the package “${p.name}”? Its sources stay in your library.`)) void onDelete(p); }}>Delete</button>
        </li>)}
      </ul>}
  </Modal>;
}

const STATUS: Record<ResolvedSource['status'], string> = {
  snapshot: 'Snapshot: exact saved text',
  unchanged: 'Live: unchanged since saved',
  changed: 'Live: changed since saved; the latest version will be used',
  missing: 'No longer in your library; it will be left out',
};

export function ReviewPackage({ pkg, resolved, replacing, onConfirm, onClose }: { pkg: ContextPackage; resolved: ResolvedSource[]; replacing: number; onConfirm: () => void; onClose: () => void }) {
  const changed = resolved.filter(r => r.status === 'changed').length;
  const missing = resolved.filter(r => r.status === 'missing').length;
  const usable = resolved.some(r => r.item);
  const footer = <>
    <span className="grow" />
    <button type="button" onClick={onClose}>Cancel</button>
    <button type="button" className="primary" disabled={!usable} onClick={onConfirm}>{replacing ? 'Replace current sources' : 'Open package'}</button>
  </>;
  return <Modal title={`Open “${pkg.name}”`} onClose={onClose} footer={footer} wide>
    <p className="small">{storageLabel(pkg.storage)} · saved {date(pkg.updatedAt)} · {pkg.sources.length} source{pkg.sources.length === 1 ? '' : 's'}</p>
    {(changed > 0 || missing > 0) && <p className="warning" role="alert">
      {changed > 0 && `${changed} source${changed === 1 ? ' has' : 's have'} changed in your library since this package was saved, so the export will differ from before. `}
      {missing > 0 && `${missing} source${missing === 1 ? ' is' : 's are'} no longer available and will be left out.`}
    </p>}
    {!usable && <p className="error">None of this package’s sources are available.</p>}
    <ul className="tab-list" aria-label="Package sources">
      {resolved.map((r, i) => <li key={i} className={r.status === 'missing' ? 'blocked package-row' : 'package-row'}>
        <span className="package-text"><span className="tab-title">{r.title || r.url}</span><span className="tab-domain">{r.url}</span></span>
        <span className={`tab-status ${r.status === 'changed' || r.status === 'missing' ? 'failed' : 'note'}`}>{STATUS[r.status]}{r.lostSelections ? `. ${r.lostSelections} chosen passage${r.lostSelections === 1 ? '' : 's'} no longer found` : ''}</span>
      </li>)}
    </ul>
    {replacing > 0 && <p className="muted small">Opening replaces the {replacing} source{replacing === 1 ? '' : 's'} now in the Context Builder. Save them as a package first if you need them.</p>}
  </Modal>;
}
