'use client';
import { ConfigProvider } from 'antd';
import { createContext, useContext, useLayoutEffect, useSyncExternalStore, type ReactNode } from 'react';
import { artzooTheme, nightTheme } from './astra-theme';

import { createAppearanceStore, resolveTheme, type Mode } from './appearance-store';

const { subscribe, select, snapshot, prefersNight } = createAppearanceStore();
const Appearance = createContext<{ mode: Mode; select: (mode: Mode) => void } | null>(null);
export function useAppearance() {
  const value = useContext(Appearance);
  if (!value) throw new Error('Missing appearance provider');
  return value;
}
export function AppearanceProvider({ children }: { children: ReactNode }) {
  const saved = useSyncExternalStore(subscribe, snapshot, () => null);
  const night = useSyncExternalStore(subscribe, prefersNight, () => false);
  const mode = saved ?? 'system';
  const theme = resolveTheme(mode, night);
  useLayoutEffect(() => {
    if (saved !== null) document.documentElement.dataset.theme = theme;
  }, [saved, theme]);
  return (
    <Appearance.Provider value={{ mode, select }}>
      <ConfigProvider theme={theme === 'dark' ? nightTheme : artzooTheme}>{children}</ConfigProvider>
    </Appearance.Provider>
  );
}
