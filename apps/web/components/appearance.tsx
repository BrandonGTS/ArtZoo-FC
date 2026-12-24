'use client';
import { ConfigProvider } from 'antd';
import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { artzooTheme, nightTheme } from './astra-theme';

type Mode = 'system' | 'light' | 'dark';
const key = 'astra.appearance';
const query = '(prefers-color-scheme: dark)';
const Appearance = createContext<{ mode: Mode; select: (mode: Mode) => void } | null>(null);
export function useAppearance() {
  const value = useContext(Appearance);
  if (!value) throw new Error('Missing appearance provider');
  return value;
}
function read(): Mode {
  try {
    const saved = localStorage.getItem(key);
    if (saved === 'dark' || saved === 'light') return saved;
  } catch {
    /* Storage can be unavailable in private browsing. */
  }
  return 'system';
}

let temporary: Mode | undefined;
function subscribe(update: () => void) {
  const media = matchMedia(query);
  function restore(event: StorageEvent) {
    if (event.key === key || event.key === null) {
      temporary = undefined;
      update();
    }
  }
  window.addEventListener('storage', restore);
  window.addEventListener('astra-appearance', update);
  media.addEventListener('change', update);
  return () => {
    window.removeEventListener('storage', restore);
    window.removeEventListener('astra-appearance', update);
    media.removeEventListener('change', update);
  };
}
function select(next: Mode) {
  try {
    localStorage.setItem(key, next);
    temporary = undefined;
  } catch {
    temporary = next;
  }
  window.dispatchEvent(new Event('astra-appearance'));
}
function snapshot() {
  return temporary ?? read();
}
function prefersNight() {
  return matchMedia(query).matches;
}
export function AppearanceProvider({ children }: { children: ReactNode }) {
  const saved = useSyncExternalStore(subscribe, snapshot, () => null);
  const night = useSyncExternalStore(subscribe, prefersNight, () => false);
  const mode = saved ?? 'system';
  const dark = mode === 'dark' || (mode === 'system' && night);
  useLayoutEffect(() => {
    if (saved !== null) document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  }, [saved, dark]);
  return (
    <Appearance.Provider value={{ mode, select }}>
      <ConfigProvider theme={dark ? nightTheme : artzooTheme}>{children}</ConfigProvider>
    </Appearance.Provider>
  );
}
