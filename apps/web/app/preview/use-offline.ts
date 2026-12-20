import { useSyncExternalStore } from 'react';

function subscribe(notify: () => void) {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}

// Only block sending. Keep the editor mounted so reconnecting never discards a draft.
export function useOffline() {
  return useSyncExternalStore(
    subscribe,
    () => !navigator.onLine,
    () => false
  );
}

export const offlineDraft = '网络已断开，内容保留在本页。请联网后再提交。';

export function canNavigate(notify: (type: 'warning', text: string) => void) {
  if (navigator.onLine) return true;
  notify('warning', '网络已断开，已留在本页。请联网后再试。');
  return false;
}
