import assert from 'node:assert/strict';
import test from 'node:test';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import {
  activityLabel,
  activityOptionsPath,
  readActivityOptions,
  albumAccessLabel,
  albumActivity,
  automaticName,
  albumFields,
  albumNameTooLong,
  checkActivityUpload
} from '../../apps/web/app/preview/album/album-activity.ts';

const uuid = () => crypto.randomUUID();
const signal = () => new AbortController().signal;
const game = {
  id: uuid(),
  title: '观星活动',
  scene: 'GAME',
  startsAt: '2026-12-31T16:10:00.000Z',
  periodNumber: 2
};
const offline = { ...game, id: uuid(), scene: 'OFFLINE', periodNumber: undefined };
const draft = {
  name: '',
  category: '日常',
  uploadMode: 'creator',
  description: '照片',
  visibility: 'MEMBERS',
  uploadsClosed: false
};
const album = {
  ...draft,
  id: uuid(),
  activityId: game.id,
  activityTitle: game.title,
  activityStartsAt: game.startsAt,
  category: '活动',
  periodNumber: 2,
  uploadMode: 'activity',
  canUpload: true,
  version: 3,
  name: automaticName(game)
};
const invalid = (err) => errorDetail(err).code === 'SERVICE_UNAVAILABLE';

test('linkable activities load by cursor on demand and preserve the selected period across batches', async () => {
  const first = Array.from({ length: 100 }, () => ({ ...game, id: uuid() }));
  const next = first.at(-1).id;
  const calls = [];
  const read = async (path) => {
    calls.push(path);
    return calls.length === 1 ? { items: first, next } : { items: [offline] };
  };
  const one = await readActivityOptions(activityOptionsPath(), signal(), undefined, read);
  assert.deepEqual(calls, ['albums/linkable']);
  const two = await readActivityOptions(activityOptionsPath(one), signal(), one, read);
  assert.deepEqual(calls, ['albums/linkable', 'albums/linkable?cursor=' + next]);
  assert.equal(two.next, undefined);
  assert.deepEqual(two.items, [...first, offline]);
  assert.equal(one.items.length, 100);
  assert.equal(two.items[49], one.items[49]);
});

test('an invalid, overlapping or late activity batch never replaces valid choices', async () => {
  const original = { items: [game], next: game.id };
  const path = activityOptionsPath(original);
  for (const page of [
    { items: [game] },
    { items: [offline, offline] },
    { items: [offline], next: game.id },
    { items: [{ ...offline, id: '../new' }] },
    { items: [{ ...offline, scene: 'UNKNOWN' }] },
    { items: [{ ...offline, startsAt: 'missing' }] },
    { items: [{ ...offline, periodNumber: 11 }] },
    { items: Array.from({ length: 101 }, () => ({ ...game, id: uuid() })) }
  ])
    await assert.rejects(
      readActivityOptions(path, signal(), original, async () => page),
      invalid
    );
  const old = new AbortController();
  await assert.rejects(
    readActivityOptions(path, old.signal, original, async () => {
      old.abort();
      return { items: [offline] };
    }),
    { name: 'AbortError' }
  );
  assert.deepEqual(original.items, [game]);
});

test('labels and back links retain the exact period, including the Beijing year boundary', () => {
  assert.equal(activityLabel(game), '2027-01-01 00:10 · 第 2 期 · 观星活动');
  assert.equal(activityLabel(offline), '2027-01-01 00:10 · 观星活动');
  assert.deepEqual(albumActivity(album), game);
  assert.equal(albumActivity({ ...album, activityId: 'bad' }), undefined);
  assert.equal(albumActivity({ ...album, activityStartsAt: undefined }), undefined);
  assert.equal(albumActivity({ ...album, periodNumber: 0 }), undefined);
  assert.equal(albumActivity({ ...album, canUpload: false }).id, game.id);
});

test('a linked album uses the matching category and registration policy without overwriting an ordinary draft', () => {
  for (const row of [game, offline]) {
    const fields = albumFields(draft, row);
    assert.equal(fields.activityId, row.id);
    assert.equal(fields.category, row.scene === 'GAME' ? '活动' : '线下');
    assert.equal(fields.visibility, 'MEMBERS');
    assert.equal(fields.uploadMode, 'activity');
    assert.equal(fields.name, '活动关联 - 观星活动');
    assert.equal(albumFields({ ...draft, name: '  合影  ' }, row).name, '合影');
  }
  assert.deepEqual(albumFields(draft), draft);
});

test('the live album preview reflects effective access without granting uploads for a paused or linked album', () => {
  const shared = { ...draft, visibility: 'PUBLIC', uploadMode: 'community' };
  assert.equal(albumAccessLabel(albumFields(draft)), '仅成员可见 · 仅创建者上传');
  assert.equal(albumAccessLabel(albumFields(shared)), '公开可见 · 成员与朋友共同上传');
  assert.equal(albumAccessLabel(albumFields(shared, game)), '公开可见 · 仅本期有效报名者上传');
  assert.equal(
    albumAccessLabel(albumFields({ ...shared, uploadsClosed: true }, undefined, album)),
    '公开可见 · 已暂停上传'
  );
});

test('only the exact generated name may exceed 100 Unicode characters, including during edits', () => {
  const row = { ...game, title: '🌟'.repeat(100) };
  const name = albumFields(draft, row).name;
  assert.equal(Array.from(name).length, 107);
  assert.equal(albumNameTooLong(name, row), false);
  assert.equal(albumNameTooLong(name), true);
  assert.equal(albumNameTooLong(name + '! ', row), true);
  assert.equal(albumNameTooLong(name, row, { ...album, name }), false);
  assert.equal(albumNameTooLong('🌟'.repeat(100)), false);
  assert.equal(albumNameTooLong('🌟'.repeat(101), row), true);
});

test('an edit retains the original activity, category and upload policy, but can pause uploads or change visibility', () => {
  const input = {
    ...draft,
    name: '新名称',
    activityId: offline.id,
    uploadsClosed: true,
    visibility: 'PUBLIC',
    uploadMode: 'community'
  };
  const next = albumFields(input, offline, album);
  assert.deepEqual(next, { ...input, activityId: game.id, category: '活动', uploadMode: 'activity' });
  assert.deepEqual(albumFields(draft, game, { ...draft, id: uuid() }), draft);
});

test('rechecking before transfer respects server eligibility and refuses a different period, pause or cancellation', async () => {
  const forbidden = (e) => errorDetail(e).code === 'FORBIDDEN';
  for (const patch of [
    { id: uuid() },
    { activityId: uuid() },
    { canUpload: false },
    { canUpload: undefined },
    { uploadsClosed: true }
  ]) {
    await assert.rejects(
      checkActivityUpload(album, signal(), async () => ({ ...album, ...patch })),
      forbidden
    );
  }
  await checkActivityUpload(album, signal(), async (path) => {
    assert.equal(path, 'albums/detail?id=' + album.id);
    return { ...album, version: 4, activityStartsAt: '2021-01-01T00:00:00Z' };
  });
  await checkActivityUpload(draft, signal(), async () =>
    assert.fail('ordinary albums need no activity read')
  );
  const old = new AbortController();
  await assert.rejects(
    checkActivityUpload(album, old.signal, async () => {
      old.abort();
      return album;
    }),
    { name: 'AbortError' }
  );
});
