import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { preview, apply, updatePath } from '../fixtures/astra-lifecycle.mjs';
import {
  base,
  day,
  lotteryDraft,
  createLottery,
  drawDetail,
  mine,
  join,
  leave,
  cancel,
  moderate,
  getAt,
  writeAt
} from '../fixtures/astra-lotteries.mjs';
let isolated, db, owner, creator, admin, friend;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  creator = await member(db);
  admin = await member(db, { role: 'ADMIN', membership: 'FRIEND' });
  friend = await member(db, { membership: 'FRIEND' });
});
after(async () => isolated?.close());

const due = base + day;
const publish = (patch = {}, actor = creator) => createLottery(actor, lotteryDraft(due, patch));
const row = (event) => db.lottery.findUniqueOrThrow({ where: { id: event.id } });
const booking = (actor, event) =>
  db.lotteryEntry.findUnique({
    where: { lotteryId_accountId: { accountId: actor.account.id, lotteryId: event.id } }
  });
const notifications = (event) =>
  db.notification.findMany({ where: { subjectId: event.id, source: 'lottery-canceled' } });
const demote = (user, at) =>
  writeAt(
    owner,
    updatePath,
    {
      id: user.account.id,
      version: user.account.version,
      disabled: false,
      role: 'NONE',
      membership: '其他亲友',
      reason: '变更参与身份'
    },
    at
  );
function publicOnly(view, secret, participant) {
  for (const key of [
    'mine',
    'isCreator',
    'canModerate',
    'claim',
    'entries',
    'participants',
    'registration',
    'publicationId',
    'signature',
    'creatorId'
  ])
    assert.ok(!Object.hasOwn(view, key), '公共卡片包含非公开字段 ' + key);
  const raw = JSON.stringify(view);
  assert.ok(
    !raw.includes(secret) && !raw.includes(participant.account.name) && !raw.includes(participant.account.id)
  );
  assert.equal(view.result, null);
}

test('公共卡片与私有报名状态分离，游客无法查看本人接口，发起人和超管也不取得名单或领取说明', async () => {
  const claim = '领取说明不可提前公开';
  const event = await publish({ claim });
  await join(friend, event, base + 1);
  for (const actor of [null, friend, creator, owner, admin]) {
    const view = await drawDetail(actor, event, base + 2);
    publicOnly(view, claim, friend);
    assert.equal(view.creator.id, actor ? creator.account.id : '');
    assert.equal(view.creator.displayName, creator.account.name);
    if (actor) {
      const privateRow = await mine(actor, event, base + 2);
      assert.equal(privateRow.isCreator, actor === creator);
      assert.equal(privateRow.canModerate, actor === owner);
      assert.equal(privateRow.entryVersion, actor === friend ? 1 : 0);
      assert.equal(privateRow.mine.gameNickname, actor.account.name);
      assert.equal(privateRow.mine.state, actor === friend ? 'ACTIVE' : 'NONE');
      assert.equal(privateRow.mine.prize, null);
      assert.ok(!Object.hasOwn(privateRow, 'claim') && !JSON.stringify(privateRow).includes(claim));
    }
  }
  await getAt(null, 'lotteries/mine', { ids: event.id }, base, 401);
  assert.deepEqual(await getAt(friend, 'lotteries/mine', {}, base + 2), { pending: 0, items: [] });
  const other = { expectedViewer: owner.account.id };
  await getAt(friend, 'lotteries/mine', { ...other, ids: event.id }, base + 2, 409);
  await writeAt(friend, 'lotteries/leave', { ...event, ...other, entryVersion: 1 }, base + 2, 409);
  assert.equal((await booking(friend, event)).leftAt, null);
  const invalid = { id: randomUUID() };
  assert.equal(await mine(friend, invalid, base), undefined);
  await drawDetail(null, invalid, base, 404);
  await drawDetail(friend, { id: 'bad' }, base, 400);
});

