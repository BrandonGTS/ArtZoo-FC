import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { dataOf, makeAccount, member, request } from '../_shared/astra-api.mjs';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { conflict } from '../../apps/web/server/astra/contract.ts';

const list = 'management/members',
  history = list + '/history',
  change = list + '/update';
let isolated, db, owner, otherOwner, admin, ordinary;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  otherOwner = await member(db, { role: 'SUPER_ADMIN' });
  admin = await member(db, { role: 'ADMIN' });
  ordinary = await member(db);
});
after(async () => isolated?.close());

const snapshot = (account) => ({
  role: account.role,
  membership: account.membership === 'MEMBER' ? '正式成员' : '其他亲友',
  version: account.version,
  disabled: account.disabledAt !== null
});
const draft = (account, fields = {}) => ({
  id: account.id,
  ...snapshot(account),
  role: account.role === 'NONE' ? 'ADMIN' : 'NONE',
  reason: '调整成员职责',
  requestId: randomUUID(),
  ...fields
});
const send = (cookie, body, registry) => request(change, { cookie, body, registry });
const get = (id) => db.account.findUniqueOrThrow({ where: { id } });
const events = (targetId) =>
  db.audit.findMany({
    where: { targetId, action: 'MEMBER_CHANGED' },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
  });
const receiptCount = (requestId) => db.requestReceipt.count({ where: { requestId } });
function fields(value, names) {
  assert.ok(
    value && Object.keys(value).sort().join(',') === names.split(' ').sort().join(','),
    'unexpected exposed fields'
  );
}
function sameSettings(value, expected) {
  fields(value, 'role membership disabled version');
  assert.ok(
    Object.entries(expected).every(([key, item]) => value[key] === item),
    'wrong membership, role, status or version'
  );
}
async function pages(path, query, limit, total) {
  const output = [];
  let cursor;
  do {
    const response = await request(path, {
      cookie: owner.cookie,
      query: { ...query, limit, ...(cursor ? { cursor } : {}) }
    });
    const rows = await dataOf(response);
    assert.ok(
      Array.isArray(rows) && rows.length === Math.min(limit, total - output.length),
      'page length mismatch'
    );
    output.push(...rows);
    cursor = response.headers.get('X-Astra-Next-Cursor');
    assert.ok(
      output.length <= total && cursor === (output.length < total ? rows.at(-1).id : null),
      'cursor did not match last item'
    );
  } while (cursor);
  assert.equal(new Set(output.map((row) => row.id)).size, total);
  return output;
}

test('all management actions require a verified super admin, including when callers claim another identity', async () => {
  const { account } = await makeAccount(db);
  const spoof = { actorId: owner.account.id, role: 'SUPER_ADMIN', viewerId: owner.account.id };
  for (const who of [null, ordinary, admin]) {
    const cookie = who?.cookie,
      expected = who ? 403 : 401;
    await dataOf(await request(list, { cookie, query: spoof }), expected);
    await dataOf(await request(history, { cookie, query: { id: account.id, ...spoof } }), expected);
    const body = draft(account, { actorId: owner.account.id, viewerId: owner.account.id });
    await dataOf(await send(cookie, body), expected);
    assert.equal(await receiptCount(body.requestId), 0);
  }
  sameSettings(snapshot(await get(account.id)), snapshot(account));
  assert.equal((await events(account.id)).length, 0);
});

test('member pages reveal only management fields and keep same-name members from different worlds distinct', async () => {
  const a = (await makeAccount(db)).account;
  const b = (await makeAccount(db, { name: a.name, location: ['莫古力', '潮风亭'], membership: 'FRIEND' }))
    .account;
  const size = await db.account.count();
  const one = await pages(list, {}, 1, size);
  const all = await pages(list, {}, 100, size);
  assert.ok(
    one.every((row, i) => row.id === all[i].id),
    'order changed across page sizes'
  );
  for (const item of one) fields(item, 'avatar disabled id location membership name role version');
  const twins = one.filter((item) => item.name === a.name);
  assert.equal(twins.length, 2);
  for (const account of [a, b]) {
    const row = twins.find((item) => item.id === account.id);
    assert.ok(row?.location[0] === account.region && row.location[1] === account.world);
    assert.ok(row.version === account.version && row.membership === snapshot(account).membership);
  }
  await dataOf(await send(owner.cookie, draft(b, { role: 'NONE', membership: '正式成员' })));
  const promoted = await get(b.id);
  assert.equal(promoted.membership, 'MEMBER');
  await dataOf(await send(owner.cookie, draft(promoted)));
  sameSettings(snapshot(await get(a.id)), snapshot(a));
  assert.ok((await get(b.id)).role === 'ADMIN');
});

