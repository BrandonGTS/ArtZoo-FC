import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { readImage, upload } from '../../apps/web/server/astra/media/http.ts';
import { appOrigin, dataOf, member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { imageSample } from '../fixtures/astra-images.mjs';
import { mine, drawDetail } from '../fixtures/astra-lotteries.mjs';
import { accountId } from '../fixtures/astra-draw.mjs';
import {
  issue,
  reveal,
  ticket,
  now,
  collection,
  display,
  save,
  remove,
  secret
} from '../fixtures/astra-reveal.mjs';

let isolated, db, root, creator, owner, viewer;
const parent = fileURLToPath(new URL('../../.local/astra', import.meta.url));
before(async () => {
  await mkdir(parent, { recursive: true, mode: 0o700 });
  root = await mkdtemp(join(parent, 'ticket-images-pg-'));
  process.env.ASTRA_MEDIA_ROOT = root;
  process.env.ASTRA_MEDIA_DAY_BYTES = '2000000000';
  process.env.ASTRA_MEDIA_TOTAL_BYTES = '10000000000';
  isolated = await createAstraDatabase();
  db = isolated.db;
  creator = await member(db);
  owner = await member(db, { role: 'SUPER_ADMIN' });
  viewer = await member(db, { membership: 'FRIEND' });
});
after(async () => {
  try {
    await isolated?.close();
  } finally {
    delete process.env.ASTRA_MEDIA_ROOT;
    delete process.env.ASTRA_MEDIA_DAY_BYTES;
    delete process.env.ASTRA_MEDIA_TOTAL_BYTES;
    if (root) {
      assert.equal(dirname(root), parent);
      await rm(root, { recursive: true, force: true });
    }
  }
});
async function image(color) {
  const input = await imageSample('png', 64, 80, color);
  return dataOf(
    await upload(
      new Request(appOrigin + '/api/astra/media?kind=prize&ext=png', {
        method: 'POST',
        headers: {
          origin: appOrigin,
          cookie: creator.cookie,
          'x-artzoo-request': '1',
          'x-astra-viewer': accountId(creator),
          'x-astra-request-id': randomUUID(),
          'content-type': 'application/octet-stream'
        },
        body: input
      })
    )
  );
}
async function access(actor, file, status, original) {
  for (const variant of ['preview', 'thumbnail', 'original']) {
    const request = new Request(new URL(file[variant], appOrigin), {
      headers: actor ? { cookie: actor.cookie } : {}
    });
    const response = await readImage(request, { params: Promise.resolve({ id: file.id, variant }) });
    assert.equal(response.status, variant === 'original' ? original : status);
    assert.match(response.headers.get('cache-control'), /no-store/);
    if (response.ok) assert.ok((await response.arrayBuffer()).byteLength > 0);
  }
}

test('两个同名奖品配不同图片，揭晓和收藏均绑定实际中奖项。访客仅见公开派生图，不见原件、券号或领取说明', async () => {
  const people = [await member(db), await member(db)];
  const files = [await image('#ee8060'), await image('#225b72')];
  const name = '同名限定纪念';
  const { event, forActor } = await issue(db, creator, people, {
    prizes: files.map((file) => ({ name, quantity: 1, imageUrl: file.preview }))
  });
  const view = await drawDetail(null, event, now);
  const byId = new Map(view.prizes.map((item, i) => [item.id, files[i]]));
  assert.equal(byId.size, 2);
  const seen = new Set();
  for (const actor of people) {
    const actual = forActor(actor);
    const file = byId.get(actual.prizeId);
    const before = await mine(actor, event, now);
    assert.ok(!Object.hasOwn(before, 'prizeId') && !Object.hasOwn(before, 'claim'));
    assert.equal(before.mine.prize, null);
    assert.deepEqual((await collection(actor)).items, []);
    const revealed = await reveal(actor, event, now + 1);
    assert.equal(revealed.prizeId, actual.prizeId);
    assert.equal(revealed.prize, name);
    assert.equal(revealed.claim, secret);
    assert.deepEqual(await ticket(actor, event, now + 2), revealed);
    const personal = await mine(actor, event, now + 2);
    assert.equal(personal.prizeId, actual.prizeId);
    assert.equal(view.prizes.find((item) => item.id === personal.prizeId).imageUrl, file.preview);
    const [saved] = (await collection(actor, now + 2)).items;
    assert.equal(saved.id, actual.id);
    assert.equal(saved.imageUrl, file.preview);
    seen.add(saved.imageUrl);
    await save(actor, 0, [saved.id], now + 3);
    const visible = await display(viewer, actor, now + 4);
    assert.deepEqual(visible.items, [{ ...saved, id: event.id }]);
    const raw = JSON.stringify(visible);
    for (const value of [saved.id, secret, file.original, actual.prizeId]) assert.ok(!raw.includes(value));
    await access(actor, file, 200, 404);
    await access(viewer, file, 200, 404);
    await access(null, file, 200, 404);
    await access(creator, file, 200, 200);
  }
  assert.equal(seen.size, 2);
  await remove(db, owner, event, now + 5);
  for (const actor of people) {
    const archived = await collection(actor, now + 6);
    assert.equal(archived.items.length, 1);
    assert.equal(archived.items[0].archived, true);
    assert.equal(archived.available, 0);
    assert.deepEqual(archived.selected, []);
    const raw = JSON.stringify(archived);
    for (const value of [secret, name, ...files.map((file) => file.preview)]) assert.ok(!raw.includes(value));
    assert.deepEqual((await display(viewer, actor, now + 6)).items, []);
  }
  for (const file of files) {
    for (const actor of [null, creator, viewer]) await access(actor, file, 404, 404);
    assert.equal(await db.mediaUse.count({ where: { mediaId: file.id } }), 0);
  }
});
