import { BUILT_IN_PROMPTS, NO_TEMPLATE, allPrompts, type PromptTemplate } from './prompts';

export function TemplateSelect({ id, value, onChange, prompts, favorites, label }: { id: string; value: string; onChange: (id: string) => void; prompts: PromptTemplate[]; favorites: string[]; label: string }) {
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
