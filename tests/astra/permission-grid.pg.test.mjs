import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { toBeijingPicker } from '@artzoo/domain';
import { readImage, upload } from '../../apps/web/server/astra/media/http.ts';
import { appOrigin, dataOf, makeAccount, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityDetail,
  activityDraft,
  activityTime,
  publishActivity,
  scheduleOf
} from '../fixtures/astra-activities.mjs';
import { imageSample } from '../fixtures/astra-images.mjs';
import { lotteryDraft } from '../fixtures/astra-lotteries.mjs';
import { clearBridge, mockBridge, synthetic } from '../fixtures/astra-qq.mjs';
import { base, day, lateWithdraw, minute, records, writeAt } from '../fixtures/astra-scores.mjs';

// 参与身份与职责分别取值。期望权限按附录二直接列出，独立于产品权限函数。
// 列依次为发活动/心愿和参加正式抽奖、建抽奖、一般管理、超管专属管理。
const grid = [
  ['游客', null, null, false, false, false, false],
  ['亲友', 'FRIEND', 'NONE', false, false, false, false],
  ['正式成员', 'MEMBER', 'NONE', true, true, false, false],
  ['亲友管理', 'FRIEND', 'ADMIN', false, true, true, false],
  ['成员管理', 'MEMBER', 'ADMIN', true, true, true, false],
  ['亲友超管', 'FRIEND', 'SUPER_ADMIN', false, true, true, true],
  ['成员超管', 'MEMBER', 'SUPER_ADMIN', true, true, true, true]
];
const root = fileURLToPath(new URL('../../.local/astra', import.meta.url));
const due = Math.floor(Date.now() / minute) * minute + 3 * day;
const albumDraft = (name, visibility = 'PUBLIC') => ({
  name,
  visibility,
  category: '摄影',
  description: '权限回归',
  uploadMode: 'creator',
  uploadsClosed: false
});
const wishDraft = (title) => ({ title, category: '探索冒险', time: '周末', body: '一起探索新地图。' });
const contactDraft = (n) => ({ message: '本地模拟留言' + n, qq: String(800000000000 + n) });
const reason = '已核对本次记录，按规定处理';
const people = [],
  letters = [];
let isolated, db, workspace, host, editor, activity, draw, post, wish, album, privatePhoto;

const read = async (actor, path, query, status = 200) =>
  dataOf(await request(path, { cookie: actor?.cookie, query }), status);
const save = async (actor, path, body) => dataOf(await request(path, { cookie: actor?.cookie, body }));
const byId = (table, id) => table.findUniqueOrThrow({ where: { id } });
const viewer = (actor) => (actor ? { expectedViewer: actor.account.id } : {});

async function sample(index) {
  return dataOf(
    await upload(
      new Request(appOrigin + '/api/astra/media?kind=album&ext=png', {
        method: 'POST',
        headers: {
          origin: appOrigin,
          cookie: host.cookie,
          'content-type': 'application/octet-stream',
          'x-artzoo-request': '1',
          'x-astra-request-id': randomUUID()
        },
        body: await imageSample('png', 64 + index, 80)
      })
    )
  );
}
async function withPhotos(draft, files) {
  const { id, version } = await save(host, 'albums/create', draft);
  return save(host, 'albums/upload', {
    id,
    version,
    photos: files.map((item, i) => ({ name: '照片' + i + '.png', url: item.preview }))
  });
}

before(async () => {
  await mkdir(root, { recursive: true, mode: 0o700 });
  workspace = await mkdtemp(join(root, 'grid-pg-'));
  process.env.ASTRA_MEDIA_ROOT = workspace;
  process.env.ASTRA_MEDIA_TOTAL_BYTES = '10000000000';
  process.env.ASTRA_MEDIA_DAY_BYTES = '2000000000';
  mockBridge();
  isolated = await createAstraDatabase();
  db = isolated.db;
  host = await member(db);
  editor = (await makeAccount(db)).account.id;
  for (const [, membership, role] of grid) people.push(role ? await member(db, { membership, role }) : null);
  post = await save(host, 'daily/publish', { body: '供各身份讨论的日常' });
  wish = await save(host, 'wishes/publish', wishDraft('供各身份浏览的心愿'));
  activity = await activityDetail(host, (await publishActivity(host, { capacity: 8 })).id);
  draw = await save(host, 'lotteries/create', { draft: lotteryDraft(due, { audience: 'MEMBER' }) });
  const photos = [];
  // 四名管理者各有一张可选照片和一封未处理留言。另留一个来源名额给游客测试。
  for (let i = 0; i < 4; i++) {
    photos.push(await sample(i));
    letters.push(await save(null, 'contacts', contactDraft(i)));
  }
  album = await withPhotos(albumDraft('公开摄影册'), photos);
  privatePhoto = await sample(4);
  await withPhotos(albumDraft('仅登录可看的影集', 'MEMBERS'), [privatePhoto]);
});
after(async () => {
  try {
    await isolated?.close();
  } finally {
    clearBridge();
    delete process.env.ASTRA_MEDIA_ROOT;
    delete process.env.ASTRA_MEDIA_TOTAL_BYTES;
    delete process.env.ASTRA_MEDIA_DAY_BYTES;
    if (workspace) {
      assert.equal(dirname(workspace), root);
      await rm(workspace, { recursive: true, force: true });
    }
  }
});