test('list and history reject malformed pagination and histories need a target', async () => {
  for (const path of [list, history]) {
    for (const input of [{ limit: 0 }, { limit: 101 }, { limit: 1.5 }, { cursor: 'invalid' }]) {
      await dataOf(
        await request(path, { cookie: owner.cookie, query: { id: ordinary.account.id, ...input } }),
        400
      );
    }
  }
  await dataOf(await request(history, { cookie: owner.cookie }), 400);
});

test('self edits, changing another super admin and grants of SUPER_ADMIN fail without creating history', async () => {
  for (const account of [owner.account, otherOwner.account, ordinary.account]) {
    const body = draft(account, account.id === ordinary.account.id ? { role: 'SUPER_ADMIN' } : {});
    await dataOf(await send(owner.cookie, body), 403);
    sameSettings(snapshot(await get(account.id)), snapshot(account));
    assert.equal((await events(account.id)).length, 0);
    assert.equal(await receiptCount(body.requestId), 0);
  }
});

test('account enablement remains closed and a disabled account cannot receive new settings', async () => {
  const active = (await makeAccount(db)).account;
  const disabled = (await makeAccount(db, { disabledAt: new Date() })).account;
  for (const [target, body] of [
    [active, draft(active, { disabled: true })],
    [disabled, draft(disabled, { disabled: false })],
    [disabled, draft(disabled, { disabled: true })]
  ]) {
    await dataOf(await send(owner.cookie, body), 409);
    sameSettings(snapshot(await get(target.id)), snapshot(target));
    assert.equal((await events(target.id)).length, 0);
    assert.equal(await receiptCount(body.requestId), 0);
  }
});

test('unchanged settings, invalid reasons and stale versions cannot write a partial change', async () => {
  const { account } = await makeAccount(db);
  for (const invalid of [
    { reason: '' },
    { reason: '  ' },
    { reason: '长'.repeat(1001) },
    { reason: '\u200b' },
    { reason: '/invite/omitted' },
    { role: 'NONE' },
    { membership: '未知' }
  ]) {
    await dataOf(await send(owner.cookie, draft(account, invalid)), 400);
  }
  await dataOf(await send(owner.cookie, draft(account, { version: account.version + 1 })), 409);
  sameSettings(snapshot(await get(account.id)), snapshot(account));
  assert.equal((await events(account.id)).length, 0);
  await dataOf(await send(owner.cookie, draft(account, { reason: '准' })));
  await dataOf(await send(owner.cookie, draft(await get(account.id), { reason: '准'.repeat(1000) })));
  const audit = await events(account.id);
  assert.deepEqual(
    audit.map((row) => row.reason.length).sort((a, b) => a - b),
    [1, 1000]
  );
});

test('two super admins using one version cannot overwrite one another or leave a losing audit', async () => {
  const { account } = await makeAccount(db);
  const requests = [
    { by: owner, body: draft(account, { reason: '任命管理员' }) },
    { by: otherOwner, body: draft(account, { role: 'NONE', membership: '其他亲友', reason: '调整参与身份' }) }
  ];
  const replies = await Promise.all(requests.map(({ by, body }) => send(by.cookie, body)));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409]);
  const win = replies.findIndex((r) => r.status === 200);
  const { body, by } = requests[win];
  const saved = await dataOf(replies[win]);
  fields(saved, 'id version');
  assert.ok(saved.id === account.id && saved.version === account.version + 1);
  const current = await get(account.id);
  assert.ok(current.role === 'NONE' || current.membership === 'MEMBER');
  sameSettings(snapshot(current), {
    role: body.role,
    membership: body.membership,
    disabled: false,
    version: saved.version
  });
  const audit = await events(account.id);
  assert.equal(audit.length, 1);
  assert.ok(audit[0].actorId === by.account.id && audit[0].reason === body.reason);
  sameSettings(audit[0].before, snapshot(account));
  sameSettings(audit[0].after, snapshot(current));
  assert.equal(await receiptCount(requests[1 - win].body.requestId), 0);
});

test('retries are bound to actor and content and cannot change the attribution of the audit', async () => {
  const { account } = await makeAccount(db);
  const body = draft(account, {
    actorId: otherOwner.account.id,
    authorId: otherOwner.account.id,
    targetId: admin.account.id
  });
  const replies = await Promise.all([send(owner.cookie, body), send(owner.cookie, body)]);
  for (const response of replies) {
    const data = await dataOf(response);
    assert.ok(data.id === account.id && data.version === account.version + 1);
  }
  await dataOf(await send(owner.cookie, { ...body, reason: '另一项变更' }), 409);
  await dataOf(await send(otherOwner.cookie, body), 409);
  const audit = await events(account.id);
  assert.equal(audit.length, 1);
  assert.ok(audit[0].actorId === owner.account.id && audit[0].targetId === account.id);
  assert.equal(await receiptCount(body.requestId), 1);
  assert.equal((await get(account.id)).version, account.version + 1);
  sameSettings(snapshot(await get(admin.account.id)), snapshot(admin.account));
});

