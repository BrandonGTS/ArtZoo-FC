import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityConfirmation,
  activityDetail,
  activityDraft,
  activityEffect,
  activityWrite,
  publishActivity,
  registerActivity,
  scheduleOf
} from '../fixtures/astra-activities.mjs';
import { confirmSeries, seriesDraft } from '../fixtures/astra-series.mjs';

const path = 'activities/create';
let isolated, db, author, other, friend, admin, owner;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  author = await member(db);
  other = await member(db);
  friend = await member(db, { membership: 'FRIEND' });
  admin = await member(db, { role: 'ADMIN' });
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());
const get = async (actor, command, query, status = 200) =>
  dataOf(await request(command, { cookie: actor?.cookie, query }), status);
const post = (actor, command, body, registry) => request(command, { cookie: actor?.cookie, body, registry });
const write = async (actor, command, body, status = 200) => dataOf(await post(actor, command, body), status);
const source = (patch = {}) => ({
  title: '周末一起收坐骑',
  category: '坐骑收集',
  time: '周六晚',
  body: '约好时间，一起出发。',
  ...patch
});
const publish = (actor, patch) => write(actor, 'wishes/publish', source(patch));
const wish = (actor, id, status) => get(actor, 'wishes/detail', { id }, status);
const cards = (actor, id) => get(actor, 'wishes/cards', { ids: id });
const edit = (actor, item, patch = {}, status) =>
  write(actor, 'wishes/edit', source({ ...item, ...patch }), status);
const interest = (actor, id, interested = true, status) =>
  write(actor, 'wishes/interest', { id, interested }, status);
const remove = (actor, item, params = {}, status) =>
  write(actor, 'wishes/remove', { ...item, intent: 'delete', ...params }, status);
const notice = (actor, id, status) => get(actor, 'inbox/notice', { id }, status);
const link = (wishId) => db.wishActivity.findUnique({ where: { wishId } });
const related = (subjectId, recipientId) =>
  db.notification.findMany({ where: { source: 'wish-activity', subjectId, recipientId } });
const creation = (item, draft = activityDraft(), extra = {}) => ({
  wishId: item.id,
  wishVersion: item.version,
  draft,
  ...extra
});
const convert = (actor, item, draft, extra, status) =>
  write(actor, path, creation(item, draft, extra), status);
const current = (result) => ({ id: result.wishId, version: result.wishVersion });
// Seed records written by the retired publisher, independently of today's create endpoint.
async function historical(actor, item, draft) {
  const event = await publishActivity(actor, draft);
  await db.wishActivity.create({ data: { wishId: item.id, activityId: event.id } });
  const wish = await db.wish.update({
    where: { id: item.id },
    data: { version: { increment: 1 } }
  });
  await db.notification.create({
    data: {
      recipientId: friend.account.id,
      actorId: actor.account.id,
      eventKey: 'wish-activity:' + item.id,
      type: '心愿',
      source: 'wish-activity',
      subjectId: item.id
    }
  });
  return { ...event, wishId: item.id, wishVersion: wish.version };
}
const signups = (event) => db.registration.count({ where: { activityId: { in: event.ids } } });
const cancel = async (actor, id, extra = {}) => {
  const preview = await activityEffect(actor, id, 'cancel');
  return activityWrite(actor, 'cancel', { ...activityConfirmation(preview, 'cancel'), ...extra });
};

async function checkLink(item, expected) {
  const list = await get(null, 'wishes', { limit: 40 });
  const results = [
    list.items.find((x) => x.id === item.id),
    (await cards(friend, item.id)).items[0],
    await wish(null, item.id)
  ];
  for (const entry of results) {
    assert.equal(entry.version, item.version);
    if (expected) assert.deepEqual(entry.activity, expected);
    else assert.ok(!Object.hasOwn(entry, 'activity'));
  }
}

async function checkNotice(actor, item, event, canceled = false) {
  const entries = await related(item.id, actor.account.id);
  assert.equal(entries.length, 1);
  const entry = entries[0];
  assert.equal(entry.subjectId, item.id);
  assert.equal(entry.type, '心愿');
  const view = await notice(actor, entry.id);
  assert.equal(view.type, '心愿');
  assert.equal(view.target, 'activity');
  assert.equal(view.subjectId, event.id);
  assert.equal(JSON.stringify(view).includes('相关活动已取消'), canceled);
  return entry.id;
}

async function hidden(actor, noticeId, values) {
  const result = await notice(actor, noticeId);
  for (const key of ['target', 'subjectId', 'replyId', 'picture']) assert.ok(!result[key]);
  const body = JSON.stringify(result);
  for (const value of values) assert.ok(!body.includes(value));
}

