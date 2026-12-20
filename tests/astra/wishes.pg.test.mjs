import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { readImage, upload } from '../../apps/web/server/astra/media/http.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { appOrigin, dataOf, makeAccount, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { imageSample } from '../fixtures/astra-images.mjs';

const base = fileURLToPath(new URL('../../.local/astra', import.meta.url));
const categories = ['坐骑收集', '高难挑战', '生产采集', '探索冒险', '成就收集', '其他心愿'];
let isolated, db, workspace, author, friend, reader, admin, owner, friendAdmin, friendOwner;
before(async () => {
  await mkdir(base, { recursive: true, mode: 0o700 });
  workspace = await mkdtemp(join(base, 'wish-pg-'));
  process.env.ASTRA_MEDIA_ROOT = workspace;
  process.env.ASTRA_MEDIA_TOTAL_BYTES = '10000000000';
  process.env.ASTRA_MEDIA_DAY_BYTES = '2000000000';
  isolated = await createAstraDatabase();
  db = isolated.db;
  author = await member(db, { name: '白露' });
  friend = await member(db, { name: '小云', membership: 'FRIEND' });
  reader = await member(db, { name: '小云', location: ['莫古力', '潮风亭'] });
  admin = await member(db, { name: '晚霞', role: 'ADMIN' });
  owner = await member(db, { name: '山岚', role: 'SUPER_ADMIN' });
  friendAdmin = await member(db, { role: 'ADMIN', membership: 'FRIEND' });
  friendOwner = await member(db, { role: 'SUPER_ADMIN', membership: 'FRIEND' });
});
after(async () => {
  try {
    await isolated?.close();
  } finally {
    delete process.env.ASTRA_MEDIA_ROOT;
    delete process.env.ASTRA_MEDIA_TOTAL_BYTES;
    delete process.env.ASTRA_MEDIA_DAY_BYTES;
    if (workspace) {
      assert.equal(dirname(workspace), base);
      await rm(workspace, { recursive: true, force: true });
    }
  }
});

const draft = (patch = {}) => ({
  title: '周末一起出发',
  category: categories[0],
  time: '周六晚',
  body: '想一起去收集坐骑。',
  ...patch
});
const get = async (user, path, query, status = 200) =>
  dataOf(await request(path, { cookie: user?.cookie, query }), status);
const list = (user, query = {}, status) => get(user, 'wishes', query, status);
const cards = (user, ids, status) => get(user, 'wishes/cards', { ids: ids.join(',') }, status);
const detail = (user, id, status) => get(user, 'wishes/detail', { id }, status);
const participants = (user, id, page = 1, status) => get(user, 'wishes/interested', { id, page }, status);
const replies = (user, id, query = {}, status) => get(user, 'wishes/replies', { id, ...query }, status);
const notice = (user, id, status) => get(user, 'inbox/notice', { id }, status);
const send = (user, path, body, registry) =>
  request('wishes/' + path, { cookie: user?.cookie, body, registry });
const write = async (user, path, body, status = 200) => dataOf(await send(user, path, body), status);
const publish = (user, patch = {}, status) => write(user, 'publish', draft(patch), status);
const edit = (user, item, patch = {}, status) => write(user, 'edit', draft({ ...item, ...patch }), status);
const interest = (user, id, interested, status) => write(user, 'interest', { id, interested }, status);
const reply = (user, id, patch, status) => write(user, 'reply', { id, ...patch }, status);
const remove = (user, id, patch = {}, status) =>
  write(user, 'remove', { id, intent: 'delete', version: 1, ...patch }, status);
const notes = (subjectId, fields = {}) => db.notification.findMany({ where: { subjectId, ...fields } });
const ids = (items) => items.map((item) => item.id);

async function image(user, kind = 'wish') {
  return dataOf(
    await upload(
      new Request(appOrigin + '/api/astra/media?kind=' + kind + '&ext=png', {
        method: 'POST',
        headers: {
          origin: appOrigin,
          cookie: user.cookie,
          'content-type': 'application/octet-stream',
          'x-artzoo-request': '1',
          'x-astra-request-id': randomUUID()
        },
        body: await imageSample()
      })
    )
  );
}
async function photo(user, item, variant, expected) {
  const response = await readImage(
    new Request(new URL(item[variant], appOrigin), { headers: user ? { cookie: user.cookie } : {} }),
    { params: Promise.resolve({ id: item.id, variant }) }
  );
  assert.equal(response.status, expected);
  if (expected === 200) assert.ok((await response.arrayBuffer()).byteLength > 0);
}

