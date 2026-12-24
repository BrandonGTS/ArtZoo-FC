// Only the help dialog creates this browsing context. Keep the decision for the whole
// document, including late requests while React unmounts the frame.
function initialize() {
  if (typeof window === 'undefined' || window === window.parent) return;
  const frame = window.frameElement;
  if (!frame?.hasAttribute('data-astra-practice')) return;
  const role = frame.getAttribute('data-astra-practice') ?? 'NONE';
  const storage = () => {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, String(value)),
      removeItem: (key: string) => values.delete(key),
      clear: () => values.clear(),
      key: (i: number) => [...values.keys()][i] ?? null,
      get length() {
        return values.size;
      }
    };
  };
  Object.defineProperties(window, {
    sessionStorage: { value: storage() },
    localStorage: { value: storage() },
    BroadcastChannel: { value: undefined }
  });
  const policy = document.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "connect-src 'none'; form-action 'none'; frame-src 'none'";
  document.head.append(policy);
  // Keep React submit events working, but never navigate or submit a native form.
  window.addEventListener('submit', (event) => event.preventDefault());
  window.addEventListener(
    'click',
    (event) => {
      const link = event.target instanceof Element && event.target.closest('a[href]');
      if (!link || !(link instanceof HTMLAnchorElement)) return;
      event.preventDefault();
      if (link.origin === location.origin && !link.pathname.startsWith('/api/'))
        history.pushState(null, '', link.href);
    },
    true
  );
  return { role };
}

export const practice = initialize();
