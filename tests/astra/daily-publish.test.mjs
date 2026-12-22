import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { dailyDraft } from '../../apps/web/app/preview/daily/daily-publish.ts';
import { hasMention } from '../../apps/web/server/astra/content.ts';

const owner = randomUUID(),
  actor = randomUUID();
const image = new File(['image'], 'test.webp', { type: 'image/webp' });
function editor(reply = false) {
  const plans = [];
  const prepare = (id, files, kind) => {
    const plan = { id, files, kind, attempts: 0 };
    plans.push(plan);
    return {
      async run(current, { signal, onProgress }) {
        assert.equal(current, id);
        signal.throwIfAborted();
        plan.attempts++;
        onProgress({ completed: 1, count: 1 });
        return [{ preview: 'saved-' + plans.length }];
      }
    };
  };
  const publish = dailyDraft(owner, reply, prepare);
  const call = (body, files = [], who = owner, mentions = [], signal = new AbortController().signal) =>
    publish(who, body, mentions, files, signal, () => {});
  return { call, plans };
}

test('retry an uncertain publication with the same uploads and idempotency key', async () => {
  const { call, plans } = editor();
  const original = await call(' 明天出发 ', [image]);
  assert.equal(original.body, '明天出发');
  assert.deepEqual(await call('明天出发', [image]), original);
  const different = await call('明天出发', [image], owner, [actor]);
  assert.notEqual(different.requestId, original.requestId);
  assert.deepEqual(different.images, original.images);
  assert.equal(plans.length, 1);
  assert.equal(plans[0].kind, 'daily');
  assert.equal(plans[0].attempts, 3);
  const replace = await call('', [new File(['different'], 'test.webp')]);
  assert.notDeepEqual(replace.images, original.images);
});

test('reject empty or stale-account input before upload, keep valid photo-only replies', async () => {
  const { call, plans } = editor(true);
  await assert.rejects(call('  '));
  await assert.rejects(call('正文', [image], actor));
  await assert.rejects(call('字'.repeat(2001), [image]));
  await assert.rejects(
    call(
      '正文',
      [image],
      owner,
      Array.from({ length: 21 }, () => randomUUID())
    )
  );
  assert.equal(plans.length, 0);
  assert.equal((await call('', [image])).body, '');
  assert.equal(plans[0].kind, 'daily-reply');
  await assert.rejects(call('', [image], owner, [], AbortSignal.abort()), { name: 'AbortError' });
});

test('preserve code points at the post boundary and avoid prefix mentions', async () => {
  const { call } = editor();
  assert.equal(Array.from((await call('🐾'.repeat(5000))).body).length, 5000);
  await assert.rejects(call('🐾'.repeat(5001)));
  for (const s of ['@浅雪 ', '集合 @浅雪，明天见', '@浅雪']) assert.ok(hasMention(s, '浅雪'));
  assert.equal(hasMention('@浅雪山', '浅雪'), false);
  assert.equal(hasMention('@浅雪（红玉海）', '浅雪'), false);
  assert.ok(hasMention('@浅雪（红玉海）', '浅雪（红玉海）'));
});
