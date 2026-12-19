import assert from 'node:assert/strict';
import test from 'node:test';
import { closeLayer, openLayer, replaceListParam } from '../../apps/web/app/preview/list-navigation.ts';

function browser(path) {
  const entries = [{ url: new URL(path, 'https://example.test'), state: { astraList: 'list' } }];
  return {
    get location() {
      return entries.at(-1).url;
    },
    history: {
      get state() {
        return entries.at(-1).state;
      },
      pushState(state, _, url) {
        entries.push({ state, url });
      },
      replaceState(state, _, url) {
        entries[entries.length - 1] = { state, url };
      },
      back() {
        assert.ok(entries.length > 1, 'must not leave the initial page');
        entries.pop();
      }
    },
    entries
  };
}

for (const [path, layer, value] of [
  ['/preview/album', 'albumId', 'trip'],
  ['/preview/members', 'view', 'member'],
  ['/preview/lotteries', 'create', '1']
]) {
  test(layer + ' opens one history entry and closing restores the original list', () => {
    const page = browser(path + '?as=friend#section');
    const before = page.location.href;
    openLayer(layer, value, page);
    assert.equal(page.entries.length, 2);
    assert.equal(page.history.state.astraList, 'list');
    assert.equal(page.location.searchParams.get(layer), value);
    assert.equal(page.location.searchParams.get('as'), 'friend');
    closeLayer(layer, page);
    assert.equal(page.entries.length, 1);
    assert.equal(page.location.href, before);
  });

  test(layer + ' direct link closes in place without resetting preview identity', () => {
    const page = browser(path + '?as=visitor&' + layer + '=' + value + '#section');
    closeLayer(layer, page);
    assert.equal(page.location.search, '?as=visitor');
    assert.equal(page.location.hash, '#section');
    assert.equal(page.history.state.astraList, 'list');
  });
}

test('renaming and closing a featured album preserves other URL parameters', () => {
  const page = browser('/preview/album?album=old&as=friend');
  replaceListParam('album', '新相册', page);
  assert.equal(page.location.searchParams.get('album'), '新相册');
  closeLayer('albumId', page);
  assert.equal(page.location.search, '?as=friend');
});
