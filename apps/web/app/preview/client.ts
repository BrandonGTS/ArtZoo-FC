'use client';

import { useApiResource } from '../../components/shared/use-api-resource';
import { accountRequest, errorDetail } from '../../components/account/api';

export { errorDetail };

export const sessionInvalid = 'astra:session-invalid';

// Bound by the current document's layout effect only. A sibling tab may have
// replaced the cookie before this tab learns about the change.
let page: { viewer: string } | undefined;
export function bindPageViewer(viewer: string) {
  const active = { viewer };
  page = active;
  return () => {
    if (page === active) page = undefined;
  };
}

async function request<T>(path: string, options: Parameters<typeof accountRequest>[1]) {
  try {
    const viewer = path === 'session' ? undefined : page?.viewer;
    return await accountRequest<T>('/api/astra/' + path, { ...options, viewer });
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

export function useAstra<T>(
  path: string | null,
  scope = '',
  interval = 0,
  read: (path: string, signal: AbortSignal) => Promise<T> = apiRead<T>
) {
  return useApiResource(path, scope, interval, read);
}
