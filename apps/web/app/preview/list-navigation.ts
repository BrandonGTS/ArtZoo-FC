type Browser = Pick<Window, 'history' | 'location'>;
type Layer = 'albumId' | 'create' | 'view';

// Only consume history for a layer that this list actually opened. A deep link
// has no known parent, so closing it must stay on the current page.
export function openLayer(layer: Layer, value: string, browser: Browser = window) {
  const { history, location } = browser;
  const url = new URL(location.href);
  url.searchParams.set(layer, value);
  history.pushState({ astraList: history.state?.astraList, astraLayer: layer }, '', url);
}

export function replaceListParam(name: string, value: string | null, browser: Browser = window) {
  const { history, location } = browser;
  const url = new URL(location.href);
  if (value === null) url.searchParams.delete(name);
  else url.searchParams.set(name, value);
  history.replaceState({ astraList: history.state?.astraList }, '', url);
}

export function closeLayer(layer: Layer, browser: Browser = window) {
  const { history, location } = browser;
  if (history.state?.astraLayer === layer) {
    history.back();
    return;
  }
  const url = new URL(location.href);
  if (layer === 'albumId') url.searchParams.delete('album');
  url.searchParams.delete(layer);
  history.replaceState({ astraList: history.state?.astraList }, '', url);
}

// Next's native history integration keeps the existing list mounted. A fresh
// document has no in-memory parent, even when history.state survived a reload.
const layers = new Map<string, { trigger: Element | null; section: string; overlay?: string }>();

// Only an entry actually opened from this live home screen can cover it.
// Keep the original path while the viewer temporarily drops photoId between pages.
export function homeOverlay(
  path: string,
  browser: Browser | undefined = typeof window === 'undefined' ? undefined : window
) {
  if (!browser) return false;
  return layers.get(browser.history.state?.astraDetail)?.overlay === path;
}
export function detailSection(browser: Browser = window) {
  return layers.get(browser.history.state?.astraDetail)?.section;
}
export function openDetail(path: string, browser: Browser = window) {
  const url = new URL(path, browser.location.href);
  if (url.origin !== new URL(browser.location.href).origin) return;
  const key = crypto.randomUUID();
  if (layers.size >= 50) layers.delete(layers.keys().next().value!);
  const section = '/' + new URL(browser.location.href).pathname.split('/')[1];
  const overlay =
    section === '/' &&
    (/^\/(activities|lotteries)\/(?!new$)[^/]+$/.test(url.pathname) ||
      (/^\/album\/[^/]+$/.test(url.pathname) && url.searchParams.has('photoId')));
  layers.set(key, {
    trigger: typeof document === 'undefined' ? null : document.activeElement,
    section,
    overlay: overlay ? url.pathname : undefined
  });
  browser.history.pushState({ astraList: browser.history.state?.astraList, astraDetail: key }, '', url);
}
export function closeDetail(list: string, browser: Browser = window) {
  const { history, location } = browser;
  const key = history.state?.astraDetail;
  if (key && layers.has(key)) {
    const trigger = layers.get(key)?.trigger;
    // Back is asynchronous. Restoring focus before popstate lets the still-open
    // modal trap immediately take it back, then drop it when it unmounts.
    if (trigger && trigger instanceof HTMLElement) {
      const restore = () => {
        if (trigger.isConnected && document.activeElement === document.body)
          trigger.focus({ preventScroll: true });
      };
      window.addEventListener('popstate', () => requestAnimationFrame(restore), { once: true });
    }
    history.back();
    return;
  }
  const url = new URL(list, location.href);
  if (url.origin === new URL(location.href).origin)
    history.replaceState({ astraList: history.state?.astraList }, '', url);
}
