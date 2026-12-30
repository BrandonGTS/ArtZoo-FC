import test from 'node:test';
import assert from 'node:assert/strict';
import {
  navigationAction,
  openDailyPhoto,
  closeDailyPhoto,
  historyBelongsToPhoto
} from '../../apps/web/app/preview/list-navigation.ts';
import { trackScroll } from '../../apps/web/app/preview/list-history.ts';

test('a daily picture adds exactly one entry and preserves the underlying detail', () => {
  const parent = {
    astraList: 'visit',
    astraDetail: 'post',
    astraProfilePost: { key: 'member', id: 'post' },
    astraAuthors: ['author']
  };
  const entries = [parent];
  const browser = {
    location: { href: 'https://example.test/daily/post' },
    history: {
      get state() {
        return entries.at(-1);
      },
      pushState(state, _, href) {
        assert.equal(href, browser.location.href);
        entries.push(state);
      },
      back() {
        entries.pop();
      }
    }
  };
  openDailyPhoto('a', browser);
  assert.equal(entries.length, 2);
  assert.equal(historyBelongsToPhoto('a', browser), true);
  for (const [key, value] of Object.entries(parent)) assert.deepEqual(browser.history.state[key], value);
  closeDailyPhoto('other', browser);
  assert.equal(entries.length, 2);
  closeDailyPhoto('a', browser);
  closeDailyPhoto('a', browser);
  assert.deepEqual(entries, [parent]);
});

function scrolling(t, top = 400) {
  let resized, changed;
  class Size {
    constructor(fn) {
      resized = fn;
    }
    observe() {}
    disconnect() {}
  }
  class Children {
    constructor(fn) {
      changed = fn;
    }
    observe() {}
    disconnect() {}
  }
  const previous = [globalThis.ResizeObserver, globalThis.MutationObserver];
  globalThis.ResizeObserver = Size;
  globalThis.MutationObserver = Children;
  t.after(() => {
    [globalThis.ResizeObserver, globalThis.MutationObserver] = previous;
  });
  const list = Object.assign(new EventTarget(), {
    scrollTop: 0,
    scrollHeight: 500,
    clientHeight: 500,
    children: [{}],
    scrollTo({ top }) {
      this.scrollTop = Math.min(top, this.scrollHeight - this.clientHeight);
    }
  });
  const visit = { fields: new Map([['scroll', top]]) };
  const stop = trackScroll(list, visit, 'scroll');
  t.after(stop);
  return { list, visit, stop, resized, changed };
}
test('restore waits for data and image layout, then stops moving the reader', (t) => {
  const { list, visit, resized, changed } = scrolling(t);
  assert.equal(visit.fields.get('scroll'), 400);
  list.scrollHeight = 620;
  changed();
  assert.equal(list.scrollTop, 120);
  list.scrollHeight = 980;
  resized();
  assert.equal(list.scrollTop, 400);
  list.scrollTop = 260;
  list.dispatchEvent(new Event('scroll'));
  resized();
  assert.equal(list.scrollTop, 260);
  assert.equal(visit.fields.get('scroll'), 260);
});
test('manual scrolling cancels a late restoration and unmount removes the listener', (t) => {
  const { list, visit, stop, resized } = scrolling(t);
  list.dispatchEvent(new Event('wheel'));
  list.scrollHeight = 1200;
  list.scrollTop = 95;
  list.dispatchEvent(new Event('scroll'));
  resized();
  assert.equal(list.scrollTop, 95);
  stop();
  list.scrollTop = 0;
  list.dispatchEvent(new Event('scroll'));
  assert.equal(visit.fields.get('scroll'), 95);
});

test('rapid choices replace the intermediate route and a return uses the original visit', () => {
  assert.equal(navigationAction('/', '/daily'), 'push');
  assert.equal(navigationAction('/daily', '/album', '/'), 'replace');
  assert.equal(navigationAction('/album', '/wishes', '/'), 'replace');
  assert.equal(navigationAction('/wishes', '/', '/'), 'back');
});
test('only a settled page accepts reselect-to-top', () => {
  assert.equal(navigationAction('/daily', '/daily', '/'), 'ignore');
  assert.equal(navigationAction('/daily', '/daily'), 'reselect');
});