// 拒绝路径还要排除成功回执、通知和审计。限流计数是独立的正常行为。
const effects = () => Promise.all([db.requestReceipt.count(), db.notification.count(), db.audit.count()]);
async function write(actor, path, body, allowed, at) {
  const before = !allowed && (await effects());
  const response = await request(path, {
    cookie: actor?.cookie,
    body,
    registry: at === undefined ? undefined : activityTime(path, at)
  });
  const status = allowed ? 200 : actor ? 403 : 401;
  assert.equal(response.status, status, path);
  const data = await dataOf(response, status);
  if (allowed) return data;
  assert.equal(data.code, actor ? 'FORBIDDEN' : 'UNAUTHENTICATED', path);
  assert.deepEqual(await effects(), before, path);
}

async function create(actor, allowed, path, body, table, field) {
  const count = await table.count();
  const result = await write(actor, path, body, allowed);
  assert.equal(await table.count(), count + Number(allowed), path);
  if (!allowed) return;
  const row = await byId(table, result.id);
  if (field) assert.equal(row[field], actor.account.id, path);
  return row;
}

async function accessPhoto(actor, variant, status) {
  const response = await readImage(
    new Request(new URL(privatePhoto[variant], appOrigin), {
      headers: actor ? { cookie: actor.cookie } : {}
    }),
    { params: Promise.resolve({ id: privatePhoto.id, variant }) }
  );
  assert.equal(response.status, status, variant);
  if (response.ok) assert.ok((await response.arrayBuffer()).byteLength > 0);
}

async function overview(actor, membership, role) {
  const { user } = await read(actor, 'session');
  if (actor) {
    assert.equal(user.id, actor.account.id);
    assert.equal(user.role, role);
    assert.equal(user.membership, membership === 'MEMBER' ? '正式成员' : '其他亲友');
  } else assert.equal(user, null);
  assert.ok(Number.isInteger((await read(actor, 'announcement')).version));
  for (const [path, item] of [
    ['activities', activity],
    ['lotteries', draw],
    ['daily', post],
    ['wishes', wish],
    ['albums', album]
  ]) {
    const detail = await read(actor, path + '/detail', { id: item.id });
    assert.equal(detail.id, item.id, path);
  }
  for (const [path, query] of [
    ['members', { limit: 1 }],
    ['members/profile', { id: (actor ?? host).account.id }],
    ['inbox', { category: '全部', page: 1 }]
  ]) {
    const data = await read(actor, path, query, actor ? 200 : 401);
    if (!actor) assert.equal(data.code, 'UNAUTHENTICATED');
    else if (path === 'members') assert.equal(data.length, 1);
    else if (path === 'members/profile') assert.equal(data.id, actor.account.id);
    else {
      const where = { recipientId: actor.account.id, deletedAt: null };
      assert.equal(data.total, await db.notification.count({ where }));
      for (const row of data.rows)
        assert.equal((await byId(db.notification, row.id)).recipientId, actor.account.id);
    }
  }
  await accessPhoto(actor, 'preview', actor ? 200 : 404);
  await accessPhoto(actor, 'original', 404);
}

async function community(actor, index) {
  const signed = Boolean(actor);
  const body = '新的日常' + index;
  const entry = await create(actor, signed, 'daily/publish', { body }, db.dailyPost, 'authorId');
  if (signed) assert.equal(entry.body, body);
  const reply = await create(
    actor,
    signed,
    'daily/publish',
    { postId: post.id, body: '大家好' },
    db.dailyReply,
    'authorId'
  );
  if (signed) assert.equal(reply.postId, post.id);
  const name = '纪念册' + index;
  const collection = await create(actor, signed, 'albums/create', albumDraft(name), db.album, 'creatorId');
  if (signed) assert.equal(collection.name, name);
  const seatId = activity.registrationSeats[index].id;
  const booking = await write(actor, 'activities/register', { ...scheduleOf(activity), seatId }, signed);
  const rows = await db.registration.findMany({ where: { activityId: activity.id, seatId, endedAt: null } });
  assert.equal(rows.length, Number(signed));
  if (signed) {
    assert.equal(rows[0].id, booking.registration.id);
    assert.equal(rows[0].accountId, actor.account.id);
  }
  const draft = contactDraft(100 + index);
  const letter = await create(actor, !signed, 'contacts', draft, db.contact);
  if (!signed) assert.ok(letter.message === draft.message && !letter.processedAt);
}

