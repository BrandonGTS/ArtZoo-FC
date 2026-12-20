'use client';

import { useCallback, useEffect, useState } from 'react';
import { accountRequest, errorDetail } from '../../components/account/api';

export { errorDetail };

export const sessionInvalid = 'astra:session-invalid';

async function request<T>(path: string, options: Parameters<typeof accountRequest>[1]) {
  try {
    return await accountRequest<T>('/api/astra/' + path, options);
  } catch (error) {
    const { code } = errorDetail(error);
    if (
      path !== 'session' &&
      ['UNAUTHENTICATED', 'ACCOUNT_DISABLED', 'FORBIDDEN', 'SESSION_CHANGED'].includes(code)
    )
      window.dispatchEvent(new Event(sessionInvalid));
    throw error;
  }
}
export function apiRead<T>(path: string, signal?: AbortSignal) {
  return request<T>(path, { signal, userInitiated: false });
}
export function apiWrite<T>(path: string, body: object, requestId: string = crypto.randomUUID()) {
  return request<T>(path, { method: 'POST', body: { ...body, requestId } });
}

type Snapshot<T> = { key: string; data?: T; code?: string; error?: string; revision: number };
export function useAstra<T>(
  path: string | null,
  scope = '',
  interval = 0,
  read: (path: string, signal: AbortSignal) => Promise<T> = apiRead<T>
) {
  const [state, setState] = useState<Snapshot<T>>();
  const [revision, change] = useState(0);
  const refresh = useCallback(() => change((v) => v + 1), []);
  const key = scope + ':' + path;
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