test('普通发布与保存模板不关联心愿，不能带入现有活动编号或挪用原发布回执', async () => {
  const actor = await member(db);
  const item = await publish(actor);
  const draft = activityDraft(),
    requestId = randomUUID();
  await activityWrite(actor, 'template-save', { draft });
  assert.equal(await db.activity.count({ where: { creatorId: actor.account.id } }), 0);
  const normal = await publishActivity(actor, draft, { requestId });
  assert.deepEqual(Object.keys(normal).sort(), ['id', 'ids', 'scheduleVersion', 'startsAt']);
  assert.ok(!Object.hasOwn(await activityDetail(null, normal.id), 'wish'));
  await convert(actor, item, draft, { requestId }, 409);
  for (const body of [
    { draft, wishId: item.id },
    { draft, wishVersion: item.version },
    { draft, wishId: 'bad-id', wishVersion: item.version },
    { draft, wishId: item.id, wishVersion: '1' },
    creation(item, draft, { activityId: normal.id }),
    creation(item, draft, { id: normal.id }),
    creation(item, draft, { seriesId: randomUUID() }),
    creation(item, { ...draft, title: ' ' })
  ])
    await write(actor, path, body, 400);
  await convert(actor, { id: randomUUID(), version: 1 }, draft, {}, 400);
  assert.equal(await link(item.id), null);
  await checkLink(item);
  assert.equal(await db.activity.count({ where: { creatorId: actor.account.id } }), 1);
  assert.ok(!Object.hasOwn(await activityDetail(actor, normal.id), 'wish'));
});

test('旧表单对原作者和管理员也停用，换号、降权和已删除来源均不留活动', async () => {
  const actor = await member(db);
  const item = await publish(actor);
  const pending = creation(item, activityDraft(), { expectedViewer: actor.account.id });
  await write(null, path, pending, 401);
  await convert(friend, item, undefined, {}, 403);
  for (const person of [actor, other, admin, owner]) await convert(person, item, undefined, {}, 400);
  const mismatch = await write(other, path, pending, 409);
  assert.equal(mismatch.code, 'SESSION_CHANGED');
  const edited = await edit(actor, item, { title: '新心愿标题' });
  await write(actor, path, pending, 400);
  assert.equal(await link(item.id), null);
  await db.account.update({ where: { id: actor.account.id }, data: { membership: 'FRIEND' } });
  await convert(actor, edited, undefined, {}, 403);
  await checkLink(edited);
  const target = await publish(other);
  await remove(other, target);
  await convert(other, target, undefined, {}, 400);
  assert.equal(await link(target.id), null);
  assert.equal(await db.activity.count({ where: { creatorId: actor.account.id } }), 0);
});

test('同号和异号并发重试旧转换，均不得降级为普通活动、增版或通知', async () => {
  const actor = await member(db);
  const item = await publish(actor);
  const requestId = randomUUID();
  const draft = seriesDraft({ periodCount: 3 });
  await interest(friend, item.id);
  await Promise.all(
    [requestId, requestId, randomUUID()].map((key) =>
      convert(actor, item, draft, { requestId: key, createAlbum: true }, 400)
    )
  );
  await checkLink(item);
  assert.equal(await link(item.id), null);
  assert.equal(await db.activity.count({ where: { creatorId: actor.account.id } }), 0);
  assert.equal(await db.album.count({ where: { creatorId: actor.account.id } }), 0);
  assert.equal(await db.requestReceipt.count({ where: { requestId } }), 0);
  assert.equal((await related(item.id, friend.account.id)).length, 0);
});

test('旧客户端的嵌套心愿参数不能导致意外建场，普通发布不受影响', async () => {
  const actor = await member(db);
  const item = await publish(actor);
  const draft = activityDraft();
  for (const extra of [{ wish: item }, { wishId: item.id }, { wishVersion: item.version }]) {
    await write(actor, path, { draft, ...extra }, 400);
    await write(actor, path, { draft: { ...draft, ...extra } }, 400);
    await write(actor, 'activities/template-save', { draft: { ...draft, ...extra } }, 400);
  }
  assert.equal(await db.activity.count({ where: { creatorId: actor.account.id } }), 0);
  const normal = await publishActivity(actor, draft);
  assert.equal((await activityDetail(actor, normal.id)).title, draft.title);
  await checkLink(item);
});

test('心愿和活动各自改名后关联及消息动态重读。活动取消仍保留链接，晚加入不再发送关联提醒', async () => {
  const item = await publish(author);
  await interest(friend, item.id);
  const original = activityDraft({
    kind: 'offline',
    title: '单独线下活动',
    location: '仅登录可见的集合点',
    meeting: '私有集合提示'
  });
  const event = await historical(author, item, original);
  const next = await edit(author, current(event), { title: '改名后的心愿' });
  const changed = await activityWrite(author, 'edit', {
    ...scheduleOf(event),
    draft: { ...original, title: '新活动名称' }
  });
  assert.equal(changed.scheduleVersion, event.scheduleVersion + 1);
  await checkLink(next, { id: event.id, title: '新活动名称', canceled: false });
  const view = await activityDetail(null, event.id);
  assert.deepEqual(view.wish, { id: item.id, title: '改名后的心愿' });
  assert.ok(!Object.hasOwn(view, 'location') && !Object.hasOwn(view, 'meetingInstructions'));
  const alert = await checkNotice(friend, item, event);
  const currentAlert = await notice(friend, alert);
  assert.match(currentAlert.summary, /改名后的心愿/);
  assert.match(currentAlert.summary, /新活动名称/);
  for (const value of [original.location, original.meeting])
    assert.ok(!JSON.stringify(currentAlert).includes(value));
  await cancel(author, event.id);
  assert.equal(await checkNotice(friend, item, event, true), alert);
  await interest(other, item.id);
  assert.equal((await related(item.id, other.account.id)).length, 0);
  await checkLink(next, { id: event.id, title: '新活动名称', canceled: true });
  const canceled = await activityDetail(null, event.id);
  assert.ok(canceled.canceled);
  assert.deepEqual(canceled.wish, view.wish);
  await convert(author, next, undefined, {}, 400);
  assert.equal((await link(item.id)).activityId, event.id);
  assert.equal(await signups(event), 0);
});

