import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { toBeijingPicker } from '@artzoo/domain';
import { fileURLToPath } from 'node:url';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { readImage, upload } from '../../apps/web/server/astra/media/http.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { appOrigin, dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityConfirmation,
  activityDetail,
  activityDraft,
  activityEffect,
  activityTime,
  activityWrite,
  publishActivity,
  registerActivity
} from '../fixtures/astra-activities.mjs';
import { confirmSeries, seriesDraft } from '../fixtures/astra-series.mjs';
import { imageSample } from '../fixtures/astra-images.mjs';

const base = fileURLToPath(new URL('../../.local/astra', import.meta.url));
let isolated, db, workspace, author, friend, other, admin, owner;
before(async () => {
  await mkdir(base, { recursive: true, mode: 0o700 });
  workspace = await mkdtemp(join(base, 'activity-albums-pg-'));
  process.env.ASTRA_MEDIA_ROOT = workspace;
  process.env.ASTRA_MEDIA_TOTAL_BYTES = '10000000000';
  process.env.ASTRA_MEDIA_DAY_BYTES = '2000000000';
  isolated = await createAstraDatabase();
  db = isolated.db;
  author = await member(db);
  friend = await member(db, { membership: 'FRIEND' });
  other = await member(db);
  admin = await member(db, { role: 'ADMIN' });
  owner = await member(db, { role: 'SUPER_ADMIN' });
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

async function image(user, kind = 'album') {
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

async function access(file, user, preview, original) {
  for (const variant of ['thumbnail', 'preview', 'original']) {
    const response = await readImage(
      new Request(new URL(file[variant], appOrigin), {
        headers: user ? { cookie: user.cookie } : {}
      }),
      { params: Promise.resolve({ id: file.id, variant }) }
    );
    assert.equal(response.status, variant === 'original' ? original : preview);
    assert.match(response.headers.get('cache-control'), /no-store/);
    if (response.ok) assert.ok((await response.arrayBuffer()).byteLength > 0);
  }
}

const day = 86400000;
const get = async (actor, path, query = {}, status = 200) =>
  dataOf(await request(path, { cookie: actor?.cookie, query }), status);
const send = (actor, path, body, registry) => request(path, { cookie: actor?.cookie, body, registry });
const write = async (actor, path, body, status = 200, registry) =>
  dataOf(await send(actor, path, body, registry), status);
const detail = (actor, id, status) => get(actor, 'albums/detail', { id }, status);
const photos = (actor, id, status) => get(actor, 'albums/photos', { id }, status);
const linkable = (actor, status) => get(actor, 'albums/linkable', {}, status);
const linked = (id) => db.album.findUnique({ where: { activityId: id } });
const ids = (items) => items.map((item) => item.id);
const identity = ({ id, version }) => ({ id, version });
const draft = (activityId, patch = {}) => ({
  activityId,
  category: '活动',
  uploadMode: 'activity',
  name: '共同纪念册',
  description: '活动分享',
  visibility: 'MEMBERS',
  uploadsClosed: false,
  ...patch
});
const create = (actor, activityId, patch = {}, status) =>
  write(actor, 'albums/create', draft(activityId, patch), status);
const edit = (actor, album, patch = {}, status) =>
  write(
    actor,
    'albums/edit',
    {
      ...identity(album),
      ...draft(album.activityId, {
        name: album.name,
        description: album.description,
        category: album.category,
        visibility: album.visibility,
        uploadsClosed: album.uploadsClosed,
        ...patch
      })
    },
    status
  );
const uploadBody = (actor, album, file, extra = {}) => ({
  ...identity(album),
  photos: [{ name: '珍贵瞬间.png', url: file.preview }],
  expectedViewer: actor?.account.id,
  ...extra
});
const attach = (actor, album, file, status, extra = {}) =>
  write(actor, 'albums/upload', uploadBody(actor, album, file, extra), status);
const auto = (actor, patch = {}, extra = {}, status) =>
  write(actor, 'activities/create', { draft: activityDraft(patch), createAlbum: true, ...extra }, status);
const withdraw = async (actor, id) =>
  activityWrite(
    actor,
    'withdraw',
    activityConfirmation(await activityEffect(actor, id, 'withdraw'), 'withdraw')
  );
const cancel = async (actor, id, extra = {}) =>
  activityWrite(actor, 'cancel', {
    ...activityConfirmation(await activityEffect(actor, id, 'cancel'), 'cancel'),
    ...extra
  });

test('默认发布及模板不建相册，勾选后同号并发只创建一本。完整标题自动命名并保留 107 字上限', async () => {
  const actor = await member(db);
  const fields = activityDraft({ title: '游'.repeat(99) + '🌟' });
  await activityWrite(actor, 'template-save', { draft: fields });
  const normal = await publishActivity(actor, fields);
  assert.ok(!Object.hasOwn(normal, 'albumId'));
  assert.equal(await linked(normal.id), null);
  assert.ok(!Object.hasOwn(await activityDetail(actor, normal.id), 'album'));
  const plain = await auto(actor, fields, { createAlbum: false });
  assert.ok(!Object.hasOwn(plain, 'albumId'));
  assert.equal(await db.album.count({ where: { creatorId: actor.account.id } }), 0);
  await auto(actor, fields, { createAlbum: 'true' }, 400);
  const requestId = randomUUID();
  const [event, replay] = await Promise.all([
    auto(actor, fields, { requestId }),
    auto(actor, fields, { requestId })
  ]);
  assert.deepEqual(replay, event);
  const name = '活动关联 - ' + fields.title;
  assert.equal(Array.from(name).length, 107);
  const album = await detail(actor, event.albumId);
  assert.equal((await linked(event.id)).id, album.id);
  assert.equal(album.creatorId, actor.account.id);
  assert.equal(album.activityId, event.id);
  assert.equal(album.activityTitle, fields.title);
  assert.equal(album.activityStartsAt, event.startsAt);
  assert.equal(album.name, name);
  assert.equal(album.visibility, 'MEMBERS');
  assert.equal(album.category, '活动');
  assert.equal(album.uploadMode, 'activity');
  assert.ok(album.canEdit && !album.canUpload);
  assert.equal(album.count, 0);
  assert.equal(await db.album.count({ where: { creatorId: actor.account.id } }), 1);
  assert.deepEqual((await activityDetail(friend, event.id)).album, { id: album.id, name });
  assert.ok(!Object.hasOwn(await activityDetail(null, event.id), 'album'));
  await detail(null, album.id, 404);
  assert.ok(!(await get(null, 'albums')).items.some((x) => x.id === album.id));
  const listed = (await get(friend, 'albums')).items.find((x) => x.id === album.id);
  assert.equal(listed.activityId, event.id);
  assert.equal(listed.activityTitle, fields.title);
  await edit(actor, album, { name: '一'.repeat(101) }, 400);
  await edit(actor, album, { name: '活动关联 - ' + '甲'.repeat(100) }, 400);
  const publicVersion = await edit(actor, album, { visibility: 'PUBLIC' });
  assert.equal(publicVersion.version, album.version + 1);
  assert.deepEqual((await activityDetail(null, event.id)).album, { id: album.id, name });
  const live = await detail(actor, album.id);
  await edit(actor, live, { name: '改名的相册', description: '新的记录' });
  assert.deepEqual((await activityDetail(null, event.id)).album, { id: album.id, name: '改名的相册' });
  await create(actor, normal.id, { name: '活动关联 - ' + '甲'.repeat(100) }, 400);
  const another = await create(actor, normal.id, { name: undefined });
  assert.equal((await detail(actor, another.id)).name, name);
  const detached = draft(undefined, { category: '摄影', uploadMode: 'community', name });
  await write(actor, 'albums/create', detached, 400);
});

test('候选列表按时间倒序，只含自己发起且未取消、从未绑册的场次。代建、越权关联和降亲友后均拒绝', async () => {
  const actor = await member(db);
  const title = '同名活动';
  const game = await publishActivity(actor, { title, startsAt: toBeijingPicker(Date.now() + 5 * day) });
  const meeting = await publishActivity(actor, {
    title,
    kind: 'offline',
    startsAt: toBeijingPicker(Date.now() + 4 * day)
  });
  const already = await auto(actor, { title });
  const stopped = await publishActivity(actor, { title });
  await cancel(actor, stopped.id);
  await linkable(null, 401);
  assert.deepEqual(await linkable(friend), { items: [] });
  const items = (await linkable(actor)).items;
  assert.deepEqual(ids(items), [game.id, meeting.id]);
  assert.deepEqual(
    items.map((x) => x.scene),
    ['GAME', 'OFFLINE']
  );
  assert.equal(items[0].startsAt, game.startsAt);
  assert.equal(items[0].title, title);
  assert.equal(items[1].startsAt, meeting.startsAt);
  assert.ok(items.every((x) => !Object.hasOwn(x, 'location') && !Object.hasOwn(x, 'meetingInstructions')));
  for (const user of [other, admin, owner]) {
    assert.ok(!(await linkable(user)).items.some((row) => row.id === game.id));
    await create(user, game.id, {}, 403);
  }
  await create(null, game.id, {}, 401);
  await create(friend, game.id, {}, 403);
  await create(actor, randomUUID(), {}, 404);
  await create(actor, '无效编号', {}, 400);
  await create(actor, stopped.id, {}, 409);
  await create(actor, already.id, {}, 409);
  await create(actor, game.id, { category: '线下' }, 400);
  await create(actor, meeting.id, { category: '活动' }, 400);
  const outdoor = await create(actor, meeting.id, { category: '线下' });
  assert.equal((await detail(actor, outdoor.id)).category, '线下');
  await db.account.update({ where: { id: actor.account.id }, data: { membership: 'FRIEND' } });
  assert.deepEqual(await linkable(actor), { items: [] });
  await create(actor, game.id, {}, 403);
  assert.equal(await linked(game.id), null);
});

test('同一场并发建册只有一个成功。建成后不得改绑、改分类或放宽上传权，删册后该场仍不能再建', async () => {
  const game = await publishActivity(author);
  const another = await publishActivity(author);
  const outcomes = await Promise.all(
    ['相册一', '相册二'].map((name) => send(author, 'albums/create', draft(game.id, { name })))
  );
  assert.deepEqual(outcomes.map((x) => x.status).sort(), [200, 409]);
  const { id } = await dataOf(outcomes.find((x) => x.status === 200));
  const album = await detail(author, id);
  assert.equal(album.activityId, game.id);
  assert.equal(await db.album.count({ where: { activityId: game.id } }), 1);
  await create(author, game.id, {}, 409);
  await edit(author, album, { activityId: another.id }, 403);
  await edit(author, album, { category: '线下' }, 403);
  await edit(author, album, { uploadMode: 'community' }, 403);
  await edit(author, album, { uploadMode: 'creator', activityId: undefined }, 403);
  await edit(other, album, {}, 403);
  assert.equal((await detail(author, id)).version, album.version);
  const regular = await create(author, undefined, { uploadMode: 'community', category: '摄影' });
  await write(author, 'albums/edit', { ...regular, ...draft(another.id) }, 403);
  assert.equal(await linked(another.id), null);
  await write(author, 'albums/remove', { ...identity(album), intent: 'delete' });
  await detail(author, id, 404);
  assert.ok(!Object.hasOwn(await activityDetail(author, game.id), 'album'));
  assert.ok(!(await linkable(author)).items.some((row) => row.id === game.id));
  assert.ok((await linked(game.id)).deletedAt);
  await create(author, game.id, {}, 409);
  const input = draft(another.id, { requestId: randomUUID() });
  const [first, repeated] = await Promise.all([
    write(author, 'albums/create', input),
    write(author, 'albums/create', input)
  ]);
  assert.deepEqual(first, repeated);
  assert.equal((await linked(another.id)).id, first.id);
});

test('按即时有效报名授权，组织者和管理人员也不例外。退出、暂停和取消不影响已公开照片的原有读权限', async () => {
  const actor = await member(db);
  const event = await auto(actor);
  const album = await detail(actor, event.albumId);
  for (const user of [actor, admin, owner, other]) {
    assert.ok(!(await detail(user, album.id)).canUpload);
    const file = await image(user);
    await attach(user, album, file, 403);
    assert.equal(await db.mediaUse.count({ where: { mediaId: file.id } }), 0);
  }
  const part = await image(friend);
  await attach(null, album, part, 401);
  await attach(friend, album, part, 403);
  await registerActivity(friend, event, 1);
  assert.ok((await detail(friend, album.id)).canUpload);
  await attach(friend, album, part, 409, { expectedViewer: other.account.id });
  const requestId = randomUUID();
  const submitted = await attach(friend, album, part, 200, { requestId });
  assert.deepEqual(await attach(friend, album, part, 200, { requestId }), submitted);
  assert.equal((await photos(friend, album.id)).total, 1);
  await access(part, null, 404, 404);
  await access(part, actor, 200, 404);
  await access(part, friend, 200, 200);
  await access(part, owner, 200, 404);

  const pending = await image(friend);
  await attach(friend, album, pending, 409);
  const current = await detail(actor, album.id);
  await edit(actor, current, { visibility: 'PUBLIC', uploadsClosed: true });
  const paused = await detail(friend, album.id);
  assert.ok(!paused.canUpload);
  await attach(friend, paused, pending, 403);
  await access(part, null, 200, 404);
  const open = await edit(actor, paused, { uploadsClosed: false });
  assert.ok((await detail(friend, album.id)).canUpload);
  await withdraw(friend, event.id);
  assert.ok(!(await detail(friend, album.id)).canUpload);
  await attach(friend, open, pending, 403);
  await attach(friend, album, pending, 403);
  await access(part, null, 200, 404);
  await access(part, friend, 200, 200);
  assert.equal((await detail(actor, album.id)).version, open.version);
  await registerActivity(friend, event, 1);
  await attach(friend, open, pending);
  await registerActivity(actor, event, 2);
  const mine = await image(actor);
  const before = await detail(actor, album.id);
  assert.ok(before.canUpload);
  const third = await attach(actor, before, mine);
  await cancel(actor, event.id);
  for (const user of [actor, friend]) {
    assert.ok(!(await detail(user, album.id)).canUpload);
    await attach(user, third, await image(user), 403);
  }
  assert.equal((await photos(null, album.id)).total, 3);
  assert.equal((await activityDetail(null, event.id)).album.id, album.id);
  for (const file of [part, pending]) {
    await access(file, null, 200, 404);
    await access(file, friend, 200, 200);
    await access(file, actor, 200, 404);
  }
  await access(mine, actor, 200, 200);
  await access(mine, friend, 200, 404);
});

test('换号或停用使旧上传页失效，素材不被错误归入其他人的相册', async () => {
  const uploader = await member(db, { membership: 'FRIEND' });
  const event = await auto(author);
  await registerActivity(uploader, event, 1);
  await registerActivity(other, event, 2);
  const album = await detail(uploader, event.albumId);
  const pending = await image(uploader);
  const otherFile = await image(other);
  const requestId = randomUUID();
  await attach(other, album, otherFile, 409, { requestId, expectedViewer: uploader.account.id });
  await attach(other, album, pending, 403);
  await db.account.update({ where: { id: uploader.account.id }, data: { disabledAt: new Date() } });
  await attach(uploader, album, pending, 401);
  assert.equal(await db.mediaUse.count({ where: { mediaId: pending.id } }), 0);
  assert.equal((await photos(other, album.id)).total, 0);
  assert.equal((await detail(other, album.id)).version, album.version);
  await attach(other, album, otherFile);
});

test('活动结束仍可关联和上传，无需签到。未参与的登录者可看相册但不能上传', async () => {
  const actor = await member(db);
  const old = Date.now() - 4 * day;
  const event = await publishActivity(
    actor,
    {
      kind: 'offline',
      title: '已经结束的线下活动',
      location: '内部地址',
      meeting: '集合安排',
      startsAt: toBeijingPicker(old + day)
    },
    { registry: activityTime('activities/create', old) }
  );
  await registerActivity(friend, event, undefined, undefined, { at: old + 60000 });
  const choices = await linkable(actor);
  assert.deepEqual(ids(choices.items), [event.id]);
  assert.equal(choices.items[0].scene, 'OFFLINE');
  const item = await create(actor, event.id, { category: '线下' });
  const album = await detail(friend, item.id);
  assert.ok(album.canUpload);
  assert.equal(album.category, '线下');
  assert.equal(album.activityId, event.id);
  assert.ok(!(await detail(actor, item.id)).canUpload);
  assert.ok(!(await detail(other, item.id)).canUpload);
  const file = await image(friend);
  await attach(friend, album, file);
  await access(file, other, 200, 404);
  await access(file, friend, 200, 200);
  await access(file, null, 404, 404);
  await edit(actor, await detail(actor, item.id), { visibility: 'PUBLIC' });
  const view = await detail(null, item.id);
  assert.equal(view.activityTitle, '已经结束的线下活动');
  assert.ok(!JSON.stringify(view).includes('内部地址') && !JSON.stringify(view).includes('集合安排'));
  assert.equal((await activityDetail(null, event.id)).album.id, item.id);
});

test('系列勾选只给首期建册，其他期须按各自名单判断。取消某期只撤该期上传权', async () => {
  const actor = await member(db);
  const event = await auto(actor, seriesDraft({ capacity: 1, periodCount: 3, title: '同名多期' }));
  const [first, second, third] = event.ids;
  const firstAlbum = await detail(actor, event.albumId);
  assert.equal(firstAlbum.activityId, first);
  assert.equal(firstAlbum.periodNumber, 1);
  assert.equal((await activityDetail(friend, first)).album.id, firstAlbum.id);
  for (const id of [second, third]) {
    assert.equal(await linked(id), null);
    assert.ok(!Object.hasOwn(await activityDetail(actor, id), 'album'));
  }
  const choices = (await linkable(actor)).items;
  assert.deepEqual(ids(choices), [third, second]);
  assert.deepEqual(
    choices.map((x) => x.periodNumber),
    [3, 2]
  );
  assert.ok(choices.every((x) => x.title === '同名多期'));
  const secondAlbum = await create(actor, second, { name: '第二期相册' });
  const secondView = await detail(actor, secondAlbum.id);
  assert.equal(secondView.periodNumber, 2);
  assert.equal(secondView.activityId, second);
  await registerActivity(friend, event, 1);
  const firstImage = await image(friend),
    secondImage = await image(friend);
  await attach(friend, firstAlbum, firstImage);
  assert.ok(!(await detail(friend, secondAlbum.id)).canUpload);
  await attach(friend, secondAlbum, secondImage, 403);
  await confirmSeries(actor, event);
  assert.ok((await detail(friend, secondAlbum.id)).canUpload);
  const uploaded = await attach(friend, secondAlbum, secondImage);
  await cancel(actor, second, { agreed: true });
  const pending = await image(friend);
  await attach(friend, uploaded, pending, 403);
  assert.ok(!(await detail(friend, secondAlbum.id)).canUpload);
  const firstView = await detail(friend, firstAlbum.id);
  assert.ok(firstView.canUpload);
  await attach(friend, firstView, pending);
  assert.equal((await photos(friend, secondAlbum.id)).total, 1);
  assert.equal((await photos(friend, firstAlbum.id)).total, 2);
  await access(secondImage, friend, 200, 200);
  await access(secondImage, actor, 200, 404);
  await access(secondImage, null, 404, 404);
  assert.deepEqual(ids((await linkable(actor)).items), [third]);
});

test('报名者用旧页上传已在排队，活动取消先提交时被拒绝。锁前暂存的真实图片不会公开或挂入相册', async () => {
  const event = await auto(author);
  await registerActivity(friend, event, 1);
  const album = await detail(friend, event.albumId);
  const imagePart = await image(friend);
  assert.ok(album.canUpload);
  const input = uploadBody(friend, album, imagePart, { requestId: randomUUID() });
  const pending = Promise.withResolvers();
  const cancelPath = 'activities/cancel',
    uploadPath = 'albums/upload';
  const cancelApi = endpoints[cancelPath],
    uploadApi = endpoints[uploadPath];
  const confirmation = activityConfirmation(await activityEffect(author, event.id, 'cancel'), 'cancel');
  let operation,
    waiting = false;
  // 让真实取消事务暂停在提交前，检查另一个会话确实在等待这笔事务。
  const uploads = {
    [uploadPath]: {
      ...uploadApi,
      async run(tx, ctx) {
        const [connection] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        pending.resolve(connection.pid);
        return uploadApi.run(tx, ctx);
      }
    }
  };
  const hold = {
    [cancelPath]: {
      ...cancelApi,
      async run(tx, ctx) {
        const saved = await cancelApi.run(tx, ctx);
        operation = send(friend, uploadPath, input, uploads);
        const pid = await Promise.race([pending.promise, operation.then(() => null)]);
        if (pid) {
          const timeout = Date.now() + 4000;
          do {
            const [status] =
              await tx.$queryRaw`SELECT pg_backend_pid() = ANY(pg_blocking_pids(${pid}::integer)) AS waiting`;
            if (status.waiting) {
              waiting = true;
              break;
            }
            await delay(10);
          } while (Date.now() < timeout);
        }
        return saved;
      }
    }
  };
  try {
    await write(author, cancelPath, confirmation, 200, hold);
  } finally {
    if (operation) await operation;
  }
  assert.ok(waiting, '未观察到上传请求等待取消事务');
  await dataOf(await operation, 403);
  assert.equal(await db.requestReceipt.count({ where: { requestId: input.requestId } }), 0);
  assert.equal(await db.mediaUse.count({ where: { mediaId: imagePart.id } }), 0);
  assert.equal((await photos(friend, album.id)).total, 0);
  assert.equal((await detail(friend, album.id)).version, album.version);
  await access(imagePart, null, 404, 404);
  await access(imagePart, author, 404, 404);
});

test('旧心愿参数不能建册。普通系列与相册仍同事务，失败回滚，同号重试只建首期相册', async () => {
  const actor = await member(db);
  const source = await write(actor, 'wishes/publish', {
    title: '新年约定',
    time: '周六晚上',
    body: '一起探索。',
    category: '探索冒险'
  });
  await write(friend, 'wishes/interest', { id: source.id, interested: true });
  const requestId = randomUUID();
  const input = {
    draft: seriesDraft({ title: '新年聚会', periodCount: 3 }),
    createAlbum: true,
    expectedViewer: actor.account.id,
    requestId
  };
  const path = 'activities/create',
    api = endpoints[path];
  const notification = { source: 'wish-activity', subjectId: source.id, recipientId: friend.account.id };
  await write(actor, path, { ...input, wishId: source.id, wishVersion: source.version }, 400);
  assert.equal(await db.album.count({ where: { creatorId: actor.account.id } }), 0);
  assert.equal(await db.activity.count({ where: { creatorId: actor.account.id } }), 0);
  let staged = false;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        const output = await api.run(tx, ctx);
        const album = await tx.album.findUniqueOrThrow({ where: { id: output.albumId } });
        const activities = await tx.activity.count({ where: { seriesId: output.seriesId } });
        const notices = await tx.notification.count({ where: notification });
        staged = album.activityId === output.id && activities === 3 && notices === 0;
        conflict();
      }
    }
  };
  await write(actor, path, input, 409, registry);
  assert.ok(staged);
  assert.equal(await db.album.count({ where: { creatorId: actor.account.id } }), 0);
  assert.equal(await db.activity.count({ where: { creatorId: actor.account.id } }), 0);
  assert.equal(await db.wishActivity.count({ where: { wishId: source.id } }), 0);
  assert.equal((await db.wish.findUniqueOrThrow({ where: { id: source.id } })).version, source.version);
  assert.equal(await db.notification.count({ where: notification }), 0);
  assert.equal(await db.requestReceipt.count({ where: { requestId } }), 0);
  const [event, again] = await Promise.all([write(actor, path, input), write(actor, path, input)]);
  assert.deepEqual(again, event);
  assert.equal(event.wishVersion, undefined);
  assert.equal(event.wishId, undefined);
  assert.equal(await db.album.count({ where: { creatorId: actor.account.id } }), 1);
  assert.equal((await linked(event.id)).id, event.albumId);
  assert.equal((await detail(actor, event.albumId)).name, '活动关联 - 新年聚会');
  assert.equal(await db.notification.count({ where: notification }), 0);
  assert.equal(await db.registration.count({ where: { activityId: { in: event.ids } } }), 0);
  assert.ok(!(await detail(friend, event.albumId)).canUpload);
  for (const [i, id] of event.ids.entries()) {
    const view = await activityDetail(friend, id);
    assert.equal(view.wish, undefined);
    if (i === 0) assert.equal(view.album.id, event.albumId);
    else assert.ok(!Object.hasOwn(view, 'album'));
  }
});