test('游客只看心愿和回复，名单及作者筛选需登录，亲友即使有管理职责也不可发布', async () => {
  assert.deepEqual(await list(null), { items: [], next: null, total: 0 });
  for (const actor of [friend, friendAdmin, friendOwner]) await publish(actor, {}, 403);
  await publish(null, {}, 401);
  const item = await publish(author);
  const { id } = item;
  const response = await reply(friend, id, { body: '我有兴趣' });
  assert.equal(response.wishId, id);
  const card = (await list(null)).items[0];
  const full = await detail(null, id);
  const [entry] = (await replies(null, id)).items;
  for (const row of [card, full, entry]) {
    assert.ok(
      !Object.hasOwn(row, 'authorId') && !Object.hasOwn(row, 'avatar') && !Object.hasOwn(row, 'location')
    );
    assert.equal(row.mine, false);
  }
  assert.equal(full.author, author.account.name);
  assert.equal(full.body, draft().body);
  assert.equal(entry.author, friend.account.name);
  assert.equal(entry.text, '我有兴趣');
  assert.equal(new Date(entry.createdAt).toISOString(), entry.createdAt);
  for (const key of ['body', 'replies', 'interests', 'participants']) assert.ok(!Object.hasOwn(card, key));
  assert.equal(card.count, 0);
  assert.equal(card.interested, false);
  const mine = await detail(author, id);
  assert.equal(mine.mine, true);
  assert.equal((await detail(friend, id)).authorId, author.account.id);
  assert.deepEqual(ids((await list(friend, { authorId: author.account.id })).items), [id]);
  assert.equal((await list(friend, { authorId: friend.account.id })).total, 0);
  await list(null, { authorId: author.account.id }, 401);
  await participants(null, id, 1, 401);
  await edit(null, item, {}, 401);
  await interest(null, id, true, 401);
  await reply(null, id, { body: '游客回复' }, 401);
  await remove(null, id, {}, 401);
});

test('六类心愿和字段长度按边界校验，坏参数不新建或改写，重复提交保留同一版本', async () => {
  for (const category of categories) {
    const { id } = await publish(admin, { category });
    assert.equal((await detail(null, id)).category, category);
  }
  const payload = draft({
    title: '题'.repeat(100),
    time: '时'.repeat(120),
    body: '文'.repeat(1000),
    requestId: randomUUID()
  });
  const first = await publish(reader, payload);
  assert.equal(first.version, 1);
  assert.deepEqual(await publish(reader, payload), first);
  await publish(reader, { ...payload, title: '不同内容' }, 409);
  const total = await db.wish.count();
  for (const patch of [
    { title: ' ' },
    { time: '' },
    { body: '\n' },
    { body: '不可\u0000见' },
    { category: '错误分类' },
    { title: '题'.repeat(101) },
    { time: '时'.repeat(121) },
    { body: '文'.repeat(1001) },
    { coverUrl: 'https://example.invalid/cover.png' }
  ]) {
    await publish(reader, patch, 400);
    await edit(reader, first, patch, 400);
  }
  assert.equal(await db.wish.count(), total);
  const result = await detail(reader, first.id);
  assert.equal(result.title, payload.title);
  assert.equal(result.body, payload.body);
  assert.equal(result.time, payload.time);
  assert.equal(result.version, first.version);
  for (const query of [{ limit: 0 }, { limit: 41 }, { limit: 1.5 }, { cursor: 'bad' }, { authorId: 'bad' }])
    await list(reader, query, 400);
  await cards(friend, ['bad'], 400);
  await cards(
    friend,
    Array.from({ length: 41 }, () => randomUUID()),
    400
  );
  await detail(null, randomUUID(), 404);
});

