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
let isolated, db, workspace, author, friend, reader, admin, owner;
before(async () => {
  await mkdir(base, { recursive: true, mode: 0o700 });
  workspace = await mkdtemp(join(base, 'daily-pg-'));
  process.env.ASTRA_MEDIA_ROOT = workspace;
  process.env.ASTRA_MEDIA_TOTAL_BYTES = '10000000000';
  process.env.ASTRA_MEDIA_DAY_BYTES = '2000000000';
  isolated = await createAstraDatabase();
  db = isolated.db;
  author = await member(db, { name: '晚风' });
  friend = await member(db, { name: '细雨', membership: 'FRIEND' });
  reader = await member(db, { name: '山岚' });
  admin = await member(db, { name: '初雪', role: 'ADMIN', membership: 'FRIEND' });
  owner = await member(db, { name: '星光', role: 'SUPER_ADMIN' });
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
const get = async (user, path, query, status = 200) =>
  dataOf(await request(path, { cookie: user?.cookie, query }), status);
const feed = (user, query = {}, status) => get(user, 'daily', query, status);
const detail = (user, id, status) => get(user, 'daily/detail', { id }, status);
const replies = (user, id, query = {}, status) => get(user, 'daily/replies', { id, ...query }, status);
const notice = (user, id, status) => get(user, 'inbox/notice', { id }, status);
const write = async (user, path, body, status = 200) =>
  dataOf(await request(path, { cookie: user?.cookie, body }), status);
const publish = (user, body, status) => write(user, 'daily/publish', body, status);
const like = (user, target, liked, status) => write(user, 'daily/like', { ...target, liked }, status);
const remove = (user, target, status) =>
  write(user, 'daily/remove', { version: 1, intent: 'delete', ...target }, status);
const notes = (subjectId, where = {}) => db.notification.findMany({ where: { subjectId, ...where } });
const ids = (rows) => rows.map((row) => row.id);
const recipients = (rows) => rows.map((row) => row.recipientId).sort();

async function image(user, kind = 'daily') {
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
async function photo(item, user, variant, expected) {
  const req = new Request(new URL(item[variant], appOrigin), {
    headers: user ? { cookie: user.cookie } : {}
  });
  const response = await readImage(req, { params: Promise.resolve({ id: item.id, variant }) });
  assert.equal(response.status, expected);
  if (expected === 200) assert.ok((await response.arrayBuffer()).byteLength > 0);
}
function noDirectory(row) {
  for (const key of ['authorId', 'avatar', 'location', 'likedBy', 'mentionIds', 'replies', 'searchText'])
    assert.ok(!Object.hasOwn(row, key));
}

test('公开列表、详情和回复隐去账号字段，作者筛选及写操作需登录', async () => {
  const body = '公开日常';
  const draft = { body, requestId: randomUUID() };
  const saved = await publish(author, draft);
  const { postId } = saved;
  assert.equal(saved.id, postId);
  assert.deepEqual(await publish(author, draft), saved);
  await publish(author, { ...draft, body: '同号改变内容' }, 409);
  const reply = await publish(friend, { body: '亲友回复', postId });
  assert.equal(reply.postId, postId);
  assert.notEqual(reply.id, postId);
  const list = await feed(null, { q: body });
  assert.equal(list.total, 1);
  const post = await detail(null, postId);
  const thread = await replies(null, postId);
  for (const row of [list.items[0], post, thread.items[0]]) {
    noDirectory(row);
    assert.equal(row.mine, false);
    assert.equal(row.liked, false);
    assert.equal(row.likes, 0);
    assert.equal(new Date(row.createdAt).toISOString(), row.createdAt);
  }
  assert.equal(post.author, author.account.name);
  assert.equal(post.replyCount, 1);
  assert.equal(thread.items[0].author, friend.account.name);
  const mine = await detail(author, postId);
  assert.equal(mine.author, '我');
  assert.equal(mine.mine, true);
  const other = await detail(friend, postId);
  assert.equal(other.authorId, author.account.id);
  assert.equal(other.avatar, author.account.avatar);
  assert.ok(other.location.includes(author.account.world));
  assert.deepEqual(ids((await feed(reader, { authorId: author.account.id, q: body })).items), [postId]);
  assert.equal((await feed(reader, { authorId: friend.account.id, q: body })).total, 0);
  await feed(null, { authorId: author.account.id }, 401);
  await publish(null, { body }, 401);
  await publish(null, { body, postId }, 401);
  await like(null, { postId }, true, 401);
  await remove(null, { postId }, 401);
});

test('发帖和回复分别校验长度、空内容、类型、图片数和引用范围', async () => {
  const { postId } = await publish(friend, { body: '花'.repeat(5000) });
  const reply = await publish(reader, { body: '树'.repeat(2000), postId });
  const other = await publish(friend, { body: '不同主题' });
  const badImages = Array.from({ length: 11 }, () => '/api/astra/media/' + randomUUID() + '/preview');
  for (const patch of [
    { body: ' ' },
    { body: '\n', postId },
    { body: 7 },
    { body: '图\u0000文' },
    { body: '字'.repeat(5001) },
    { body: '字'.repeat(2001), postId },
    { mentions: 'invalid' },
    { mentions: ['invalid'] },
    { images: 'invalid' },
    { images: badImages },
    { images: ['https://example.invalid/p.png'] },
    { parentId: reply.id },
    { postId: 'invalid' }
  ])
    await publish(admin, { body: '输入校验', ...patch }, 400);
  await publish(admin, { body: '归属校验', postId: other.id, parentId: reply.id }, 404);
  await publish(admin, { body: '已消失', postId: randomUUID() }, 404);
  await like(reader, { postId: other.id, replyId: reply.id }, true, 404);
  await like(reader, { postId }, 1, 400);
  await remove(reader, { postId: other.id, replyId: reply.id }, 404);
  assert.equal((await replies(null, other.id)).total, 0);
  assert.equal((await replies(null, postId)).total, 1);
  for (const query of [{ page: 0 }, { page: 1.5 }, { q: '长'.repeat(101) }, { authorId: 'bad' }])
    await feed(friend, query, 400);
  await detail(null, randomUUID(), 404);
  await replies(null, randomUUID(), {}, 404);
});

test('搜索全帖、贴纸标签与字面通配符，长帖命中时摘要包含对应片段', async () => {
  const tail = '唯一尾段%_\\AbC';
  const body = '开头' + '山'.repeat(950) + tail + '。';
  const { postId } = await publish(author, { body });
  await publish(friend, { body: '唯一尾段1234AbC' });
  const sticker = await publish(reader, { body: '[rs1:01]' });
  for (const q of ['%', '_', '\\', '唯一尾段%_\\abc']) {
    const filtered = await feed(null, { q });
    assert.deepEqual(ids(filtered.items), [postId]);
    const row = filtered.items[0];
    assert.ok(row.truncated && row.body.length < body.length);
    assert.ok(row.body.toLowerCase().includes(q.toLowerCase()));
  }
  const result = await feed(null, { q: '打call' });
  assert.deepEqual(ids(result.items), [sticker.id]);
  assert.equal((await detail(null, postId)).body, body);
  const empty = await feed(null, { q: '没有匹配的日常', page: 15 });
  assert.deepEqual(empty, { items: [], total: 0, page: 1, totalPages: 0 });
});

test('@ 只投递仍在正文、已选且在用的精确昵称，跨服重名按区服辨别，排除自己', async () => {
  const one = (await makeAccount(db, { name: '小云' })).account;
  const two = (await makeAccount(db, { name: '小云', location: ['莫古力', '潮风亭'] })).account;
  const former = (await makeAccount(db, { name: '旧友', disabledAt: new Date() })).account;
  const { postId } = await publish(author, {
    body: '@小云（潮风亭） @旧友 @细雨 @晚风 @山岚岭',
    mentions: [
      one.id,
      two.id,
      two.id,
      former.id,
      author.account.id,
      reader.account.id,
      owner.account.id,
      randomUUID()
    ]
  });
  const sent = await notes(postId);
  assert.deepEqual(recipients(sent), [two.id]);
  assert.equal(sent[0].source, 'daily-mention');
  assert.equal(sent[0].type, '评论');
  const plain = await publish(friend, { body: '@小云', mentions: [one.id, two.id] });
  assert.equal((await notes(plain.id)).length, 0);
});

test('选中人员去重后可提醒二十人，超限不提交日常或通知', async () => {
  const people = [author.account, friend.account, reader.account, owner.account];
  while (people.length < 21)
    people.push((await makeAccount(db, { name: '候选成员' + people.length })).account);
  const body = people.map((a) => '@' + a.name).join(' ');
  const twenty = ids(people).slice(0, 20);
  const before = await db.dailyPost.count();
  await publish(admin, { body, mentions: ids(people) }, 400);
  assert.equal(await db.dailyPost.count(), before);
  const { id } = await publish(admin, { body, mentions: [...twenty, twenty[0]] });
  assert.deepEqual(recipients(await notes(id)), twenty.sort());
});

test('跟帖通知合并原作者、父回复作者和 @ 目标，重复提交不多发，消息直达该回复', async () => {
  const { postId } = await publish(author, { body: '合并通知' });
  const parent = await publish(friend, { body: '父回复', postId });
  const input = {
    postId,
    parentId: parent.id,
    body: '@晚风 @细雨 @初雪 @山岚 一起来吧',
    mentions: [author, friend, admin, reader].map((user) => user.account.id),
    requestId: randomUUID()
  };
  const result = await publish(reader, input);
  assert.deepEqual(await publish(reader, input), result);
  const sent = await notes(postId, { replyId: result.id });
  assert.deepEqual(recipients(sent), [author.account.id, friend.account.id, admin.account.id].sort());
  for (const who of [author, friend, admin]) {
    const row = sent.find((message) => message.recipientId === who.account.id);
    assert.equal(row.type, '评论');
    assert.equal(row.source, who === admin ? 'daily-mention' : 'daily-comment');
    const target = await notice(who, row.id);
    assert.equal(target.target, 'comment');
    assert.equal(target.subjectId, postId);
    assert.equal(target.replyId, result.id);
    assert.equal(target.name, reader.account.name);
    const page = await replies(who, postId, { locate: target.replyId });
    assert.equal(page.missing, false);
    assert.equal(page.items.find((item) => item.id === result.id).body, input.body);
  }
  const thread = await replies(null, postId);
  assert.equal(thread.total, 2);
  const [first, nested] = thread.items;
  assert.equal(first.depth, 0);
  assert.equal(first.replyCount, 1);
  assert.equal(nested.depth, 1);
  assert.equal(nested.parentId, parent.id);
  assert.equal(nested.replyTo, friend.account.name);
  assert.equal(nested.replyCount, 0);
});

test('帖子、回复分别点赞，取消后原消息失去入口，重赞沿用原消息且不能复活已删除通知', async () => {
  const { postId } = await publish(author, { body: '点赞验证' });
  const { id: replyId } = await publish(friend, { body: '回复点赞验证', postId });
  const target = { postId, replyId };
  const pair = await Promise.all([like(reader, { postId }, true), like(reader, { postId }, true)]);
  for (const result of pair) assert.deepEqual(result, { liked: true, likes: 1 });
  assert.deepEqual(await like(reader, target, true), { liked: true, likes: 1 });
  assert.equal((await detail(reader, postId)).liked, true);
  assert.equal((await detail(author, postId)).liked, false);
  assert.equal((await replies(reader, postId)).items[0].liked, true);
  const sent = await notes(postId, { source: 'daily-like' });
  assert.deepEqual(recipients(sent), [friend.account.id, author.account.id].sort());
  for (const [who, key] of [
    [author, null],
    [friend, replyId]
  ]) {
    const row = sent.find((item) => item.recipientId === who.account.id);
    assert.equal(row.replyId, key);
    const projection = await notice(who, row.id);
    assert.equal(projection.target, 'like');
    assert.equal(projection.type, '点赞收藏');
    assert.equal(projection.subjectId, postId);
    assert.equal(projection.replyId ?? null, key);
  }
  const note = sent.find((row) => row.replyId === replyId);
  assert.deepEqual(await like(reader, target, false), { liked: false, likes: 0 });
  assert.equal((await detail(null, postId)).likes, 1);
  assert.ok(!(await notice(friend, note.id)).target);
  await like(reader, target, true);
  assert.equal((await notice(friend, note.id)).target, 'like');
  await write(friend, 'inbox/mark', { id: note.id, status: 'deleted' });
  await like(reader, target, false);
  await like(reader, target, true);
  await notice(friend, note.id, 404);
  assert.equal((await notes(postId, { source: 'daily-like' })).length, 2);
  await like(author, { postId }, true);
  assert.equal((await notes(postId, { actorId: author.account.id })).length, 0);
});

test('停用作者的正文和回复保留且停止提供个人资料，旧会话不能继续写', async () => {
  const user = await member(db);
  const { postId } = await publish(user, { body: '停用前的日常' });
  const { id } = await publish(user, { postId, body: '停用前的评论' });
  await db.account.update({ where: { id: user.account.id }, data: { disabledAt: new Date() } });
  const post = await detail(reader, postId);
  const reply = (await replies(reader, postId)).items.find((item) => item.id === id);
  for (const row of [post, reply]) {
    assert.equal(row.author, '已停用成员');
    noDirectory(row);
  }
  assert.equal(post.body, '停用前的日常');
  assert.equal(reply.body, '停用前的评论');
  await publish(user, { postId, body: '不能回复' }, 401);
});

test('本人删除与管理下架分离，错误版本和无效原因不生效，旧请求只记一次审计', async () => {
  const { postId } = await publish(author, { body: '权限与版本' });
  const { id: replyId } = await publish(friend, { postId, body: '不可由原作者删除' });
  const target = { postId, replyId },
    moderate = { ...target, intent: 'moderate', reason: '需要移除该回复' };
  await remove(author, target, 403);
  await remove(admin, target, 403);
  await remove(reader, moderate, 403);
  await remove(friend, moderate, 403);
  await remove(admin, { ...target, intent: 'unknown' }, 400);
  for (const reason of [undefined, '  ', '长'.repeat(1001), '文\u202e字'])
    await remove(admin, { ...moderate, reason }, 400);
  await remove(admin, { ...moderate, version: 2 }, 409);
  assert.equal((await replies(null, postId)).total, 1);
  assert.equal(await db.audit.count({ where: { targetId: replyId } }), 0);
  const body = { ...moderate, requestId: randomUUID() };
  assert.deepEqual(await remove(admin, body), { id: replyId });
  assert.deepEqual(await remove(admin, body), { id: replyId });
  await remove(admin, moderate, 404);
  const logs = await db.audit.findMany({ where: { targetId: replyId } });
  assert.equal(logs.length, 1);
  assert.equal(logs[0].actorId, admin.account.id);
  assert.equal(logs[0].reason, body.reason);
  assert.equal(logs[0].action, 'daily.reply.moderate');
  await remove(author, { postId, version: 2 }, 409);
  await remove(admin, { postId }, 403);
  await remove(owner, { postId, intent: 'moderate', reason: '责'.repeat(1000) });
  await detail(null, postId, 404);
  await replies(author, postId, {}, 404);
  await publish(friend, { postId, body: '已删除' }, 404);
  await like(reader, { postId }, true, 404);
  assert.equal((await feed(null, { q: '权限与版本' })).total, 0);
  assert.ok((await db.dailyPost.findUniqueOrThrow({ where: { id: postId } })).deletedAt);
  const own = await publish(admin, { body: '管理自己的分享' });
  await remove(admin, { postId: own.id, intent: 'moderate', reason: '本人下架' }, 403);
  await remove(admin, { postId: own.id });
});

test('纯图和回复授权仅限公开派生图，删除父回复连带下架子图，整帖删除使旧图和旧通知失效', async () => {
  const cover = await image(author);
  const attachment = await image(friend, 'daily-reply');
  const nestedPhoto = await image(reader, 'daily-reply');
  const siblingPhoto = await image(friend, 'daily-reply');
  await photo(cover, null, 'preview', 404);
  const { postId } = await publish(author, { body: '', images: [cover.preview] });
  const card = (await feed(null)).items.find((p) => p.id === postId);
  assert.equal(card.photos[0].url, cover.thumbnail);
  assert.equal((await detail(null, postId)).photos[0].url, cover.preview);
  const parent = await publish(friend, { postId, body: '', images: [attachment.preview] });
  const child = await publish(reader, {
    postId,
    parentId: parent.id,
    body: '被删除的原文片段',
    images: [nestedPhoto.preview]
  });
  const sibling = await publish(friend, { postId, body: '旁支保留', images: [siblingPhoto.preview] });
  const initial = await replies(null, postId);
  assert.deepEqual(
    initial.items.map((r) => r.photos[0].url),
    [attachment.preview, nestedPhoto.preview, siblingPhoto.preview]
  );
  for (const [file, uploader] of [
    [cover, author],
    [attachment, friend],
    [nestedPhoto, reader],
    [siblingPhoto, friend]
  ]) {
    await photo(file, null, 'thumbnail', 200);
    await photo(file, null, 'preview', 200);
    await photo(file, null, 'original', 404);
    await photo(file, admin, 'original', 404);
    await photo(file, uploader, 'original', 200);
  }
  const [receipt] = await notes(postId, { recipientId: author.account.id, replyId: child.id });
  const prior = await notice(author, receipt.id);
  assert.equal(prior.target, 'comment');
  assert.equal(prior.picture, nestedPhoto.thumbnail);
  assert.equal(prior.summary, '被删除的原文片段');
  const [photoOnlyNote] = await notes(postId, { replyId: parent.id });
  const photoOnly = await notice(author, photoOnlyNote.id);
  assert.equal(photoOnly.summary, '图片');
  assert.equal(photoOnly.picture, attachment.thumbnail);
  assert.equal(prior.replyId, child.id);
  const [siblingNote] = await notes(postId, { replyId: sibling.id });
  await remove(friend, { postId, replyId: parent.id });
  const remaining = await replies(null, postId, { locate: child.id });
  assert.equal(remaining.missing, true);
  assert.deepEqual(ids(remaining.items), [sibling.id]);
  assert.equal((await detail(null, postId)).replyCount, 1);
  const stale = await notice(author, receipt.id);
  assert.ok(!stale.target && !stale.subjectId && !stale.replyId);
  for (const text of [reader.account.name, nestedPhoto.id, '被删除的原文片段'])
    assert.ok(!JSON.stringify(stale).includes(text));
  for (const [file, uploader] of [
    [attachment, friend],
    [nestedPhoto, reader]
  ]) {
    await photo(file, null, 'preview', 404);
    await photo(file, uploader, 'original', 404);
  }
  await photo(siblingPhoto, null, 'preview', 200);
  await photo(cover, null, 'preview', 200);
  await remove(author, { postId });
  for (const [file, uploader] of [
    [cover, author],
    [siblingPhoto, friend]
  ]) {
    await photo(file, null, 'thumbnail', 404);
    await photo(file, uploader, 'original', 404);
  }
  assert.ok(!(await notice(author, siblingNote.id)).target);
  await publish(author, { images: [cover.preview], body: '' }, 404);
});

test('冒用他人图片、混用类型、同图重复均被拒，已有同图引用撤一处仍可读', async () => {
  const file = await image(reader);
  const input = { body: '未完成的图片引用', images: [file.preview] };
  await publish(friend, input, 403);
  await publish(reader, { ...input, images: [file.thumbnail, file.preview] }, 400);
  const root = await publish(reader, { body: '图片类型' });
  await publish(reader, { ...input, postId: root.id }, 403);
  assert.equal((await feed(null, { q: input.body })).total, 0);
  assert.equal((await replies(null, root.id)).total, 0);
  await photo(file, null, 'preview', 404);
  const first = await publish(reader, input),
    second = await publish(reader, input);
  await remove(reader, { postId: first.id });
  await photo(file, null, 'preview', 200);
  await remove(reader, { postId: second.id });
  await photo(file, reader, 'original', 404);
});

test('事务失败时正文、图片引用、提醒和请求回执全部回滚，重试只发布一次', async () => {
  const file = await image(friend);
  const body = {
    body: '回滚验证 @晚风',
    mentions: [author.account.id],
    images: [file.preview],
    requestId: randomUUID()
  };
  const path = 'daily/publish',
    api = endpoints[path];
  let observed = false;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        const { id } = await api.run(tx, ctx);
        const count = await tx.notification.count({
          where: { subjectId: id, recipientId: author.account.id }
        });
        observed =
          count === 1 && (await tx.mediaUse.count({ where: { mediaId: file.id, targetId: id } })) === 1;
        conflict();
      }
    }
  };
  await dataOf(await request(path, { cookie: friend.cookie, body, registry }), 409);
  assert.ok(observed);
  assert.equal((await feed(null, { q: '回滚验证' })).total, 0);
  assert.equal(await db.mediaUse.count({ where: { mediaId: file.id } }), 0);
  assert.equal(await db.requestReceipt.count({ where: { requestId: body.requestId } }), 0);
  await photo(file, null, 'preview', 404);
  const [first, retry] = await Promise.all([publish(friend, body), publish(friend, body)]);
  assert.deepEqual(first, retry);
  assert.equal((await notes(first.id)).length, 1);
  assert.equal((await feed(null, { q: '回滚验证' })).total, 1);
  await photo(file, null, 'preview', 200);
});
