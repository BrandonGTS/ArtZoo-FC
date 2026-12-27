import assert from 'node:assert/strict';
import test from 'node:test';
import { createAppearanceStore, resolveTheme } from '../../apps/web/components/appearance-store.ts';

function setup(t, saved) {
  const media = Object.assign(new EventTarget(), { matches: false });
  const storage = new Map([['astra.appearance', saved]]);
  const browser = Object.assign(new EventTarget(), {
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, value)
    },
    matchMedia(query) {
      assert.equal(query, '(prefers-color-scheme: dark)');
      return media;
    }
  });
  const store = createAppearanceStore(() => browser);
  const theme = () => resolveTheme(store.snapshot(), store.prefersNight());
  const changes = [];
  t.after(store.subscribe(() => changes.push(theme())));
  return { browser, media, storage, store, theme, changes };
}

test('选择暗色后立即通知订阅者并持久化，重新打开后仍使用暗色', (t) => {
  const { browser, storage, store, changes } = setup(t);
  store.select('dark');
  assert.deepEqual(changes, ['dark']);
  assert.equal(storage.get('astra.appearance'), 'dark');
  assert.equal(createAppearanceStore(() => browser).snapshot(), 'dark');
});

test('非法偏好回退为跟随系统，手动选择浅色后不再跟随系统变暗', (t) => {
  const { media, store, theme, changes } = setup(t, 'invalid');
  assert.equal(store.snapshot(), 'system');
  assert.equal(theme(), 'light');
  media.matches = true;
  media.dispatchEvent(new Event('change'));
  store.select('light');
  assert.deepEqual(changes, ['dark', 'light']);
});

test('存储不可用时默认跟随系统，临时选择仅在当前页面生效', (t) => {
  const { browser, store, changes } = setup(t);
  Object.defineProperty(browser, 'localStorage', {
    get() {
      throw new DOMException('Storage disabled', 'SecurityError');
    }
  });
  assert.equal(store.snapshot(), 'system');
  store.select('dark');
  assert.deepEqual(changes, ['dark']);
  assert.equal(store.snapshot(), 'dark');
  assert.equal(createAppearanceStore(() => browser).snapshot(), 'system');
});

test('写入失败时临时选择优先于旧值，恢复写入后清除临时选择', (t) => {
  const { browser, store, storage, changes } = setup(t, 'light');
  const write = browser.localStorage.setItem;
  browser.localStorage.setItem = () => {
    throw new DOMException('Storage full', 'QuotaExceededError');
  };
  store.select('dark');
  assert.equal(storage.get('astra.appearance'), 'light');
  browser.localStorage.setItem = write;
  store.select('system');
  assert.equal(store.snapshot(), 'system');
  assert.deepEqual(changes, ['dark', 'light']);
});