test('完成心愿解除双向展示，旧消息不再泄露来源，已发布活动与真实报名保留', async () => {
  const actor = await member(db);
  const wishTitle = '已完成的心愿示例',
    title = '仍在招募中的聚会';
  const item = await publish(actor, { title: wishTitle });
  await interest(friend, item.id);
  const event = await historical(actor, item, activityDraft({ title }));
  const noticeId = await checkNotice(friend, item, event);
  const initial = await registerActivity(friend, event, 1);
  const apiView = await activityDetail(null, event.id);
  assert.deepEqual(apiView.wish, { id: item.id, title: wishTitle });
  await remove(actor, item, {}, 409);
  const body = { requestId: randomUUID() };
  const done = await remove(actor, current(event), body);
  assert.deepEqual(await remove(actor, current(event), body), done);
  assert.ok((await link(item.id)).detachedAt);
  await wish(actor, item.id, 404);
  assert.deepEqual((await cards(null, item.id)).items, []);
  await convert(actor, current(event), undefined, {}, 400);
  await interest(other, item.id, true, 404);
  await hidden(friend, noticeId, [item.id, wishTitle, event.id, title, actor.account.name]);
  for (const viewer of [null, actor, friend, owner]) {
    const current = await activityDetail(viewer, event.id);
    assert.ok(!Object.hasOwn(current, 'wish'));
    assert.equal(current.title, title);
    assert.equal(current.registeredCount, 1);
    assert.equal(current.scheduleVersion, event.scheduleVersion);
    assert.ok(!current.canceled);
  }
  assert.equal((await activityDetail(friend, event.id)).registration.id, initial.registration.id);
  await registerActivity(other, event, 2);
  assert.equal((await activityDetail(actor, event.id)).registeredCount, 2);
});

test('长期关联首期，全部期次回链。超管移除心愿保留内部依据和整系名单，外部入口全部撤下', async () => {
  const actor = await member(db);
  const wishTitle = '长期的探索心愿',
    title = '独立长期活动';
  const item = await publish(actor, { title: wishTitle });
  await interest(friend, item.id);
  const event = await historical(actor, item, seriesDraft({ title, capacity: 2, periodCount: 3 }));
  assert.equal(event.id, event.ids[0]);
  assert.equal(event.ids.length, 3);
  assert.equal((await link(item.id)).activityId, event.id);
  await checkLink(current(event), { id: event.id, title, canceled: false });
  assert.equal(await signups(event), 0);
  const noticeId = await checkNotice(friend, item, event);
  for (const id of event.ids)
    assert.deepEqual((await activityDetail(null, id)).wish, { id: item.id, title: wishTitle });
  await registerActivity(friend, event, 1);
  await registerActivity(other, event, 2);
  await confirmSeries(actor, event);
  await cancel(actor, event.ids[1], { agreed: true });
  await checkLink(current(event), { id: event.id, title, canceled: false });
  assert.equal(await checkNotice(friend, item, event), noticeId);
  const before = await db.activity.findMany({
    where: { seriesId: event.seriesId },
    orderBy: { periodNumber: 'asc' }
  });
  const moderate = { intent: 'moderate', reason: '例行复核后移除' };
  await remove(admin, current(event), moderate, 403);
  await remove(owner, current(event), moderate);
  const relation = await link(item.id);
  assert.equal(relation.detachedAt, null);
  assert.equal(relation.activityId, event.id);
  assert.equal(
    await db.audit.count({
      where: { targetId: item.id, actorId: owner.account.id, reason: moderate.reason }
    }),
    1
  );
  await wish(owner, item.id, 404);
  await hidden(friend, noticeId, [item.id, wishTitle, event.id, title, actor.account.name]);
  const after = await db.activity.findMany({
    where: { seriesId: event.seriesId },
    orderBy: { periodNumber: 'asc' }
  });
  assert.deepEqual(after, before);
  for (const [i, id] of event.ids.entries()) {
    for (const viewer of [null, actor, friend, owner]) {
      const current = await activityDetail(viewer, id);
      assert.ok(!Object.hasOwn(current, 'wish'));
      assert.equal(current.period.number, i + 1);
      assert.equal(current.registeredCount, i === 1 ? 0 : 2);
      assert.equal(current.canceled, i === 1);
    }
  }
  assert.equal(await signups(event), 6);
});
