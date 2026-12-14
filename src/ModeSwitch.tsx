import { useSyncExternalStore } from 'react';
import { isClassic, observeMode, setClassic } from './mode';

export const useClassic = () => useSyncExternalStore(observeMode, isClassic);

export function ModeSwitch() {
  const classic = useClassic();
  return <select aria-label="Reader mode" className="mode-switch" value={classic ? 'classic' : 'research'}
    onChange={event => setClassic(event.target.value === 'classic')}>
    <option value="classic">Classic Mode</option>
    <option value="research">AI Research Mode</option>
  </select>;
}
