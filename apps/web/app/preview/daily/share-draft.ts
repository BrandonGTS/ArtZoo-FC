type ShareDraft = { owner: string; body: string; mentions: Record<string, string> };
const key = 'astra.daily.share';

export function createShareDraftStore(storage: () => Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>) {
  let current: ShareDraft | null | undefined;

  function read() {
    if (current !== undefined) return current;
    try {
      const value = JSON.parse(storage().getItem(key) ?? 'null');
      if (
        typeof value?.owner === 'string' &&
        typeof value.body === 'string' &&
        value.mentions &&
        typeof value.mentions === 'object' &&
        !Array.isArray(value.mentions) &&
        Object.values(value.mentions).every((label) => typeof label === 'string')
      ) {
        return (current = value as ShareDraft);
      }
    } catch {
      // A blocked or invalid session store must not prevent writing a post.
    }
    return (current = null);
  }

  function save(draft: ShareDraft | null) {
    current = draft?.body ? draft : null;
    try {
      if (current) storage().setItem(key, JSON.stringify(current));
      else storage().removeItem(key);
    } catch {
      // Keep the in-memory copy for navigation when storage is unavailable.
    }
  }

  return {
    save,
    forOwner(owner: string) {
      const draft = read();
      return draft?.owner === owner ? draft : null;
    },
    syncOwner(owner: string | undefined) {
      if (!owner || read()?.owner !== owner) save(null);
    },
    discard(draft: ShareDraft | null) {
      // A late publish response must not erase a newer draft.
      if (draft && read() === draft) save(null);
    }
  };
}

export const shareDraft = createShareDraftStore(() => sessionStorage);