test('原作者降为亲友仍可改删自己的旧心愿，不能新发，也不能被他人代改', async () => {
  const writer = await member(db);
  const item = await publish(writer);
  const { id } = item;
  await db.account.update({ where: { id: writer.account.id }, data: { membership: 'FRIEND' } });
  await publish(writer, {}, 403);
  for (const user of [author, friend, admin, owner]) await edit(user, item, { title: '代为修改' }, 403);
  const patch = {
    title: '新标题',
    time: '只在周日',
    body: '新说明',
    category: categories[1],
    requestId: randomUUID()
  };
  const saved = await edit(writer, item, patch);
  assert.deepEqual(saved, { id, version: 2 });
  assert.deepEqual(await edit(writer, item, patch), saved);
  await edit(writer, item, { body: '过期版本' }, 409);
  const current = await detail(reader, id);
  assert.equal(current.authorId, writer.account.id);
  for (const key of ['title', 'time', 'category', 'body']) assert.equal(current[key], patch[key]);
  assert.equal((await cards(reader, [id])).items[0].title, patch.title);
  await remove(writer, id, {}, 409);
  assert.deepEqual(await remove(writer, id, { version: saved.version }), { id });
  await detail(null, id, 404);
  assert.equal((await list(friend, { authorId: writer.account.id })).total, 0);
});

test('同一账号并发点兴趣只计一次，撤销再点复用原提醒，人数含本人且游客看不到名单', async () => {
  const { id } = await publish(author);
  await interest(author, id, true, 403);
  await interest(friend, id, 1, 400);
  const both = await Promise.all([interest(friend, id, true), interest(friend, id, true)]);
  for (const result of both) assert.deepEqual(result, { id, interested: true, count: 1 });
  const selected = await detail(friend, id);
  assert.equal(selected.count, 1);
  assert.equal(selected.interested, true);
  const snapshot = (await cards(friend, [id])).items[0];
  assert.equal(snapshot.count, 1);
  assert.equal(snapshot.interested, true);
  for (const user of [null, author, reader]) {
    const current = await detail(user, id);
    assert.equal(current.count, 1);
    assert.equal(current.interested, false);
    assert.ok(!Object.hasOwn(current, 'interests'));
  }
  const entries = await notes(id);
  assert.equal(entries.length, 1);
  const [event] = entries;
  assert.equal(event.recipientId, author.account.id);
  assert.equal(event.source, 'wish-interest');
  const active = await notice(author, event.id);
  assert.equal(active.subjectId, id);
  assert.equal(active.type, '心愿');
  assert.equal(active.target, 'wish');
  const cancel = await Promise.all([interest(friend, id, false), interest(friend, id, false)]);
  for (const result of cancel) assert.deepEqual(result, { id, interested: false, count: 0 });
  assert.equal((await participants(author, id)).total, 0);
  assert.ok(!(await notice(author, event.id)).target);
  await interest(friend, id, true);
  assert.equal((await notice(author, event.id)).target, 'wish');
  await dataOf(
    await request('inbox/mark', { cookie: author.cookie, body: { id: event.id, status: 'deleted' } })
  );
  await interest(friend, id, false);
  await interest(friend, id, true);
  await notice(author, event.id, 404);
  assert.equal((await notes(id)).length, 1);
});

test('多人同时表达兴趣，跨服同名名单分别保留，十人分页不重复', async () => {
  const { id } = await publish(owner);
  const people = [friend, reader, admin, author, friendAdmin, friendOwner];
  const extras = [];
  for (let i = 0; i < 6; i++) extras.push((await makeAccount(db)).account);
  await db.wishInterest.createMany({
    data: extras.map((account) => ({ accountId: account.id, wishId: id }))
  });
  const results = await Promise.all(people.map((user) => interest(user, id, true)));
  assert.deepEqual(
    results.map((row) => row.count).sort((a, b) => a - b),
    [7, 8, 9, 10, 11, 12]
  );
  assert.equal((await detail(null, id)).count, 12);
  const first = await participants(friend, id);
  const second = await participants(reader, id, 2);
  assert.equal(first.total, 12);
  assert.equal(first.totalPages, 2);
  assert.equal(first.page, 1);
  assert.equal(first.items.length, 10);
  assert.equal(second.items.length, 2);
  assert.deepEqual(await participants(owner, id, 9), second);
  const expected = [...people.map((user) => user.account), ...extras];
  const combined = [...first.items, ...second.items];
  assert.deepEqual(ids(combined).sort(), ids(expected).sort());
  for (const row of combined) {
    const account = expected.find((a) => a.id === row.id);
    assert.deepEqual(Object.keys(row).sort(), ['avatar', 'id', 'location', 'name']);
    assert.deepEqual(row, {
      id: account.id,
      name: account.name,
      avatar: account.avatar,
      location: [account.region, account.world]
    });
  }
  assert.equal(combined.filter((x) => x.name === '小云').length, 2);
  await interest(friend, id, false);
  assert.equal((await detail(reader, id)).count, 11);
  assert.equal((await detail(reader, id)).interested, true);
  assert.equal((await detail(friend, id)).interested, false);
  for (const page of [0, 1.5]) await participants(admin, id, page, 400);
});

