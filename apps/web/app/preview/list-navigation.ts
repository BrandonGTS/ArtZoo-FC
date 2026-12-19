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
