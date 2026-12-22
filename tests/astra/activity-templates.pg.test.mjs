import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DUTY_CATALOG_DATA, fromBeijingPicker, toBeijingParts } from '@artzoo/domain';
import { applyActivityTemplate } from '../../apps/web/app/preview/activities/preview-activity-draft.ts';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { readImage, upload } from '../../apps/web/server/astra/media/http.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { appOrigin, dataOf, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  activityDetail as detail,
  activityDraft as draft,
  publishActivity as create,
  registerActivity as register
} from '../fixtures/astra-activities.mjs';
import { imageSample } from '../fixtures/astra-images.mjs';

const base = fileURLToPath(new URL('../../.local/astra', import.meta.url));
const day = toBeijingParts(Date.now()).year + 2 + '-08-15';
const savePath = 'activities/template-save';
const removePath = 'activities/template-remove';
let isolated, db, workspace, author, other, friend, admin, owner;

before(async () => {
  await mkdir(base, { recursive: true, mode: 0o700 });
  workspace = await mkdtemp(join(base, 'activity-templates-pg-'));
  process.env.ASTRA_MEDIA_ROOT = workspace;
  process.env.ASTRA_MEDIA_TOTAL_BYTES = '10000000000';
  process.env.ASTRA_MEDIA_DAY_BYTES = '2000000000';
  isolated = await createAstraDatabase();
  db = isolated.db;
  author = await member(db);
  other = await member(db);
  friend = await member(db, { membership: 'FRIEND' });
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

const send = (actor, path, body, registry) => request(path, { cookie: actor?.cookie, body, registry });
const write = async (actor, path, body, status = 200, registry) =>
  dataOf(await send(actor, path, body, registry), status);
const list = async (actor, status = 200) =>
  dataOf(await request('activities/templates', { cookie: actor?.cookie }), status);
const find = async (actor, id) => (await list(actor)).items.find((item) => item.id === id);
const save = (actor, patch = {}, extra = {}, status = 200) =>
  write(actor, savePath, { draft: draft(patch), ...extra }, status);
const remove = (actor, item, status = 200) => write(actor, removePath, item, status);
const edit = (actor, event, patch, status = 200, requestId = randomUUID(), registry) =>
  write(
    actor,
    'activities/edit',
    {
      id: event.id,
      scheduleVersion: event.scheduleVersion,
      draft: draft(patch),
      requestId
    },
    status,
    registry
  );
const refs = (part) => db.mediaUse.findMany({ where: { mediaId: part.id } });
const ownActivities = (actor) => db.activity.count({ where: { creatorId: actor.account.id } });

async function image(user, kind = 'activity') {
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

test('副本集合说明在私人模板、发布和编辑间独立，登录后可读，访客和公开月历不可见', async () => {
  const host = await member(db);
  const fields = {
    kind: 'duty',
    meeting: '  城西传送点二层  ',
    location: '不应保留的线下地址',
    startsAt: day + 'T19:30'
  };
  const saved = await save(host, fields);
  const { template } = await find(host, saved.id);
  assert.equal(template.meeting, fields.meeting.trim());
  assert.equal(template.location, '');
  assert.equal(await find(other, saved.id), undefined);
  const restored = applyActivityTemplate(template, day);
  const event = await create(host, restored);
  const full = await detail(friend, event.id);
  assert.equal(full.meetingInstructions, template.meeting);
  assert.equal(full.location, restored.customDuty);
  assert.equal((await db.activity.findUniqueOrThrow({ where: { id: event.id } })).address, null);
  const calendar = await dataOf(await request('activities', { query: { from: day, to: day } }));
  const entry = calendar.items.find((item) => item.id === event.id);
  assert.ok(entry);
  for (const item of [entry, await detail(null, event.id)]) {
    assert.ok(!Object.hasOwn(item, 'meetingInstructions'));
    assert.ok(!JSON.stringify(item).includes(template.meeting));
  }
  await edit(other, event, { ...restored, meeting: '不能代改' }, 403);
  const excess = '🌙'.repeat(2001);
  await save(host, { ...fields, meeting: excess }, {}, 400);
  await edit(host, event, { ...restored, meeting: excess }, 400);
  const changed = await edit(host, event, { ...restored, meeting: '🌙'.repeat(2000) });
  assert.equal((await detail(friend, event.id)).meetingInstructions, '🌙'.repeat(2000));
  assert.equal((await find(host, saved.id)).template.meeting, template.meeting);
  const cleared = await edit(host, changed, { ...restored, meeting: '' });
  assert.equal((await detail(host, event.id)).meetingInstructions, '');
  // Older duty rows have a NULL note. Their editors must start with an empty string.
  await db.activity.update({ where: { id: event.id }, data: { meeting: null } });
  assert.equal((await detail(host, event.id)).meetingInstructions, '');
  assert.ok(!Object.hasOwn(await detail(null, event.id), 'meetingInstructions'));
  await register(friend, await detail(friend, event.id), 1, '骑士');
  const noNote = await edit(host, cleared, { ...restored, title: '副本改名', meeting: '' });
  const alerts = () => db.notification.count({ where: { subjectId: event.id, source: 'activity-updated' } });
  assert.equal(await alerts(), 0);
  await edit(host, noNote, { ...restored, title: '副本改名', meeting: '新集合点' });
  assert.equal(await alerts(), 1);
  const social = await create(host, { kind: 'social', meeting: template.meeting });
  assert.ok(!Object.hasOwn(await detail(friend, social.id), 'meetingInstructions'));
  assert.equal((await db.activity.findUniqueOrThrow({ where: { id: social.id } })).meeting, null);
});

test('私人模板与活动隔离，过期时间按北京时分套用新日期，改稿和活动编辑互不覆盖', async () => {
  const source = {
    kind: 'offline',
    title: '八月约定',
    location: '模板内测试地点',
    meeting: '集合后统一出发',
    startsAt: '2020-02-29T00:15',
    duration: 105,
    unlimited: true,
    capacity: null,
    registrationLeadMinutes: 45,
    agenda: [
      { id: 'a', minutesAfterStart: 0, description: '集合' },
      { id: 'b', minutesAfterStart: 45, description: '开始游览' }
    ],
    requirements: '提前到场',
    activityId: randomUUID(),
    registrations: [{ id: randomUUID() }]
  };
  const saved = await save(author, source);
  assert.equal(saved.version, 1);
  assert.equal(await ownActivities(author), 0);
  const item = await find(author, saved.id);
  const { template } = item;
  assert.equal(template.kind, 'offline');
  assert.equal(template.time, '00:15');
  assert.equal(template.seriesEndOffset, null);
  assert.equal(template.registrationLeadMinutes, 45);
  assert.equal(template.location, source.location);
  assert.equal(template.meeting, source.meeting);
  assert.equal(template.unlimited, true);
  assert.equal(template.capacity, null);
  assert.equal(template.duration, source.duration);
  assert.equal(new Set(template.agenda.map((s) => s.id)).size, 2);
  assert.ok(template.agenda.every((step) => typeof step.id === 'string' && step.id));
  assert.deepEqual(
    template.agenda.map((s) => s.minutesAfterStart),
    [0, 45]
  );
  for (const key of [
    'id',
    'creatorId',
    'ownerId',
    'startsAt',
    'seriesEndDate',
    'activityId',
    'registrations',
    'registrationSeats',
    'registeredCount'
  ])
    assert.ok(!Object.hasOwn(template, key));
  const chosen = applyActivityTemplate(template, day);
  assert.equal(chosen.startsAt, day + 'T00:15');
  assert.equal(chosen.seriesEndDate, null);
  const event = await create(author, chosen);
  assert.notEqual(saved.id, event.id);
  assert.equal(await ownActivities(author), 1);
  const live = await detail(friend, event.id);
  assert.equal(live.registrationClosesAt, day.slice(0, 8) + '14T15:30:00.000Z');
  assert.equal(live.startsAt, fromBeijingPicker(chosen.startsAt).toISOString());
  assert.deepEqual(
    live.agenda.map((s) => s.minutesAfterStart),
    [0, 45]
  );
  assert.equal(live.location, source.location);
  assert.equal(live.meetingInstructions, source.meeting);
  await edit(author, event, { ...chosen, title: '活动单独改名' });
  assert.deepEqual(await find(author, saved.id), item);
  const newer = await save(author, { ...source, title: '只改模板' }, saved);
  assert.equal(newer.version, 2);
  assert.equal((await detail(null, event.id)).title, '活动单独改名');
  await remove(author, newer);
  assert.equal((await detail(friend, event.id)).location, source.location);
  assert.equal((await list(author)).items.length, 0);
});

test('空时间允许保存，实际发布仍需选时间。席位参数完整保留，失效副本可读但只能重选后发布', async () => {
  const fields = {
    kind: 'duty',
    title: '轻锐练习',
    startsAt: null,
    seatRequirements: [
      { kind: 'ANY' },
      { kind: 'JOB', job: '白魔法师' },
      { kind: 'ROLE', role: 'DAMAGE' },
      { kind: 'JOB', job: '龙骑士' }
    ]
  };
  const blank = await save(author, fields);
  const item = await find(author, blank.id);
  assert.ok(!Object.hasOwn(item.template, 'time'));
  assert.deepEqual(item.template.seatRequirements, fields.seatRequirements);
  const pending = applyActivityTemplate(item.template, day);
  assert.equal(pending.startsAt, null);
  await create(author, pending, { status: 400 });
  const event = await create(author, { ...pending, startsAt: day + 'T19:00' });
  assert.deepEqual(
    (await detail(author, event.id)).registrationSeats.map((s) => s.requirement),
    fields.seatRequirements
  );

  const current = DUTY_CATALOG_DATA.find((d) => d.enabled && d.partyComposition === 'LIGHT');
  const choice = { ...fields, dutyType: current.type, dutyId: current.id, startsAt: day + 'T19:00' };
  const stored = await save(author, choice);
  const saved = await find(author, stored.id);
  assert.equal(saved.template.dutyId, current.id);
  await db.activityTemplate.update({
    where: { id: stored.id },
    data: { template: { ...saved.template, dutyId: 'retired-duty' } }
  });
  const missing = await find(author, stored.id);
  assert.equal(missing.template.dutyId, 'retired-duty');
  const stale = applyActivityTemplate(missing.template, day);
  await create(author, stale, { status: 400 });
  await save(author, stale, stored, 400);
  assert.deepEqual(await find(author, stored.id), missing);
  const renewed = await save(author, { ...stale, dutyId: current.id }, stored);
  const corrected = await find(author, renewed.id);
  const result = await create(author, applyActivityTemplate(corrected.template, day));
  assert.equal((await detail(friend, result.id)).dutyId, current.id);
  assert.deepEqual(
    (await list(author)).items.map((x) => x.id),
    [renewed.id, blank.id]
  );
});

test('模板仅正式成员本人可读写，降为亲友后仍能删除原有模板，管理员不得代改删', async () => {
  await list(null, 401);
  await list(friend, 403);
  await save(null, {}, {}, 401);
  await save(friend, {}, {}, 403);
  const creator = await member(db);
  const template = await save(creator, { title: '其他人不应看见的模板' });
  for (const actor of [other, admin, owner]) {
    assert.deepEqual(await list(actor), { items: [] });
    await save(actor, { title: '跨账号修改' }, template, 404);
    await remove(actor, template, 404);
  }
  await remove(null, template, 401);
  await remove(friend, template, 404);
  await remove(creator, { ...template, id: randomUUID() }, 404);
  assert.equal((await find(creator, template.id)).version, 1);
  await db.account.update({ where: { id: creator.account.id }, data: { membership: 'FRIEND' } });
  await list(creator, 403);
  await save(creator, { title: '原作者降权后修改' }, template, 403);
  assert.deepEqual(await remove(creator, template), { id: template.id });
  assert.equal(await db.activityTemplate.count({ where: { ownerId: creator.account.id } }), 0);
});

test('模板并发编辑、旧版本和重复回执，参数错误不半写', async () => {
  const creator = await member(db);
  const body = { draft: draft({ startsAt: null }), requestId: randomUUID() };
  const [original, duplicate] = await Promise.all([
    write(creator, savePath, body),
    write(creator, savePath, body)
  ]);
  assert.deepEqual(duplicate, original);
  assert.equal((await list(creator)).items.length, 1);
  await write(creator, savePath, { ...body, draft: { ...body.draft, title: '更换内容' } }, 409);
  for (const patch of [
    { title: ' ' },
    { duration: 0 },
    { agenda: [] },
    { requirements: '' },
    { startsAt: '2027-02-30T18:30' },
    { kind: 'offline', location: '' },
    { kind: 'duty', seatRequirements: [{ kind: 'JOB', job: '无效职业' }] }
  ])
    await save(creator, patch, original, 400);
  const before = await find(creator, original.id);
  assert.equal(before.version, 1);
  const drafts = ['修改甲', '修改乙'].map((title) => draft({ title, startsAt: null }));
  const attempts = await Promise.all(drafts.map((draft) => send(creator, savePath, { ...original, draft })));
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  const i = attempts.findIndex((r) => r.status === 200);
  const changed = await dataOf(attempts[i]);
  assert.equal(changed.version, 2);
  assert.equal((await find(creator, original.id)).template.title, drafts[i].title);
  await save(creator, {}, original, 409);
  await remove(creator, original, 409);
  const deletion = { ...changed, requestId: randomUUID() };
  const removed = await remove(creator, deletion);
  assert.deepEqual(await remove(creator, deletion), removed);
  await remove(creator, changed, 404);
  await save(creator, {}, changed, 404);
  assert.equal(await ownActivities(creator), 0);
});

test('每人最多 20 份，最后一个名额并发不越限。满额仍可覆盖，删后释放名额', async () => {
  const creator = await member(db);
  const rows = [];
  for (let i = 1; i <= 19; i++) rows.push(await save(creator, { title: '模板' + i }));
  const race = await Promise.all(
    [20, 21].map((index) => send(creator, savePath, { draft: draft({ title: '模板' + index }) }))
  );
  assert.deepEqual(race.map((x) => x.status).sort(), [200, 409]);
  await save(creator, { title: '超额' }, {}, 409);
  assert.equal((await list(creator)).items.length, 20);
  const updated = await save(creator, { title: '最近更新' }, rows[0]);
  const current = await list(creator);
  assert.equal(current.items[0].id, updated.id);
  assert.equal(current.items[0].version, 2);
  assert.equal(current.items[0].template.title, '最近更新');
  assert.equal(current.items.length, 20);
  await remove(creator, updated);
  await save(creator, { title: '补回一份' });
  assert.equal((await list(creator)).items.length, 20);
  assert.equal(await ownActivities(creator), 0);
  await save(admin, { title: '另一个账号的模板' });
  assert.equal((await list(admin)).items.length, 1);
});

test('模板图片仅本人可见，与活动复用后公开派生图。撤掉活动图时保留私藏，最后一个引用删除即失效', async () => {
  const actor = await member(db);
  const file = await image(actor);
  const fields = { artwork: file.preview, startsAt: day + 'T21:30' };
  const saved = await save(actor, fields);
  const item = await find(actor, saved.id);
  assert.equal(item.template.artwork, file.preview);
  await access(file, null, 404, 404);
  await access(file, friend, 404, 404);
  await access(file, owner, 404, 404);
  await access(file, actor, 200, 200);
  const event = await create(actor, applyActivityTemplate(item.template, day));
  assert.equal((await detail(null, event.id)).artwork, file.preview);
  const uses = await refs(file);
  assert.equal(uses.length, 2);
  assert.ok(uses.some((x) => x.targetId === event.id && x.audience === 'PUBLIC' && !x.original));
  assert.ok(uses.some((x) => x.targetId === saved.id && x.audience === 'OWNER' && !x.original));
  await access(file, null, 200, 404);
  await access(file, owner, 200, 404);
  await access(file, actor, 200, 200);
  const changed = await edit(actor, event, { ...fields, artwork: '' });
  assert.equal(changed.scheduleVersion, 2);
  assert.ok(!Object.hasOwn(await detail(null, event.id), 'artwork'));
  assert.deepEqual(await find(actor, saved.id), item);
  await access(file, null, 404, 404);
  await access(file, owner, 404, 404);
  await access(file, actor, 200, 200);
  assert.equal((await refs(file)).length, 1);
  await remove(actor, saved);
  assert.equal((await refs(file)).length, 0);
  await access(file, actor, 404, 404);
  assert.ok((await db.mediaAsset.findUniqueOrThrow({ where: { id: file.id } })).releasedAt);
});

test('他人图片、错误用途与站外 URL 无权绑定。删除模板不影响仍公开的活动，换图失败时旧图不消失', async () => {
  const actor = await member(db);
  const file = await image(actor),
    foreign = await image(owner),
    wrong = await image(actor, 'album');
  const fields = { artwork: file.preview, startsAt: day + 'T10:30' };
  const stored = await save(actor, fields);
  const event = await create(actor, fields);
  for (const [artwork, status] of [
    [foreign.preview, 403],
    [wrong.preview, 403],
    ['https://example.invalid/artwork.png', 400],
    ['/api/astra/media/' + randomUUID() + '/preview', 404]
  ]) {
    await create(actor, { ...fields, artwork }, { status });
    await edit(actor, event, { ...fields, artwork }, status);
    await save(actor, { ...fields, artwork }, stored, status);
    assert.equal((await detail(null, event.id)).artwork, file.preview);
    assert.equal((await find(actor, stored.id)).template.artwork, file.preview);
  }
  assert.equal(await ownActivities(actor), 1);
  assert.equal((await refs(wrong)).length, 0);
  assert.equal((await refs(foreign)).length, 0);
  await access(foreign, null, 404, 404);
  await access(wrong, null, 404, 404);
  await remove(actor, stored);
  await access(file, null, 200, 404);
  assert.equal((await refs(file)).length, 1);

  const next = await image(actor);
  const patch = { ...fields, artwork: next.preview, capacity: 7 };
  const path = 'activities/edit',
    api = endpoints[path];
  const requestId = randomUUID();
  let staged = false;
  const registry = {
    [path]: {
      ...api,
      async run(tx, ctx) {
        await api.run(tx, ctx);
        const changed = await tx.activity.findUniqueOrThrow({ where: { id: event.id } });
        const copy = await tx.mediaUse.count({ where: { mediaId: next.id, targetId: event.id } });
        const remaining = await tx.mediaUse.count({ where: { mediaId: file.id, targetId: event.id } });
        const active = await tx.seat.count({ where: { activityId: event.id, active: true } });
        staged = copy === 1 && remaining === 0 && active === 7 && changed.coverUrl === next.preview;
        conflict();
      }
    }
  };
  await edit(actor, event, patch, 409, requestId, registry);
  assert.ok(staged);
  const before = await detail(actor, event.id);
  assert.equal(before.artwork, file.preview);
  assert.equal(before.scheduleVersion, 1);
  assert.equal(before.registrationSeats.length, 4);
  await access(file, null, 200, 404);
  await access(next, null, 404, 404);
  assert.equal(await db.requestReceipt.count({ where: { requestId } }), 0);
  const changed = await edit(actor, event, patch, 200, requestId);
  assert.deepEqual(await edit(actor, event, patch, 200, requestId), changed);
  const after = await detail(null, event.id);
  assert.equal(after.artwork, next.preview);
  assert.equal(after.registrationSeats.length, 7);
  await access(file, null, 404, 404);
  await access(file, actor, 404, 404);
  await access(next, null, 200, 404);
  await access(next, actor, 200, 200);
});