test('普通场主动参加、退出和再参加分别校验报名版本，个人变化不会污染场次版本或他人的资格', async () => {
  const event = await publish();
  await join(null, event, base, 0, 401);
  await leave(null, event, base, 0, 401);
  await leave(friend, event, base, 0, 409);
  await join(friend, { ...event, revision: 2 }, base, 0, 409);
  await join(friend, event, base, 1, 409);
  assert.equal(await booking(friend, event), null);
  const first = await join(friend, event, base + 1);
  assert.deepEqual(first, { ...event, entryVersion: 1, state: 'ACTIVE' });
  await join(friend, event, base + 1, 1, 409);
  await leave(friend, event, base + 1, 0, 409);
  const active = await mine(friend, event, base + 1);
  assert.equal(active.mine.source, 'MANUAL');
  assert.equal(active.mine.joinedAt, new Date(base + 1).toISOString());
  assert.equal(active.mine.eligible, true);
  const removed = await leave(friend, event, base + 2);
  assert.deepEqual(removed, { ...event, entryVersion: 2, state: 'WITHDRAWN' });
  await leave(friend, event, base + 3, 2, 409);
  assert.equal((await booking(friend, event)).leftAt.getTime(), base + 2);
  await join(friend, event, base + 3, 1, 409);
  const rejoined = await join(friend, event, base + 4, 2);
  assert.deepEqual(rejoined, { ...event, entryVersion: 3, state: 'ACTIVE' });
  const saved = await booking(friend, event);
  assert.equal(saved.leftAt, null);
  assert.equal(saved.joinedAt.getTime(), base + 4);
  assert.equal(saved.version, 3);
  await join(creator, event, base + 5);
  await join(admin, event, base + 6);
  assert.equal((await row(event)).revision, 1);
  assert.equal(await db.lotteryEntry.count({ where: { lotteryId: event.id } }), 3);
  assert.equal((await mine(friend, event, base + 6)).entryVersion, 3);
});

test('仅正式成员场不因亲友具有管理职务或是发起人而破例。降为亲友后可退出，不能重新参加', async () => {
  const relativeOwner = await member(db, { membership: 'FRIEND', role: 'SUPER_ADMIN' });
  const event = await publish({ audience: 'MEMBER' }, admin);
  for (const actor of [friend, admin, relativeOwner]) {
    assert.equal((await mine(actor, event, base)).mine.eligible, false);
    await join(actor, event, base, 0, 403);
    assert.equal(await booking(actor, event), null);
  }
  const actor = await member(db);
  await join(owner, event, base);
  await join(actor, event, base);
  await demote(actor, base + 1);
  assert.equal((await mine(actor, event, base + 1)).mine.eligible, false);
  await leave(actor, event, base + 2);
  await join(actor, event, base + 3, 2, 403);
  assert.equal((await booking(actor, event)).leftAt.getTime(), base + 2);
});

test('预定时刻前一毫秒仍可参与、退出或取消，整点及之后全部拒绝，到期未开的公共结果仍为空', async () => {
  const event = await publish();
  await join(friend, event, due - 1);
  await join(admin, event, due - 1);
  await leave(admin, event, due - 1);
  for (const at of [due, due + 1]) {
    await join(creator, event, at, 0, 409);
    await join(admin, event, at, 2, 409);
    await leave(friend, event, at, 1, 409);
    await cancel(creator, event, at, { status: 409 });
  }
  const data = await drawDetail(null, event, due + 1);
  assert.equal(data.result, null);
  assert.equal(data.state, 'OPEN');
  assert.equal((await booking(friend, event)).leftAt, null);
  assert.equal(await booking(creator, event), null);
  const last = await publish();
  await cancel(creator, last, due - 1);
  assert.equal((await row(last)).canceledAt.getTime(), due - 1);
});

