import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ACTIVITY_JOBS } from '@artzoo/domain';
import { readImage, upload } from '../../apps/web/server/astra/media/http.ts';
import { appOrigin, dataOf, makeAccount, member, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { imageSample } from '../fixtures/astra-images.mjs';

const base = fileURLToPath(new URL('../../.local/astra', import.meta.url));
const worlds = [
  ['陆行鸟', '红玉海'],
  ['莫古力', '潮风亭'],
  ['猫小胖', '延夏']
];
const members = 'members',
  profile = 'members/profile',
  page = 'members/page',
  mentions = 'members/mentions',
  candidates = 'members/candidates';
const update = 'profile',
  cover = 'profile/cover';
const roster = [],
  actors = [];
let isolated, db, workspace, disabled, reader, friend, admin;

before(async () => {
  await mkdir(base, { recursive: true, mode: 0o700 });
  workspace = await mkdtemp(join(base, 'profile-pg-'));
  process.env.ASTRA_MEDIA_ROOT = workspace;
  process.env.ASTRA_MEDIA_TOTAL_BYTES = '10000000000';
  process.env.ASTRA_MEDIA_DAY_BYTES = '2000000000';
  isolated = await createAstraDatabase();
  db = isolated.db;
  // 用相同创建时间检验游标的次级排序，并让两名同名成员分属不同区服。
  const createdAt = new Date();
  for (let i = 0; i < 11; i++) {
    const user = await (i < 6 ? member : makeAccount)(db, {
      createdAt,
      role: i === 2 ? 'ADMIN' : i === 4 ? 'SUPER_ADMIN' : 'NONE',
      membership: i % 2 ? 'FRIEND' : 'MEMBER',
      name: i < 2 ? '名册同名' : '名册测试' + i,
      location: worlds[i % 3],
      bio: '简介' + i,
      jobs: ['战士']
    });
    if (i < 6) actors.push(user);
    roster.push(user.account);
  }
  reader = actors[0];
  friend = actors[1];
  admin = actors[4];
  disabled = (await makeAccount(db, { name: '名册同名', location: worlds[2], disabledAt: new Date() }))
    .account;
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

const get = async (user, path, query = {}, expected = 200) =>
  dataOf(await request(path, { cookie: user?.cookie, query }), expected);
const send = (user, path, body) => request(path, { cookie: user?.cookie, body });
const save = async (user, path, body, expected = 200) => dataOf(await send(user, path, body), expected);
const lookup = (user, id) => get(user, profile, { id });
const account = (id) => db.account.findUniqueOrThrow({ where: { id } });
const ids = (rows) => rows.map((row) => row.id).sort();
const membership = (a) => (a.membership === 'MEMBER' ? '正式成员' : '其他亲友');
const mention = (a) => ({ id: a.id, name: a.name, location: [a.region, a.world], avatar: a.avatar });
const candidate = (a) => ({ ...mention(a), membership: membership(a) });
const directory = (a) => ({
  ...candidate(a),
  jobs: a.jobs,
  bio: a.bio,
  cover: a.cover,
  coverX: a.coverX,
  coverY: a.coverY
});
const draft = (a, fields = {}) => ({
  name: a.name,
  location: [a.region, a.world],
  avatar: a.avatar,
  bio: a.bio,
  jobs: a.jobs,
  version: a.version,
  ...fields
});
const position = (a, fields = {}) => ({
  cover: a.cover,
  coverX: a.coverX,
  coverY: a.coverY,
  version: a.version,
  ...fields
});
function exact(row, expected) {
  assert.deepEqual(Object.keys(row).sort(), Object.keys(expected).sort());
  for (const [key, value] of Object.entries(expected)) assert.deepEqual(row[key], value);
}

async function pages(user, path, query, expected, project) {
  const all = [];
  let cursor;
  do {
    const response = await request(path, {
      cookie: user.cookie,
      query: { ...query, ...(cursor && { cursor }) }
    });
    const rows = await dataOf(response);
    assert.equal(rows.length, Math.min(query.limit, expected.length - all.length));
    for (const row of rows) {
      const target = expected.find((a) => a.id === row.id);
      assert.ok(target);
      exact(row, project(target));
    }
    all.push(...rows);
    cursor = response.headers.get('X-Astra-Next-Cursor');
    assert.equal(cursor, all.length < expected.length ? rows.at(-1).id : null);
  } while (cursor);
  assert.deepEqual(ids(all), ids(expected));
}

test('游客和已停用会话不能读取名册、主页、@ 候选或提交资料', async () => {
  const former = await member(db);
  await db.account.update({ where: { id: former.account.id }, data: { disabledAt: new Date() } });
  for (const user of [null, former]) {
    await get(user, members, {}, 401);
    await get(user, page, { q: '名册', page: 1, membership: '全部成员' }, 401);
    await get(user, profile, { id: reader.account.id }, 401);
    await get(user, mentions, { q: '名册' }, 401);
    await get(user, candidates, { q: '名册' }, 401);
    await save(user, update, draft(former.account, { bio: '不可保存' }), 401);
    await save(user, cover, position(former.account, { coverX: 0 }), 401);
  }
  const unchanged = await account(former.account.id);
  assert.equal(unchanged.version, former.account.version);
  assert.equal(unchanged.bio, former.account.bio);
});

test('普通亲友、正式成员和两种管理角色均可只读查看公开资料，停用者与不存在账号相同', async () => {
  for (const user of actors) {
    const target = user === admin ? reader.account : admin.account;
    exact(await lookup(user, target.id), directory(target));
    const rows = await get(user, members, { limit: 100 });
    assert.deepEqual(ids(rows), ids(roster));
    for (const row of rows) exact(row, directory(roster.find((a) => a.id === row.id)));
  }
  for (const id of [disabled.id, randomUUID()]) await get(admin, profile, { id }, 404);
  await get(reader, profile, { id: 'invalid' }, 400);
});

test('名册及两类候选不遗漏或重复，站内候选仅比 @ 候选多返回参与身份', async () => {
  await pages(friend, members, { limit: 3 }, roster, directory);
  await pages(reader, mentions, { limit: 2, q: '名册' }, roster, mention);
  await pages(friend, candidates, { limit: 4, q: '名册' }, roster, candidate);
  const twins = roster.slice(0, 2);
  await pages(friend, mentions, { q: '同名', limit: 1 }, twins, mention);
  await pages(admin, candidates, { q: '同名', limit: 1 }, twins, candidate);
  assert.deepEqual(await get(admin, mentions, { q: '无人匹配', limit: 20 }), []);
  for (const path of [members, mentions, candidates]) {
    for (const query of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { cursor: 'invalid' }])
      await get(reader, path, { q: '名册', ...query }, 400);
  }
});

test('九人分页支持昵称、身份组合筛选与越界回落，没有结果时停留在第一页', async () => {
  const list = (q, group = '全部成员', index = 1) => get(friend, page, { q, membership: group, page: index });
  const first = await list('名册'),
    last = await list('名册', '全部成员', 2);
  for (const [result, current, count] of [
    [first, 1, 9],
    [last, 2, 2]
  ]) {
    assert.equal(result.current, current);
    assert.equal(result.totalPages, 2);
    assert.equal(result.total, roster.length);
    assert.equal(result.people.length, count);
    for (const person of result.people) exact(person, directory(roster.find((a) => a.id === person.id)));
  }
  assert.deepEqual(ids([...first.people, ...last.people]), ids(roster));
  assert.deepEqual(await list('名册', '全部成员', 999), last);
  for (const group of ['正式成员', '其他亲友']) {
    const matches = roster.filter((a) => membership(a) === group);
    const result = await list('名册', group);
    assert.equal(result.total, matches.length);
    assert.deepEqual(ids(result.people), ids(matches));
    assert.deepEqual(
      ids((await list('同名', group)).people),
      ids(matches.filter((a) => a.name === '名册同名'))
    );
  }
  for (const term of ['无人匹配', '%', '_']) {
    assert.deepEqual(await list(term, '全部成员', 4), { people: [], total: 0, current: 1, totalPages: 0 });
    assert.deepEqual(await get(reader, mentions, { q: term }), []);
  }
  for (const query of [{ page: 0 }, { page: 1.5 }, { membership: '管理员' }])
    await get(reader, page, query, 400);
});

test('本人资料写入不受管理职责限制，成功后名册、主页和已有会话一致', async () => {
  for (const user of actors) {
    const a = user.account;
    const bio = '已保存' + a.name;
    const result = await save(user, update, draft(a, { bio }));
    assert.deepEqual(result, { version: a.version + 1 });
    const expected = { ...directory(a), bio };
    exact(await lookup(user, a.id), expected);
    const rows = await get(friend, members, { q: a.name, limit: 100 });
    exact(
      rows.find((row) => row.id === a.id),
      expected
    );
    const { user: session } = await get(user, 'session');
    assert.equal(session.version, result.version);
    assert.equal(session.bio, bio);
    assert.equal(session.role, a.role);
    assert.equal(session.membership, membership(a));
  }
});

test('昵称、区服和职业更新按账号生效，简介按 Unicode 计数，重试不重复写入', async () => {
  const user = await member(db, { membership: 'FRIEND' }),
    a = user.account;
  const jobs = ACTIVITY_JOBS.map((job) => job.name);
  assert.equal(jobs.length, 21);
  const bio = '🌊'.repeat(1000);
  const body = draft(a, {
    requestId: randomUUID(),
    name: '资料更新',
    location: worlds[1],
    bio,
    jobs: [...jobs, jobs[0]]
  });
  const result = await save(user, update, body);
  assert.deepEqual(result, { version: a.version + 1 });
  assert.deepEqual(await save(user, update, body), result);
  await save(user, update, { ...body, bio: '其他', version: result.version }, 409);
  const current = await account(a.id);
  assert.equal(current.version, result.version);
  assert.equal(current.bio, bio);
  assert.deepEqual(current.jobs, jobs);
  exact(await lookup(reader, a.id), { ...directory(a), location: worlds[1], name: body.name, bio, jobs });
  assert.deepEqual(await get(friend, mentions, { q: a.name }), []);
  const renamed = await get(friend, mentions, { q: body.name });
  assert.equal(renamed.length, 1);
  exact(renamed[0], mention(current));
  await save(user, update, draft(current, { bio: '', jobs: [] }));
  const cleared = await lookup(reader, a.id);
  assert.equal(cleared.bio, '');
  assert.deepEqual(cleared.jobs, []);
});

test('指定他人账号或敏感字段被拒绝，管理员不能借资料接口代改', async () => {
  for (const actor of [reader, admin]) {
    const a = await account(actor.account.id);
    const target = await account(friend.account.id);
    for (const extra of [
      { id: target.id },
      { role: 'SUPER_ADMIN' },
      { membership: '正式成员' },
      { disabledAt: null }
    ]) {
      await save(actor, update, draft(a, { bio: '尝试改写', ...extra }), 403);
      await save(actor, cover, position(a, { coverX: 1, ...extra }), 403);
    }
    for (const expected of [a, target]) {
      const current = await account(expected.id);
      assert.equal(current.version, expected.version);
      assert.equal(current.role, expected.role);
      exact(directory(current), directory(expected));
    }
  }
});

test('无效昵称、区服、简介、职业、位置或外站图片不能写入任何资料字段', async () => {
  const user = await member(db),
    a = user.account;
  assert.equal(a.coverX, 50);
  assert.equal(a.coverY, 50);
  for (const patch of [
    { name: ' ' },
    { name: '名'.repeat(31) },
    { name: '名\u200b字' },
    { location: ['陆行鸟', '潮风亭'] },
    { location: ['红玉海'] },
    { bio: '🌊'.repeat(1001) },
    { bio: '无效\u0000简介' },
    { jobs: ['战士', '未登记职业'] },
    { jobs: '骑士' },
    { jobs: [12] }
  ])
    await save(user, update, draft(a, { name: '不同昵称', ...patch }), 400);
  for (const patch of [{ coverX: -1 }, { coverY: 101 }, { coverX: 5.5 }, { coverY: '50' }, { coverX: null }])
    await save(user, cover, position(a, patch), 400);
  for (const src of [
    'https://example.invalid/photo.webp',
    '/api/astra/media/bad/preview',
    'data:image/png;base64,eA=='
  ]) {
    await save(user, update, draft(a, { name: '不同昵称', avatar: src }), 400);
    await save(user, cover, position(a, { cover: src, coverX: 1 }), 400);
  }
  assert.equal((await account(a.id)).version, a.version);
  exact(await lookup(reader, a.id), directory(a));
});

test('同服重名冲突不写入其他资料，跨服同名与原账号按编号区分', async () => {
  const user = await member(db),
    a = user.account;
  const name = reader.account.name;
  await save(user, update, draft(a, { name, bio: '不应保留' }), 409);
  exact(await lookup(admin, a.id), directory(a));
  const location = ['豆豆柴', '水晶塔'];
  await save(user, update, draft(a, { name, location }));
  const matches = await get(reader, mentions, { q: name, limit: 20 });
  assert.deepEqual(ids(matches), [a.id, reader.account.id, friend.account.id].sort());
  exact(
    matches.find((person) => person.id === a.id),
    { ...mention(a), name, location }
  );
});

test('资料和封面共享一个版本，同时提交仅一个生效，旧请求不能覆盖新值', async () => {
  const user = await member(db),
    a = user.account;
  const edits = [
    [update, draft(a, { bio: '先保存资料' })],
    [cover, position(a, { coverX: 0, coverY: 100 })]
  ];
  const results = await Promise.all(edits.map(([path, body]) => send(user, path, body)));
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  const i = results.findIndex((r) => r.status === 200);
  assert.deepEqual(await dataOf(results[i]), { version: a.version + 1 });
  await dataOf(results[1 - i], 409);
  await save(user, edits[1 - i][0], edits[1 - i][1], 409);
  const current = await account(a.id);
  assert.equal(current.version, a.version + 1);
  exact(directory(current), {
    ...directory(a),
    ...(i === 0 ? { bio: '先保存资料' } : { coverX: 0, coverY: 100 })
  });
});

async function image(user, kind) {
  const params = new URLSearchParams({ kind, ext: 'png' });
  if (kind === 'avatar') {
    params.set('left', '2');
    params.set('top', '4');
    params.set('size', '40');
  }
  const response = await upload(
    new Request(appOrigin + '/api/astra/media?' + params, {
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
  );
  return dataOf(response);
}

async function view(item, user, expected, variant = 'preview') {
  const req = new Request(new URL(item[variant], appOrigin), {
    headers: user ? { cookie: user.cookie } : {}
  });
  const response = await readImage(req, { params: Promise.resolve({ id: item.id, variant }) });
  assert.equal(response.status, expected);
  if (expected === 200) assert.ok((await response.arrayBuffer()).byteLength > 0);
}

test('头像和封面分别绑定，登录者可看派生图，原图只限本人，换图后旧地址立即失效', async () => {
  const user = await member(db, { membership: 'FRIEND' }),
    a = user.account;
  const avatar = await image(user, 'avatar'),
    banner = await image(user, 'cover');
  for (const item of [avatar, banner]) await view(item, reader, 404);
  const first = await save(user, update, draft(a, { avatar: avatar.preview }));
  const second = await save(
    user,
    cover,
    position(a, { cover: banner.preview, version: first.version, coverX: 0, coverY: 100 })
  );
  assert.equal(second.version, a.version + 2);
  const current = await account(a.id);
  const expected = { ...directory(a), avatar: avatar.preview, cover: banner.preview, coverX: 0, coverY: 100 };
  exact(await lookup(admin, a.id), expected);
  const [candidate] = await get(friend, mentions, { q: a.name });
  exact(candidate, { ...mention(a), avatar: avatar.preview });
  for (const item of [avatar, banner]) {
    for (const variant of ['preview', 'thumbnail']) {
      await view(item, null, 404, variant);
      await view(item, friend, 200, variant);
    }
    await view(item, admin, 404, 'original');
    await view(item, user, 200, 'original');
  }
  const next = await image(user, 'avatar'),
    nextCover = await image(user, 'cover');
  await save(user, update, draft(current, { avatar: next.preview }));
  await view(avatar, user, 404, 'original');
  await view(avatar, reader, 404);
  await view(banner, reader, 200);
  await view(next, reader, 200);
  await save(user, cover, position(current, { cover: nextCover.preview }), 409);
  await view(nextCover, reader, 404);
  await view(banner, reader, 200);
  await save(
    user,
    cover,
    position(await account(a.id), { cover: nextCover.preview, coverX: 100, coverY: 0 })
  );
  await view(banner, user, 404, 'original');
  await view(banner, friend, 404);
  await view(nextCover, reader, 200);
  exact(await lookup(friend, a.id), {
    ...expected,
    avatar: next.preview,
    cover: nextCover.preview,
    coverX: 100,
    coverY: 0
  });
});

test('不可挪用他人的头像封面或混用业务类型，失败保持现有绑定和版本', async () => {
  const user = await member(db),
    a = user.account;
  const avatar = await image(user, 'avatar'),
    banner = await image(user, 'cover');
  await save(user, update, draft(a, { avatar: avatar.preview }));
  const current = await account(a.id);
  const foreign = await image(reader, 'avatar'),
    foreignCover = await image(reader, 'cover');
  for (const src of [foreign.preview, banner.preview])
    await save(user, update, draft(current, { name: '不应改名', avatar: src }), 403);
  for (const src of [foreignCover.preview, avatar.preview])
    await save(user, cover, position(current, { cover: src, coverX: 42 }), 403);
  const replacement = await image(user, 'avatar');
  await save(user, update, draft(current, { name: reader.account.name, avatar: replacement.preview }), 409);
  await view(replacement, reader, 404);
  await view(avatar, reader, 200);
  const final = await account(a.id);
  assert.equal(final.version, current.version);
  exact(directory(final), directory(current));
  assert.equal(
    await db.mediaUse.count({
      where: { mediaId: { in: [replacement.id, banner.id, foreign.id, foreignCover.id] } }
    }),
    0
  );
});