async function participation(actor, index, memberOnly, mayPublish) {
  const title = '一起出发' + index;
  const event = await create(
    actor,
    memberOnly,
    'activities/create',
    { draft: activityDraft({ title }) },
    db.activity,
    'creatorId'
  );
  const saved = await create(actor, memberOnly, 'wishes/publish', wishDraft(title), db.wish, 'authorId');
  if (memberOnly) {
    assert.equal(event.title, title);
    assert.equal(saved.title, title);
  }
  const lottery = await create(
    actor,
    mayPublish,
    'lotteries/create',
    {
      ...viewer(actor),
      draft: lotteryDraft(due, { title })
    },
    db.lottery,
    'creatorId'
  );
  if (mayPublish) assert.equal(lottery.title, title);
  const where = { lotteryId: draw.id };
  const before = await db.lotteryEntry.count({ where });
  const result = await write(
    actor,
    'lotteries/join',
    { ...draw, ...viewer(actor), entryVersion: 0 },
    memberOnly
  );
  assert.equal(await db.lotteryEntry.count({ where }), before + Number(memberOnly));
  if (actor) {
    const row = await db.lotteryEntry.findFirst({ where: { ...where, accountId: actor.account.id } });
    if (memberOnly) assert.ok(row && !row.leftAt && row.version === result.entryVersion);
    else assert.equal(row, null);
  }
}

async function management(actor, index, staff) {
  const slot = Math.max(0, index - 3);
  const prior = await read(null, 'announcement');
  const count = await db.announcement.count();
  const text = '公告' + index;
  await write(actor, 'management/announcements/publish', { text, version: prior.version }, staff);
  const shown = await read(null, 'announcement');
  assert.equal(await db.announcement.count(), count + Number(staff));
  if (staff) {
    assert.equal(shown.version, prior.version + 1);
    assert.equal(shown.current.text, text);
    assert.equal((await byId(db.announcement, shown.current.id)).authorId, actor.account.id);
  } else assert.deepEqual(shown, prior);

  const board = await read(null, 'albums/featured');
  const photoId = album.photoIds[slot];
  await write(
    actor,
    'albums/feature',
    { version: board.version, albumId: album.id, photoId, action: 'add' },
    staff
  );
  const next = await read(null, 'albums/featured');
  if (staff) {
    assert.equal(next.version, board.version + 1);
    assert.equal(next.items.length, board.items.length + 1);
    assert.ok(next.items.some((item) => item.photoId === photoId));
    assert.equal(await db.featuredPhoto.count({ where: { photoId } }), 1);
  } else assert.deepEqual(next, board);

  const { id } = letters[slot];
  await write(actor, 'management/contacts/process', { id, version: 1 }, staff);
  const letter = await byId(db.contact, id);
  assert.equal(letter.processorId, staff ? actor.account.id : null);
  assert.equal(Boolean(letter.processedAt), staff);
  assert.equal(letter.version, staff ? 2 : 1);
}

async function appeals(actor, staff) {
  // 申请人、活动发起人均与待测者不同，防止由当事人回避规则代替职责判断。
  const applicant = await member(db);
  await lateWithdraw(host, applicant, base);
  const [record] = (await records(applicant, base)).items;
  assert.equal(record.kind, 'WITHDRAW');
  const item = await writeAt(
    applicant,
    'scores/appeal',
    {
      kind: 'PENALTY',
      id: record.id,
      version: record.version,
      reason: '临时断线，请复核'
    },
    base
  );
  await write(
    actor,
    'scores/decide',
    {
      ...item,
      approved: true,
      expectedPoints: 1,
      expectedNext: 0,
      reason
    },
    staff,
    base + 1
  );
  const stored = await byId(db.appeal, item.id);
  assert.equal(stored.status, staff ? 'APPROVED' : 'PENDING');
  assert.equal(stored.handlerId, staff ? actor.account.id : null);
  assert.equal(stored.version, item.version + Number(staff));
  assert.equal(Boolean((await byId(db.scoreEvent, record.id)).revokedAt), staff);
  assert.equal(
    await db.notification.count({
      where: {
        source: 'appeal-result',
        subjectId: item.id,
        recipientId: applicant.account.id
      }
    }),
    Number(staff)
  );
}