test('编辑更换和清空封面撤销旧图，拒绝其他人的图和错类型，过期版本不抢占图片', async () => {
  const initial = await image(author),
    next = await image(author);
  const foreign = await image(friend),
    attachment = await image(author, 'wish-reply');
  await publish(friendAdmin, { coverUrl: initial.preview }, 403);
  const first = await publish(author, { coverUrl: initial.preview });
  const { id } = first;
  const snapshot = (await cards(null, [id])).items[0];
  assert.equal(snapshot.coverUrl, initial.thumbnail);
  assert.equal((await detail(null, id)).coverUrl, initial.preview);
  await photo(null, initial, 'preview', 200);
  await photo(null, initial, 'original', 404);
  await photo(author, initial, 'original', 200);
  for (const item of [foreign, attachment]) await edit(author, first, { coverUrl: item.preview }, 403);
  await edit(author, first, { coverUrl: next.preview, version: 0 }, 409);
  await photo(null, next, 'preview', 404);
  await photo(null, initial, 'preview', 200);
  const replaced = await edit(author, first, { coverUrl: next.preview });
  assert.equal((await detail(null, id)).coverUrl, next.preview);
  await photo(null, initial, 'thumbnail', 404);
  await photo(author, initial, 'original', 404);
  await photo(null, next, 'preview', 200);
  await edit(author, replaced, { coverUrl: initial.preview }, 404);
  const cleared = await edit(author, replaced, { coverUrl: '' });
  assert.ok(!(await detail(null, id)).coverUrl);
  await photo(author, next, 'original', 404);
  const fresh = await image(author);
  const restored = await edit(author, cleared, { coverUrl: fresh.preview });
  await edit(author, restored, { body: '不传封面' });
  assert.ok(!(await detail(null, id)).coverUrl);
  await photo(null, fresh, 'preview', 404);
});

test('并发编辑只有一个版本生效，只有胜出版本的封面可公开读取', async () => {
  const item = await publish(author);
  const images = [await image(author), await image(author)];
  const drafts = images.map((media, i) => draft({ ...item, title: '版本' + i, coverUrl: media.preview }));
  const results = await Promise.all(drafts.map((body) => send(author, 'edit', body)));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const i = results.findIndex((r) => r.status === 200);
  assert.deepEqual(await dataOf(results[i]), { id: item.id, version: 2 });
  const visible = await detail(reader, item.id);
  assert.equal(visible.title, drafts[i].title);
  assert.equal(visible.coverUrl, images[i].preview);
  await photo(null, images[i], 'preview', 200);
  await photo(null, images[1 - i], 'preview', 404);
});

test('重名 @ 带服匹配，合并心愿作者与父回复作者，通知定位具体跟帖', async () => {
  const { id } = await publish(author);
  const parent = await reply(friend, id, { body: '我也想去' });
  const input = {
    parentId: parent.id,
    body: '@白露 @小云（红玉海） @小云（潮风亭） @晚霞 约个时间',
    mentions: [author.account.id, friend.account.id, reader.account.id, reader.account.id, admin.account.id],
    requestId: randomUUID()
  };
  const nested = await reply(admin, id, input);
  assert.deepEqual(await reply(admin, id, input), nested);
  const sent = await notes(id, { replyId: nested.id });
  assert.deepEqual(
    sent.map((n) => n.recipientId).sort(),
    [author.account.id, friend.account.id, reader.account.id].sort()
  );
  for (const user of [author, friend, reader]) {
    const entry = sent.find((n) => n.recipientId === user.account.id);
    assert.equal(entry.source, user === reader ? 'wish-mention' : 'wish-comment');
    const item = await notice(user, entry.id);
    assert.equal(item.type, '心愿');
    assert.equal(item.target, 'wish');
    assert.equal(item.subjectId, id);
    assert.equal(item.replyId, nested.id);
    const result = await replies(user, id, { locate: item.replyId });
    assert.equal(result.missing, false);
    const row = result.items.find((n) => n.id === nested.id);
    assert.equal(row.parentId, parent.id);
    assert.equal(row.authorId, admin.account.id);
    assert.equal(row.text, input.body);
  }
  const ping = await reply(admin, id, {
    body: '@小云（红玉海）',
    mentions: [friend.account.id, reader.account.id]
  });
  assert.deepEqual(
    (await notes(id, { replyId: ping.id })).map((n) => n.recipientId).sort(),
    [friend.account.id, author.account.id].sort()
  );
  const ambiguous = await reply(author, id, {
    body: '@小云 @晚霞姐',
    mentions: [friend.account.id, reader.account.id, admin.account.id]
  });
  assert.equal((await notes(id, { replyId: ambiguous.id })).length, 0);
});

