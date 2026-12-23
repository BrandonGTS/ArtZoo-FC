import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createShareDraftStore } from '../../apps/web/app/preview/daily/share-draft.ts';

const draft = { owner: 'member', body: '今天 🌿\n@同伴 ', mentions: { friend: '同伴' } };
function tab() {
  const data = new Map();
  return () =>
    createShareDraftStore(() => ({
      getItem: (key) => data.get(key) ?? null,
      setItem: (key, value) => data.set(key, value),
      removeItem: (key) => data.delete(key)
    }));
}

test('daily share survives a reload with mentions until cancelled or published', () => {
  const reload = tab();
  reload().save(draft);
  const next = reload();
  next.syncOwner('member');
  const restored = next.forOwner('member');
  assert.deepEqual(restored, draft);
  next.discard(restored);
  assert.equal(reload().forOwner('member'), null);
});

test('a different account and logout both remove the old text', () => {
  for (const owner of ['other', undefined]) {
    const reload = tab();
    reload().save(draft);
    const next = reload();
    assert.equal(next.forOwner('other'), null);
    next.syncOwner(owner);
    assert.equal(reload().forOwner('member'), null);
  }
});

test('late publication cannot clear newer text and an empty editor clears storage', () => {
  const reload = tab();
  const store = reload();
  store.save(draft);
  const newer = { ...draft, body: '新内容' };
  store.save(newer);
  store.discard(draft);
  assert.deepEqual(reload().forOwner('member'), newer);
  store.save({ ...newer, body: '' });
  assert.equal(reload().forOwner('member'), null);
});

test('unavailable storage still preserves the text across page switches', () => {
  const store = createShareDraftStore(() => {
    throw new Error('storage unavailable');
  });
  store.save(draft);
  assert.deepEqual(store.forOwner('member'), draft);
  store.syncOwner(undefined);
  assert.equal(store.forOwner('member'), null);
});
