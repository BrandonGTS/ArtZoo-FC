'use client';

import { useCallback, useEffect, useState } from 'react';
import { errorDetail } from '../account/api';

// Scope and path identify the current reader together. A late response from
// another account, page or cancelled request must never become its snapshot.
type Snapshot<T> = { key: string; data?: T; code?: string; error?: string; revision: number };
export function useApiResource<T>(
  path: string | null,
  scope: string,
  interval: number,
  read: (path: string, signal: AbortSignal) => Promise<T>
) {
  const [state, setState] = useState<Snapshot<T>>();
  const [revision, change] = useState(0);
  const refresh = useCallback(() => change((v) => v + 1), []);
  const key = JSON.stringify([scope, path]);
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    const { signal } = controller;
    void read(path, signal).then(
      (data) => {
        if (!signal.aborted) setState({ key, data, revision });
      },
      (reason: unknown) => {
        if (!signal.aborted) {
          const { code, message } = errorDetail(reason);
          setState({ key, code, error: message, revision });
        }
      }
    );
    const timer = interval
      ? window.setInterval(() => {
          if (document.visibilityState === 'visible') refresh();
        }, interval)
      : undefined;
    return () => {
      controller.abort();
      window.clearInterval(timer);
    };
  }, [path, key, revision, interval, refresh, read]);
  const snapshot = path && key === state?.key ? state : undefined;
  return {
    data: snapshot?.data,
    error: snapshot?.error,
    code: snapshot?.code,
    loading: !!path && revision !== snapshot?.revision,
    refresh
  };
}
