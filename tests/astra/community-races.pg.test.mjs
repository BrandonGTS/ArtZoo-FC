import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { readImage, upload } from '../../apps/web/server/astra/media/http.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { appOrigin, dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityDetail,
  activityDraft,
  publishActivity,
  registerActivity,
  registrationOf,
  scheduleOf
} from '../fixtures/astra-activities.mjs';
import { imageSample } from '../fixtures/astra-images.mjs';

const base = fileURLToPath(new URL('../../.local/astra', import.meta.url));
let isolated, db, workspace, author, parent, writer, mentioned, admin;
before(async () => {
  await mkdir(base, { recursive: true, mode: 0o700 });
  workspace = await mkdtemp(join(base, 'community-races-'));
  process.env.ASTRA_MEDIA_ROOT = workspace;
  process.env.ASTRA_MEDIA_TOTAL_BYTES = '10000000000';
  process.env.ASTRA_MEDIA_DAY_BYTES = '2000000000';
  isolated = await createAstraDatabase();
  db = isolated.db;
  author = await member(db, { name: '松风' });
  parent = await member(db, { name: '清露' });
  writer = await member(db, { name: '溪石', membership: 'FRIEND' });
  mentioned = await member(db, { name: '秋叶' });
  admin = await member(db, { name: '暮雨', role: 'ADMIN' });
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

const call = (actor, path, body) => ({ actor, path, body: { ...body, requestId: randomUUID() } });
const send = ({ actor, path, body }, registry) => request(path, { cookie: actor.cookie, body, registry });
const read = async (actor, path, query, status = 200) =>
  dataOf(await request(path, { cookie: actor?.cookie, query }), status);
const receipt = ({ body }) => db.requestReceipt.count({ where: { requestId: body.requestId } });

// 第一笔已真实写入但尚未提交。只在 PG 确认第二笔正在等这笔事务时放行，
// 不按 Promise 发起顺序推断谁持锁，也不在两个业务动作之间人为抢锁。
async function ordered(first, second, secondStatus, { rollback = false } = {}) {
  const a = endpoints[first.path],
    b = endpoints[second.path];
  const ready = Promise.withResolvers();
  let queued,
    blocked = false;
  const response = await send(first, {
    [first.path]: {
      ...a,
      async run(tx, ctx) {
        const result = await a.run(tx, ctx);
        queued = send(second, {
          [second.path]: {
            ...b,
            async run(other, context) {
              const [owner] = await other.$queryRaw`SELECT pg_backend_pid() AS pid`;
              ready.resolve(owner.pid);
              return b.run(other, context);
            }
          }
        });
        const pid = await Promise.race([ready.promise, queued.then(() => null)]);
        const deadline = Date.now() + 4000;
        while (pid && Date.now() < deadline) {
          const [wait] =
            await tx.$queryRaw`SELECT pg_backend_pid() = ANY(pg_blocking_pids(${pid}::integer)) AS waiting`;
          if (wait.waiting) {
            blocked = true;
            break;
          }
          await delay(10);
        }
        if (rollback) conflict('模拟删除已写入但尚未提交时中断');
        return result;
      }
    }
  });
  const later = await queued;
  const effect = await dataOf(response, rollback ? 409 : 200);
  assert.ok(blocked, '没有观察到后一个请求等待前一个业务事务');
  const after = await dataOf(later, secondStatus);
  assert.equal(await receipt(first), rollback ? 0 : 1);
  assert.equal(await receipt(second), secondStatus === 200 ? 1 : 0);
  return [effect, after];
}

async function attachment() {
  const input = new Request(appOrigin + '/api/astra/media?kind=daily-reply&ext=png', {
    method: 'POST',
    headers: {
      origin: appOrigin,
      cookie: writer.cookie,
      'content-type': 'application/octet-stream',
      'x-artzoo-request': '1',
      'x-astra-request-id': randomUUID(),
      'x-astra-viewer': writer.account.id
    },
    body: await imageSample()
  });
  return dataOf(await upload(input));
}
async function photo(file, variant, viewer, status) {
  const input = new Request(new URL(file[variant], appOrigin), {
    headers: viewer ? { cookie: viewer.cookie } : {}
  });
  const result = await readImage(input, { params: Promise.resolve({ id: file.id, variant }) });
  assert.equal(result.status, status);
  if (status === 200) assert.ok((await result.arrayBuffer()).byteLength > 0);
}
const publish = async (actor, body) => dataOf(await send(call(actor, 'daily/publish', body)));
const references = (file) => db.mediaUse.count({ where: { mediaId: file.id } });
const notes = (postId, actor = writer) =>
  db.notification.findMany({ where: { subjectId: postId, actorId: actor.account.id } });
const audits = (targetId) => db.audit.findMany({ where: { targetId } });
const ids = (values) => values.map((r) => r.id).sort();

async function dailyPair(whole) {
  const { postId } = await publish(author, { body: '并发验证主题' });
  const root = await publish(parent, { postId, body: '可单独删除的上级回复' });
  const sibling = await publish(parent, { postId, body: '不属于上级回复的旁支' });
  const file = await attachment();
  const targets = whole ? [author, mentioned] : [author, parent, mentioned];
  const child = call(writer, 'daily/publish', {
    postId,
    ...(!whole && { parentId: root.id }),
    body: '仅本条可见的并发内容 ' + [...targets, writer].map((r) => '@' + r.account.name).join(' '),
    mentions: [...targets, writer, mentioned].map((r) => r.account.id),
    images: [file.preview]
  });
  const remove = whole
    ? call(admin, 'daily/remove', { postId, version: 1, intent: 'moderate', reason: '测试整帖下架' })
    : call(parent, 'daily/remove', { postId, replyId: root.id, version: 1, intent: 'delete' });
  return { postId, root, sibling, file, targets, child, remove, targetId: whole ? postId : root.id };
}

async function gone(pair, whole, included) {
  const { postId, root, sibling, file, targetId, remove } = pair;
  const rows = await db.dailyReply.findMany({ where: { postId } });
  assert.equal(rows.length, included ? 3 : 2);
  const deleted = rows.filter((r) => r.deletedAt !== null);
  assert.equal(deleted.length, Number(included) + (whole ? 2 : 1));
  assert.ok(deleted.every((r) => r.version === 2));
  const before = await audits(targetId);
  assert.equal(before.length, 1);
  assert.equal(before[0].action, whole ? 'daily.post.moderate' : 'daily.reply.delete');
  assert.equal(before[0].after.removedReplies, deleted.length);
  assert.deepEqual(await dataOf(await send(remove)), { id: targetId });
  assert.equal((await audits(targetId)).length, 1);
  if (whole) {
    await read(null, 'daily/detail', { id: postId }, 404);
    await read(author, 'daily/replies', { id: postId }, 404);
  } else {
    const page = await read(null, 'daily/replies', { id: postId, locate: root.id });
    assert.equal(page.missing, true);
    assert.deepEqual(ids(page.items), [sibling.id]);
    assert.equal((await read(author, 'daily/detail', { id: postId })).replyCount, 1);
  }
  assert.equal(await references(file), 0);
  await photo(file, 'preview', null, 404);
  await photo(file, 'original', writer, included ? 404 : 200);
}

for (const whole of [false, true]) {
  const subject = whole ? '整帖下架' : '父回复删除';
  test(subject + '在先，等待中的图文回复被拒绝，不会多写回复、图片引用、提及或回执', async () => {
    const pair = await dailyPair(whole);
    const { postId, remove, child, file } = pair;
    const prior = await notes(postId, parent);
    await ordered(remove, child, 404);
    await dataOf(await send(child), 404);
    assert.equal(await receipt(child), 0);
    assert.deepEqual(await notes(postId), []);
    assert.deepEqual(ids(await notes(postId, parent)), ids(prior));
    await gone(pair, whole, false);

    // 被拒绝的提交没有消费暂存图片，仍能用于另一个有效回复。
    const fresh = await publish(author, { body: '独立的第二个主题' });
    await publish(writer, { postId: fresh.postId, images: [file.preview] });
    assert.equal(await references(file), 1);
    await photo(file, 'thumbnail', null, 200);
  });

  test('图文回复先提交，排队的' + subject + '包含新回复。消息保留但不能读到已删内容或附件', async () => {
    const pair = await dailyPair(whole);
    const { postId, remove, child, targets, file } = pair;
    const [result] = await ordered(child, remove, 200);
    assert.equal(result.postId, postId);
    assert.deepEqual(await dataOf(await send(child)), result);
    const sent = await notes(postId);
    assert.deepEqual(sent.map((n) => n.recipientId).sort(), targets.map((r) => r.account.id).sort());
    for (const actor of targets) {
      const note = sent.find((n) => n.recipientId === actor.account.id);
      assert.equal(note.source, actor === mentioned ? 'daily-mention' : 'daily-comment');
      assert.equal(note.replyId, result.id);
      const view = await read(actor, 'inbox/notice', { id: note.id });
      assert.ok(!view.target && !view.subjectId && !view.replyId && !view.picture);
      for (const hidden of [postId, result.id, file.id, writer.account.name, '仅本条可见的并发内容'])
        assert.ok(!JSON.stringify(view).includes(hidden));
    }
    await gone(pair, whole, true);
  });
}

test('删除处置写完后回滚，已排队的子回复按仍存活的父节点提交，之后只投递一次且图片可读', async () => {
  const pair = await dailyPair(false);
  const { postId, child, remove, file, root } = pair;
  const [, result] = await ordered(remove, child, 200, { rollback: true });
  assert.equal((await audits(root.id)).length, 0);
  const parentRow = await db.dailyReply.findUniqueOrThrow({ where: { id: root.id } });
  assert.equal(parentRow.deletedAt, null);
  assert.equal(parentRow.version, 1);
  const branch = await read(author, 'daily/replies', { id: postId, locate: result.id });
  assert.equal(branch.total, 3);
  assert.equal(branch.missing, false);
  assert.equal(await references(file), 1);
  await photo(file, 'preview', null, 200);
  assert.deepEqual(await dataOf(await send(child)), result);
  const sent = await notes(postId);
  assert.equal(sent.length, 3);
  const notice = sent.find((r) => r.recipientId === mentioned.account.id);
  const target = await read(mentioned, 'inbox/notice', { id: notice.id });
  assert.equal(target.target, 'comment');
  assert.equal(target.replyId, result.id);
  assert.equal(target.picture, file.thumbnail);
  await dataOf(await send(remove));
  await gone(pair, false, true);
});

const byId = (entry) => db.registration.findUniqueOrThrow({ where: { id: entry.id } });
const activity = (event) => db.activity.findUniqueOrThrow({ where: { id: event.id } });
const notices = (event) => db.notification.findMany({ where: { subjectId: event.id }, select: { id: true } });
const roster = (event) => db.registration.findMany({ where: { activityId: event.id, endedAt: null } });

// 主持人可编辑编制与职业要求。换位由已报名者本人提交。
async function moveAndEdit(shrink, memberFirst) {
  const draft = activityDraft({ kind: 'duty', composition: 'CUSTOM', customCapacity: 3 });
  const event = await publishActivity(author, draft);
  const first = await registerActivity(writer, event, 1, '骑士');
  const second = await registerActivity(parent, event, 2, '武士');
  const view = await activityDetail(writer, event.id);
  const destination = view.registrationSeats[2].id;
  const prior = await byId(first.registration),
    unrelated = await byId(second.registration);
  const old = await activity(event),
    originalMessages = await notices(event);
  const patch = shrink
    ? { customCapacity: 2 }
    : {
        seatRequirements: [{ kind: 'ANY' }, { kind: 'ANY' }, { kind: 'ROLE', role: 'HEALER' }]
      };
  const edit = call(author, 'activities/edit', { ...scheduleOf(event), draft: { ...draft, ...patch } });
  const pick = {
    ...scheduleOf(event),
    ...registrationOf(first.registration),
    seatId: destination,
    job: '战士'
  };
  const move = call(writer, 'activities/move', pick);
  const [winner, loser] = memberFirst ? [move, edit] : [edit, move];
  const [saved] = await ordered(winner, loser, 409);
  assert.deepEqual(await dataOf(await send(winner)), saved);
  await dataOf(await send(loser), 409);
  assert.equal(await receipt(loser), 0);
  const current = await activity(event),
    actual = await byId(first.registration);
  assert.equal(current.scheduleVersion, old.scheduleVersion + Number(!memberFirst));
  assert.equal(current.rosterVersion, old.rosterVersion + Number(memberFirst));
  assert.equal(current.capacity, shrink && !memberFirst ? 2 : 3);
  assert.equal(actual.registeredAt.getTime(), prior.registeredAt.getTime());
  assert.equal(actual.seatId, memberFirst ? destination : prior.seatId);
  assert.equal(actual.seatNumber, memberFirst ? 3 : 1);
  assert.equal(actual.job, memberFirst ? '战士' : '骑士');
  assert.equal(actual.version, prior.version + Number(memberFirst));
  assert.deepEqual(await byId(second.registration), unrelated);
  assert.deepEqual(ids(await roster(event)), ids([prior, unrelated]));
  assert.deepEqual(ids(await notices(event)), ids(originalMessages));
  const target = await db.seat.findUniqueOrThrow({ where: { id: destination } });
  if (memberFirst) {
    assert.equal(target.active, true);
    assert.deepEqual(target.requirement, { kind: 'ANY' });
    const former = await activityDetail(writer, event.id);
    assert.equal(former.registrationSeats[0].occupied, false);
    assert.equal(former.registrationSeats[2].occupied, true);
  } else {
    assert.equal(target.active, !shrink);
    if (!shrink) assert.deepEqual(target.requirement, { kind: 'ROLE', role: 'HEALER' });
    const fresh = { ...pick, scheduleVersion: current.scheduleVersion };
    await dataOf(await send(call(writer, 'activities/move', fresh)), 400);
    assert.deepEqual(await byId(first.registration), prior);
    if (!shrink) {
      const accepted = await dataOf(
        await send(call(writer, 'activities/move', { ...fresh, job: '白魔法师' }))
      );
      assert.equal(accepted.registration.seatNumber, 3);
      assert.equal(accepted.registration.id, first.registration.id);
    }
  }
}

for (const shrink of [true, false]) {
  const action = shrink ? '缩减名额' : '修改目标席位的职业要求';
  test('成员先换位，发起人排队' + action + '不能移除或覆盖新占用的席位', async () => {
    await moveAndEdit(shrink, true);
  });
  test('发起人先' + action + '，等待中的旧版换位不占位也不丢失原报名', async () => {
    await moveAndEdit(shrink, false);
  });
}
