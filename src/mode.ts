// Extension pages share this preference. Article and research stores are untouched.
const key = 'local-reader-mode';
export const isClassic = () => localStorage.getItem(key) !== 'research';

export function setClassic(classic: boolean) {
  localStorage.setItem(key, classic ? 'classic' : 'research');
  window.dispatchEvent(new Event(key));
  syncMenu();
}

function syncMenu() {
  void chrome.runtime.sendMessage({ type: 'mode-menu', classic: isClassic() }).catch(() => {});
}
syncMenu();

export function observeMode(listener: () => void) {
  const changed = (event: StorageEvent) => {
    if (event.key === key || event.key === null) listener();
  };
  window.addEventListener('storage', changed);
  window.addEventListener(key, listener);
  return () => {
    window.removeEventListener('storage', changed);
    window.removeEventListener(key, listener);
  };
}