async function moderate(actor, staff, owner) {
  const daily = await save(host, 'daily/publish', { body: '待核对日常' });
  const book = await save(host, 'albums/create', albumDraft('待核对相册'));
  const item = await save(host, 'wishes/publish', wishDraft('待核对心愿'));
  const event = await save(host, 'lotteries/create', { draft: lotteryDraft(due) });
  const removal = { intent: 'moderate', reason };
  for (const [path, table, id, body, allow, action] of [
    [
      'daily/remove',
      db.dailyPost,
      daily.id,
      { postId: daily.id, version: 1, ...removal },
      staff,
      'daily.post.moderate'
    ],
    ['albums/remove', db.album, book.id, { ...book, ...removal }, staff, 'album.moderate'],
    ['wishes/remove', db.wish, item.id, { ...item, ...removal }, owner, 'wish.moderate'],
    [
      'lotteries/moderate',
      db.lottery,
      event.id,
      { ...event, ...viewer(actor), confirmed: true, reason },
      owner,
      'lottery.remove'
    ]
  ]) {
    const before = await byId(table, id);
    await write(actor, path, body, allow);
    const row = await byId(table, id);
    if (allow) {
      assert.ok(row.deletedAt ?? row.removedAt, path);
      assert.equal(
        await db.audit.count({ where: { actorId: actor.account.id, targetId: id, action, reason } }),
        1,
        path
      );
    } else assert.deepEqual(row, before, path);
  }
}

async function ownership(actor) {
  // 管理员可以走带原因的违规流程，仍不能冒充作者改稿或代发起人撤销。
  for (const [path, table, target, body] of [
    [
      'activities/edit',
      db.activity,
      activity,
      { ...scheduleOf(activity), draft: activityDraft({ title: '代改活动', capacity: 8 }) }
    ],
    ['daily/remove', db.dailyPost, post, { postId: post.id, version: 1, intent: 'delete' }],
    ['albums/edit', db.album, album, { id: album.id, version: album.version, ...albumDraft('代改相册') }],
    ['wishes/edit', db.wish, wish, { ...wish, ...wishDraft('代改心愿') }],
    ['lotteries/cancel', db.lottery, draw, { ...draw, ...viewer(actor), confirmed: true }]
  ]) {
    const before = await byId(table, target.id);
    await write(actor, path, body, false);
    assert.deepEqual(await byId(table, target.id), before, path);
  }
}

async function configuration(actor, label, owner) {
  const before = await byId(db.account, editor);
  const role = before.role === 'NONE' ? 'ADMIN' : 'NONE';
  await write(
    actor,
    'management/members/update',
    {
      id: editor,
      version: before.version,
      membership: '正式成员',
      role,
      disabled: false,
      reason
    },
    owner
  );
  const current = await byId(db.account, editor);
  assert.equal(current.role, owner ? role : before.role);
  assert.equal(current.version, before.version + Number(owner));
  assert.ok(!current.disabledAt && current.membership === before.membership);
  const invitation = await create(
    actor,
    owner,
    'management/invitations/create',
    {
      membership: '其他亲友',
      mode: '单次使用',
      expires: toBeijingPicker(Date.now() + day)
    },
    db.invitation,
    'authorId'
  );
  if (owner) assert.ok(invitation.single && invitation.membership === 'FRIEND' && invitation.uses === 0);
  const name = '模拟群' + label;
  const group = await create(
    actor,
    owner,
    'management/groups/create',
    {
      ...viewer(actor),
      name,
      groupOpenId: synthetic()
    },
    db.qqGroup
  );
  if (owner) assert.ok(group.name === name && !group.enabled && !group.notify);
}

for (const [index, [label, membership, role, memberOnly, mayPublish, staff, owner]] of grid.entries()) {
  test(label + ' · 会话、六处公开内容、名册、本人消息与资料、成员册图片', () =>
    overview(people[index], membership, role)
  );
  test(label + ' · 日常、回复、建相册、普通报名和游客留言', () => community(people[index], index));
  test(label + ' · 发活动与心愿、建抽奖与参加仅正式成员抽奖', () =>
    participation(people[index], index, memberOnly, mayPublish)
  );
  test(label + ' · 发布公告、设置精选与处理留言', () => management(people[index], index, staff));
  test(label + ' · 裁决他人申诉与撤销原记点', () => appeals(people[index], staff));
  test(label + ' · 违规处理他人日常、相册、心愿和抽奖', () => moderate(people[index], staff, owner));
  test(label + ' · 禁止以作者或发起人身份处置他人内容', () => ownership(people[index]));
  test(label + ' · 成员职责变更、创建邀请和登记模拟 QQ 群', () => configuration(people[index], label, owner));
}