test('同名同刻 101 个候选按编号稳定翻页，最后一场可以独立建册', async () => {
  const actor = await member(db);
  const startsAt = new Date(Date.now() + 2 * day);
  const data = Array.from({ length: 101 }, () => ({
    id: randomUUID(),
    creatorId: actor.account.id,
    title: '同名相约',
    kind: 'offline',
    address: '内部地址',
    startsAt,
    registrationClosesAt: startsAt,
    endsAt: new Date(startsAt.getTime() + 3600000),
    agenda: [{ minutesAfterStart: 0, description: '集合' }],
    requirements: '准时'
  }));
  await db.activity.createMany({ data });
  const expected = ids(data).sort().reverse();
  const first = await linkable(actor);
  assert.equal(first.items.length, 100);
  assert.equal(first.next, expected[99]);
  const rest = await get(actor, 'albums/linkable', { cursor: first.next });
  assert.ok(!rest.next);
  assert.deepEqual(ids([...first.items, ...rest.items]), expected);
  const last = rest.items[0];
  const album = await create(actor, last.id, { category: '线下', name: '' });
  assert.equal((await detail(actor, album.id)).activityId, last.id);
  const after = await linkable(actor);
  assert.deepEqual(ids(after.items), expected.slice(0, 100));
  assert.ok(!after.next);
  await get(actor, 'albums/linkable', { cursor: 'invalid' }, 400);
});