test('the original session follows separate membership and duty saves, rejecting combined changes', async () => {
  const who = await member(db, { membership: 'FRIEND' });
  async function check(membership, role) {
    const session = await dataOf(await request('session', { cookie: who.cookie }));
    assert.ok(
      session.user.id === who.account.id &&
        session.user.role === role &&
        session.user.membership === membership
    );
    for (const access of ['admin', 'member', 'owner']) {
      const response = await request('policy/check', {
        cookie: who.cookie,
        registry: {
          'policy/check': {
            access,
            async run(_tx, ctx) {
              return { id: ctx.actor.id };
            }
          }
        }
      });
      const allowed =
        (access === 'admin' && role === 'ADMIN') || (access === 'member' && membership === '正式成员');
      const data = await dataOf(response, allowed ? 200 : 403);
      if (allowed) assert.ok(data.id === who.account.id);
    }
    await dataOf(await request(list, { cookie: who.cookie }), 403);
  }
  async function rejectChange(current, changes) {
    const body = draft(current, changes);
    const count = (await events(current.id)).length;
    await dataOf(await send(owner.cookie, body), 400);
    assert.equal(await receiptCount(body.requestId), 0);
    assert.equal((await events(current.id)).length, count);
    sameSettings(snapshot(await get(current.id)), snapshot(current));
  }
  await check('其他亲友', 'NONE');
  await rejectChange(who.account, { role: 'ADMIN' });
  await rejectChange(who.account, { role: 'ADMIN', membership: '正式成员' });
  await dataOf(await send(owner.cookie, draft(who.account, { role: 'NONE', membership: '正式成员' })));
  await check('正式成员', 'NONE');
  const promoted = await get(who.account.id);
  await rejectChange(promoted, { role: 'ADMIN', membership: '其他亲友' });
  await dataOf(await send(owner.cookie, draft(promoted)));
  await check('正式成员', 'ADMIN');
  const manager = await get(who.account.id);
  for (const role of ['NONE', 'ADMIN']) await rejectChange(manager, { role, membership: '其他亲友' });
  await dataOf(await send(otherOwner.cookie, draft(manager)));
  await check('正式成员', 'NONE');
  const relieved = await get(who.account.id);
  await dataOf(await send(otherOwner.cookie, draft(relieved, { role: 'NONE', membership: '其他亲友' })));
  await check('其他亲友', 'NONE');
  assert.equal((await events(who.account.id)).length, 4);
});

test('history pages include only the selected member, public actor details and safe ordered snapshots', async () => {
  const { account } = await makeAccount(db);
  for (const by of [owner, otherOwner, owner]) {
    const current = await get(account.id);
    await dataOf(
      await send(by.cookie, draft(current, { reason: '确认第' + current.version + '次职责变更' }))
    );
  }
  const audit = await events(account.id);
  assert.equal(audit.length, 3);
  const rows = await pages(history, { id: account.id }, 1, audit.length);
  for (const [i, row] of rows.entries()) {
    fields(row, 'id actor action reason createdAt before after');
    fields(row.actor, 'id name location');
    const event = audit[i];
    const actor = event.actorId === owner.account.id ? owner.account : otherOwner.account;
    assert.ok(
      row.id === event.id && row.createdAt === event.createdAt.getTime() && row.action === 'MEMBER_CHANGED'
    );
    assert.ok(row.reason === event.reason && row.actor.id === actor.id && row.actor.name === actor.name);
    assert.ok(row.actor.location[0] === actor.region && row.actor.location[1] === actor.world);
    sameSettings(row.before, event.before);
    sameSettings(row.after, event.after);
  }
  const missing = randomUUID();
  await dataOf(await request(history, { cookie: owner.cookie, query: { id: missing } }), 404);
  await dataOf(await send(owner.cookie, draft(account, { id: missing })), 404);
});

test('a failure after the real action rolls back the member, history and receipt together', async () => {
  const { account } = await makeAccount(db);
  const body = draft(account);
  const action = endpoints[change];
  let bothWritten = false;
  const registry = {
    [change]: {
      ...action,
      async run(tx, ctx) {
        await action.run(tx, ctx);
        const member = await tx.account.findUniqueOrThrow({
          where: { id: account.id },
          select: { version: true }
        });
        const count = await tx.audit.count({ where: { targetId: account.id, action: 'MEMBER_CHANGED' } });
        bothWritten = member.version === account.version + 1 && count === 1;
        conflict();
      }
    }
  };
  await dataOf(await send(owner.cookie, body, registry), 409);
  assert.ok(bothWritten, 'failure must occur after both writes');
  sameSettings(snapshot(await get(account.id)), snapshot(account));
  assert.equal((await events(account.id)).length, 0);
  assert.equal(await receiptCount(body.requestId), 0);
  await dataOf(await send(owner.cookie, body));
  assert.equal((await events(account.id)).length, 1);
  assert.equal(await receiptCount(body.requestId), 1);
});
