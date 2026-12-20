'use client';

import { useApiResource } from '../../components/shared/use-api-resource';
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

export function useAstra<T>(
  path: string | null,
  scope = '',
  interval = 0,
  read: (path: string, signal: AbortSignal) => Promise<T> = apiRead<T>
) {
  return useApiResource(path, scope, interval, read);
}