test('回复只在所属心愿下定位与翻页，拒绝混用其他心愿的锚点', async () => {
  const { id } = await publish(owner);
  const other = await publish(admin);
  const otherReply = await reply(owner, other.id, { body: '另一个主题' });
  const createdAt = new Date();
  const batch = Array.from({ length: 50 }, (_, i) => ({
    id: randomUUID(),
    authorId: friend.account.id,
    wishId: id,
    createdAt,
    body: '回复' + i
  }));
  await db.wishReply.createMany({ data: batch });
  const first = await replies(null, id);
  assert.equal(first.total, 50);
  assert.equal(first.earlier, 0);
  assert.equal(first.later, 26);
  assert.deepEqual(ids(first.items), ids(batch.slice(0, 24)));
  const second = await replies(reader, id, { after: first.items.at(-1).id });
  const last = await replies(null, id, { after: second.items.at(-1).id });
  assert.deepEqual(ids([...first.items, ...second.items, ...last.items]), ids(batch));
  assert.equal(second.earlier, 24);
  assert.equal(second.later, 2);
  assert.equal(last.later, 0);
  const prior = await replies(null, id, { before: last.items[0].id });
  assert.deepEqual(ids(prior.items), ids(second.items));
  const hit = await replies(friend, id, { locate: batch[48].id });
  assert.equal(hit.missing, false);
  assert.equal(hit.earlier + ids(hit.items).indexOf(batch[48].id), 48);
  const missing = await replies(null, id, { locate: otherReply.id });
  assert.equal(missing.missing, true);
  assert.deepEqual(ids(missing.items), ids(first.items));
  await replies(null, id, { before: otherReply.id }, 404);
  await replies(null, id, { after: otherReply.id }, 404);
  await reply(reader, id, { body: '归属错误', parentId: otherReply.id }, 404);
  await remove(owner, id, { replyId: otherReply.id }, 404);
  const deleted = batch[24].id;
  await remove(friend, id, { replyId: deleted });
  assert.ok((await replies(null, id, { locate: deleted })).missing);
  await replies(null, id, { after: deleted }, 404);
});

test('拒绝空回复、超限、伪造媒体和坏的 @ 选择，合法纯图能展示', async () => {
  const { id } = await publish(owner);
  const picture = await image(reader, 'wish-reply');
  const wrong = await image(reader);
  for (const patch of [
    { body: '  ' },
    { body: '字'.repeat(2001) },
    { mentions: ['bad'] },
    { mentions: [1] },
    { images: [picture.thumbnail, picture.preview] },
    { images: ['https://example.invalid/p.jpg'] },
    { images: Array.from({ length: 11 }, () => '/api/astra/media/' + randomUUID() + '/preview') }
  ])
    await reply(reader, id, { body: '正文', ...patch }, 400);
  await reply(reader, id, { body: '错类型', images: [wrong.preview] }, 403);
  await reply(friend, id, { body: '非本人', images: [picture.preview] }, 403);
  assert.equal((await replies(null, id)).total, 0);
  await reply(friend, id, { body: '山'.repeat(2000) });
  const posted = await reply(reader, id, { body: '', images: [picture.preview] });
  const row = (await replies(null, id)).items[1];
  assert.equal(row.id, posted.id);
  assert.deepEqual(row.images, [picture.preview]);
  await photo(null, picture, 'preview', 200);
  await photo(null, picture, 'original', 404);
  await photo(reader, picture, 'original', 200);
  await remove(reader, id, { replyId: posted.id });
  await photo(reader, picture, 'original', 404);
});