test('取消需发起人确认，只向当前有效参与者发送一份提醒。已退出、降级和停用者均排除', async () => {
  const event = await publish({ audience: 'MEMBER' });
  const one = await member(db),
    gone = await member(db),
    demoted = await member(db),
    disabled = await member(db);
  for (const actor of [one, gone, demoted, disabled]) await join(actor, event, base + 1);
  await leave(gone, event, base + 2);
  await demote(demoted, base + 2);
  await apply(owner, await preview(owner, disabled, base + 2), base + 2);
  for (const actor of [null, one, admin, owner])
    await cancel(actor, event, base + 2, { status: actor ? 403 : 401 });
  await writeAt(creator, 'lotteries/cancel', { ...event }, base + 2, 400);
  await writeAt(creator, 'lotteries/cancel', { ...event, confirmed: false }, base + 2, 400);
  await cancel(creator, { ...event, revision: 2 }, base + 2, { status: 409 });
  assert.deepEqual(await notifications(event), []);
  const requestId = randomUUID();
  const result = await cancel(creator, event, base + 3, { requestId });
  assert.deepEqual(result, { id: event.id, revision: 2 });
  assert.deepEqual(await cancel(creator, event, base + 4, { requestId }), result);
  await cancel(creator, result, base + 4, { status: 409 });
  await leave(one, result, base + 4, 1, 409);
  await join(gone, result, base + 4, 2, 409);
  const notices = await notifications(event);
  assert.deepEqual(
    notices.map((item) => item.recipientId),
    [one.account.id]
  );
  assert.equal(notices[0].type, '抽奖');
  const message = await getAt(one, 'inbox/notice', { id: notices[0].id }, base + 4);
  assert.equal(message.target, 'lottery');
  assert.equal(message.subjectId, event.id);
  await getAt(gone, 'inbox/notice', { id: notices[0].id }, base + 4, 404);
  const view = await drawDetail(null, event, base + 4);
  assert.equal(view.state, 'CANCELLED');
  assert.equal(view.revision, 2);
  assert.equal(view.result, null);
});

test('治理仅限超管处理他人，须确认并说明原因。操作保留记录、隐藏公共与个人入口且不发送违规信息', async () => {
  const event = await publish();
  await join(friend, event, base);
  await moderate(owner, await publish({}, owner), base + 1, { status: 403 });
  for (const actor of [null, creator, admin, friend])
    await moderate(actor, event, base + 1, { status: actor ? 403 : 401 });
  for (const patch of [
    { confirmed: false },
    { confirmed: undefined },
    { reason: '' },
    { reason: '   ' },
    { reason: '因'.repeat(1001) }
  ]) {
    await writeAt(
      owner,
      'lotteries/moderate',
      { ...event, reason: '不合规', confirmed: true, ...patch },
      base + 1,
      400
    );
  }
  await moderate(owner, { ...event, revision: 2 }, base + 1, { status: 409 });
  assert.equal((await row(event)).removedAt, null);
  const existing = await db.notification.count({ where: { subjectId: event.id } });
  const requestId = randomUUID();
  const result = await moderate(owner, event, base + 2, { requestId });
  assert.deepEqual(result, { id: event.id, revision: 2 });
  assert.deepEqual(await moderate(owner, event, base + 3, { requestId }), result);
  assert.equal((await row(event)).removedAt.getTime(), base + 2);
  assert.equal(await db.notification.count({ where: { subjectId: event.id } }), existing);
  assert.equal(await db.audit.count({ where: { actorId: owner.account.id, targetId: event.id } }), 1);
  for (const viewer of [null, friend, creator, owner]) await drawDetail(viewer, event, base + 3, 404);
  assert.equal(await mine(friend, event, base + 3), undefined);
  await join(creator, result, base + 3, 0, 404);
  await leave(friend, result, base + 3, 1, 404);
  const canceled = await publish();
  const prior = await cancel(creator, canceled, base + 4);
  const hidden = await moderate(owner, prior, base + 5);
  assert.equal(hidden.revision, 3);
  await drawDetail(null, canceled, base + 6, 404);
});
