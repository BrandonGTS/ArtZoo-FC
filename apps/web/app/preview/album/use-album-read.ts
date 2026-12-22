import { useState } from 'react';
import { useAstra } from '../client';
import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewAlbums } from './preview-albums';

// Keep the viewer mounted across page changes. A different album, a different
// user or a permission failure always drops the last successful response.
export function useAlbumRead<T>(path: string | null, group = path) {
  const { access } = usePreviewAccount();
  const { scope } = usePreviewAlbums();
  const request = useAstra<T>(path, scope + ':' + access.accountId, 30000);
  const key = path ? access.accountId + ':' + group : null;
  const [last, remember] = useState<{ key: string; value: T }>();
  const hardFailure = [
    'NOT_FOUND',
    'FORBIDDEN',
    'UNAUTHENTICATED',
    'SESSION_CHANGED',
    'ACCOUNT_DISABLED',
    'VALIDATION_ERROR'
  ].includes(request.code ?? '');
  if (key && request.data && (last?.key !== key || last.value !== request.data))
    remember({ key, value: request.data });
  else if ((!key || hardFailure || key !== last?.key) && last) remember(undefined);
  return { ...request, data: request.data ?? (!hardFailure && last?.key === key ? last.value : undefined) };
}