test('父回复由本人删除后隐藏子回复，整张下架仅限超管，旧卡片、通知和媒体不再可用', async () => {
  const cover = await image(author),
    childImage = await image(reader, 'wish-reply'),
    otherImage = await image(friend, 'wish-reply');
  const { id } = await publish(author, { coverUrl: cover.preview });
  const parent = await reply(friend, id, { body: '父回复' });
  const child = await reply(reader, id, {
    parentId: parent.id,
    body: '旧的讨论内容',
    images: [childImage.preview]
  });
  const sibling = await reply(friend, id, { body: '保留的独立回复', images: [otherImage.preview] });
  await interest(friend, id, true);
  const [source] = await notes(id, { recipientId: author.account.id, replyId: child.id });
  const [reaction] = await notes(id, { source: 'wish-interest' });
  const target = { replyId: parent.id };
  await remove(author, id, target, 403);
  await remove(admin, id, { ...target, intent: 'moderate', reason: '无权操作' }, 403);
  await remove(friend, id, { ...target, version: 2 }, 409);
  assert.deepEqual(await remove(friend, id, target), { id: parent.id });
  const remaining = await replies(null, id, { locate: child.id });
  assert.ok(remaining.missing);
  assert.deepEqual(ids(remaining.items), [sibling.id]);
  const unavailable = await notice(author, source.id);
  assert.ok(!unavailable.target && !unavailable.subjectId && !unavailable.replyId && !unavailable.picture);
  assert.ok(!JSON.stringify(unavailable).includes('旧的讨论内容'));
  await photo(reader, childImage, 'original', 404);
  await photo(null, otherImage, 'thumbnail', 200);
  const moderate = { intent: 'moderate', reason: '违规内容处理', requestId: randomUUID() };
  await remove(admin, id, moderate, 403);
  await remove(owner, id, {}, 403);
  for (const reason of [' ', '字'.repeat(1001)]) await remove(owner, id, { ...moderate, reason }, 400);
  await remove(owner, id, { ...moderate, version: 2 }, 409);
  assert.deepEqual(await remove(owner, id, moderate), { id });
  assert.deepEqual(await remove(owner, id, moderate), { id });
  const audit = await db.audit.findMany({ where: { targetId: id, actorId: owner.account.id } });
  assert.equal(audit.length, 1);
  assert.equal(audit[0].reason, moderate.reason);
  assert.deepEqual((await cards(reader, [id])).items, []);
  await detail(null, id, 404);
  await replies(friend, id, {}, 404);
  await participants(reader, id, 1, 404);
  await interest(reader, id, true, 404);
  await reply(owner, id, { body: '已下架' }, 404);
  assert.ok(!(await notice(author, reaction.id)).target);
  await photo(author, cover, 'original', 404);
  await photo(friend, otherImage, 'original', 404);
});

test('违规处理回复仅超管可操作，失败时原文、版本和审计原子回滚', async () => {
  const { id } = await publish(admin);
  const target = await reply(friend, id, { body: '管理处理测试' });
  const body = {
    id,
    replyId: target.id,
    intent: 'moderate',
    reason: '复核后移除',
    version: 1,
    requestId: randomUUID()
  };
  await remove(admin, id, body, 403);
  await remove(owner, id, { ...body, reason: ' ' }, 400);
  const path = 'wishes/remove',
    api = endpoints[path];
  let observed = false;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        await api.run(tx, ctx);
        const row = await tx.wishReply.findUniqueOrThrow({ where: { id: target.id } });
        observed = !!row.deletedAt && (await tx.audit.count({ where: { targetId: target.id } })) === 1;
        conflict();
      }
    }
  };
  await dataOf(await send(owner, 'remove', body, registry), 409);
  assert.ok(observed);
  const original = await db.wishReply.findUniqueOrThrow({ where: { id: target.id } });
  assert.equal(original.version, 1);
  assert.equal(original.deletedAt, null);
  assert.equal(await db.audit.count({ where: { targetId: target.id } }), 0);
  await remove(owner, id, body);
  assert.equal((await replies(null, id)).total, 0);
  assert.equal(await db.audit.count({ where: { targetId: target.id, actorId: owner.account.id } }), 1);
});
