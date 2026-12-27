export type Mode = 'system' | 'light' | 'dark';
const key = 'astra.appearance';
const query = '(prefers-color-scheme: dark)';

export function resolveTheme(mode: Mode, night: boolean) {
  return mode === 'system' ? (night ? 'dark' : 'light') : mode;
}

export function createAppearanceStore(browser: () => Window = () => window) {
  function read(): Mode {
    try {
      const saved = browser().localStorage.getItem(key);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      /* Storage can be unavailable in private browsing. */
    }
    return 'system';
  }

  let temporary: Mode | undefined;
  function subscribe(update: () => void) {
    const media = browser().matchMedia(query);
    function restore(event: StorageEvent) {
      if (event.key === key || event.key === null) {
        temporary = undefined;
        update();
      }
    }
    browser().addEventListener('storage', restore);
    browser().addEventListener('astra-appearance', update);
    media.addEventListener('change', update);
    return () => {
      browser().removeEventListener('storage', restore);
      browser().removeEventListener('astra-appearance', update);
      media.removeEventListener('change', update);
    };
  }
  function select(next: Mode) {
    try {
      browser().localStorage.setItem(key, next);
      temporary = undefined;
    } catch {
      temporary = next;
    }
    browser().dispatchEvent(new Event('astra-appearance'));
  }
  function snapshot() {
    return temporary ?? read();
  }
  function prefersNight() {
    return browser().matchMedia(query).matches;
  }

  return { subscribe, select, snapshot, prefersNight };
}
