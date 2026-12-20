import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { before, after, test } from 'node:test';
import { transaction } from '@artzoo/db/astra';
import { fromBeijingPicker, toBeijingPicker } from '@artzoo/domain';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { member, makeAccount, request, dataOf } from '../_shared/astra-api.mjs';
import { requireInvitation, useInvitation } from '../../apps/web/server/astra/auth/invitations.ts';
import { digest } from '../../apps/web/server/astra/auth/password.ts';

let isolated, db, owner, other, admin, ordinary;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN', membership: 'FRIEND' });
  other = await member(db, { role: 'SUPER_ADMIN' });
  admin = await member(db, { role: 'ADMIN' });
  ordinary = await member(db);
});
after(async () => {
  await isolated?.close();
});

const list = 'management/invitations';
const draft = (patch = {}) => ({
  requestId: randomUUID(),
  membership: '其他亲友',
  mode: '单次使用',
  expires: toBeijingPicker(Date.now() + 86400000),
  ...patch
});
const post = (path, body, who = owner) => request(path, { body, cookie: who?.cookie });
const create = async (body = draft(), who = owner) => dataOf(await post(list + '/create', body, who));
const revoke = (body, who) => post(list + '/revoke', body, who);
const current = async (id) =>
  (await dataOf(await request(list, { cookie: owner.cookie }))).find((item) => item.id === id);

async function inspect(token, requestId = randomUUID()) {
  const response = await request('auth/invitation', { body: { token, requestId } });
  assert.equal(response.headers.get('cache-control'), 'private, no-store');
  const data = await dataOf(response);
  assert.deepEqual(
    Object.keys(data).sort(),
    data.status === '可使用' ? ['membership', 'status'] : ['status']
  );
  return data;
}
async function invalid(token, status) {
  assert.equal((await inspect(token)).status, status);
  await assert.rejects(() => transaction((tx) => requireInvitation(tx, token)), {
    code: 'INVITATION_INVALID',
    status: 400
  });
}
async function use(item) {
  const { account } = await makeAccount(db, { membership: 'FRIEND' });
  await transaction(async (tx) => {
    const row = await requireInvitation(tx, item.token);
    await useInvitation(tx, row, account.id);
  });
  return account.id;
}
async function pending(invitationId) {
  return db.smsCode.create({
    data: {
      invitationId,
      phoneHash: digest(randomUUID()),
      purpose: 'register',
      codeHash: randomBytes(48).toString('base64url'),
      expiresAt: new Date(Date.now() + 300000)
    },
    select: { id: true }
  });
}

test('only a super admin can create, list or revoke invitations', async () => {
  const { id, version } = await create();
  for (const person of [null, ordinary, admin]) {
    const expected = person ? 403 : 401;
    assert.equal((await request(list, { cookie: person?.cookie })).status, expected);
    assert.equal((await post(list + '/create', draft(), person)).status, expected);
    assert.equal((await revoke({ id, version }, person)).status, expected);
  }
  assert.equal((await current(id)).status, '可使用');
  assert.equal((await request('auth/invitation')).status, 405);
  await invalid('malformed', '无效');
  await invalid(randomBytes(32).toString('base64url'), '无效');
});

test('empty or invalid policy and dates are rejected, a missing mode defaults to single-use friend', async () => {
  for (const patch of [
    { membership: 'SUPER_ADMIN' },
    { mode: '无限' },
    { expires: '' },
    { expires: '2020-01-01T00:00' },
    { expires: '2100-02-29T12:30' },
    { expires: toBeijingPicker(Date.now() + 86400000) + 'Z' }
  ]) {
    const body = draft(patch);
    const error = await dataOf(await post(list + '/create', body), 400);
    assert.equal(error.code, 'VALIDATION_ERROR');
    assert.equal(await db.invitation.count({ where: { requestId: body.requestId } }), 0);
  }
  const item = await create({ expires: draft().expires });
  assert.equal(item.membership, '其他亲友');
  assert.equal(item.mode, '单次使用');
});

test('concurrent create retries share one encrypted invitation and one audit, bound to author and policy', async () => {
  const body = draft({ membership: '正式成员', mode: '多次使用' });
  const items = await Promise.all(Array.from({ length: 5 }, () => create(body)));
  const [item] = items;
  assert.ok(items.every((value) => value.id === item.id && value.token === item.token));
  assert.ok(/^[a-zA-Z0-9_-]{43}$/.test(item.token) && Buffer.from(item.token, 'base64url').length === 32);
  assert.equal(item.version, 1);
  assert.equal(item.expiresAt, fromBeijingPicker(body.expires).getTime());
  assert.equal(item.uses, 0);
  assert.ok(item.author === owner.account.name);
  const stored = await db.invitation.findUniqueOrThrow({ where: { requestId: body.requestId } });
  assert.ok(
    stored.tokenHash === digest(item.token) &&
      stored.tokenCipher &&
      !JSON.stringify(stored).includes(item.token)
  );
  const checked = await inspect(item.token, body.requestId);
  assert.equal(checked.status, '可使用');
  assert.equal(checked.membership, '正式成员');
  const fetched = await current(item.id);
  assert.ok(fetched.token === item.token);
  assert.deepEqual(Object.keys(fetched).sort(), [
    'author',
    'createdAt',
    'expiresAt',
    'id',
    'membership',
    'mode',
    'status',
    'token',
    'uses',
    'version'
  ]);
  const audit = await db.audit.findMany({ where: { targetId: item.id } });
  assert.equal(audit.length, 1);
  assert.equal(audit[0].action, 'INVITATION_CREATED');
  assert.ok(!JSON.stringify(audit).includes(item.token));
  assert.equal(await db.requestReceipt.count({ where: { requestId: body.requestId } }), 0);
  for (const patch of [
    { membership: '其他亲友' },
    { mode: '单次使用' },
    { expires: toBeijingPicker(Date.now() + 172800000) }
  ])
    assert.equal((await post(list + '/create', { ...body, ...patch })).status, 409);
  assert.equal((await post(list + '/create', body, other)).status, 409);
});

test('a revoked invitation cannot be recovered through replay, inspection or the list', async () => {
  const body = draft();
  const item = await create(body);
  const code = await pending(item.id);
  const unrelated = await pending((await create()).id);
  const command = { id: item.id, version: item.version, reason: ' 范围调整 ', requestId: randomUUID() };
  assert.equal((await revoke({ ...command, version: 0 }, other)).status, 409);
  for (const reason of [item.token, '/invite/' + item.token, '原因\u202e']) {
    const error = await dataOf(await revoke({ ...command, reason }, other), 400);
    assert.ok(error.code === 'VALIDATION_ERROR' && !JSON.stringify(error).includes(item.token));
  }
  assert.equal((await revoke({ ...command, reason: '长'.repeat(1001) }, other)).status, 400);
  const requestId = randomUUID();
  assert.equal((await inspect(item.token, requestId)).status, '可使用');
  const result = await dataOf(await revoke(command, other));
  assert.equal(result.version, 2);
  assert.ok(Number.isSafeInteger(result.revokedAt));
  assert.deepEqual(await dataOf(await revoke(command, other)), result);
  assert.equal((await revoke({ ...command, reason: '不同内容' }, other)).status, 409);
  assert.equal((await inspect(item.token, requestId)).status, '已撤回');
  await invalid(item.token, '已撤回');
  const record = await current(item.id);
  assert.ok(record.token === '' && record.revokedAt === result.revokedAt);
  assert.ok((await create(body)).token === '');
  const changed = await db.smsCode.findUniqueOrThrow({ where: code });
  const intact = await db.smsCode.findUniqueOrThrow({ where: unrelated });
  assert.ok(changed.consumedAt && !intact.consumedAt);
  const audit = await db.audit.findMany({ where: { targetId: item.id, action: 'INVITATION_REVOKED' } });
  assert.equal(audit.length, 1);
  assert.ok(audit[0].actorId === other.account.id && audit[0].reason === '范围调整');
  const receipts = await db.requestReceipt.findMany({
    where: { requestId: { in: [requestId, command.requestId, body.requestId] } }
  });
  assert.equal(receipts.length, 1);
  assert.ok(!JSON.stringify([receipts, audit]).includes(item.token));
});

test('single use invalidates the remaining codes, while a reusable invitation preserves all prior members', async () => {
  const single = await create();
  const pendingCode = await pending(single.id);
  await use(single);
  await invalid(single.token, '已使用');
  const used = await current(single.id);
  assert.ok(used.token === '' && used.usedAt && used.uses === 1 && used.version === 2);
  assert.ok((await db.smsCode.findUniqueOrThrow({ where: pendingCode })).consumedAt);
  const multi = await create(draft({ mode: '多次使用' }));
  const ids = [await use(multi), await use(multi)];
  const active = await current(multi.id);
  assert.ok(active.token === multi.token && active.uses === 2 && active.version === 3 && !active.usedAt);
  assert.equal((await revoke({ id: multi.id, version: 1 })).status, 409);
  assert.equal((await revoke({ id: multi.id, version: active.version })).status, 200);
  assert.equal(await db.invitationUse.count({ where: { invitationId: multi.id } }), 2);
  assert.equal(await db.account.count({ where: { id: { in: ids }, disabledAt: null } }), 2);
});

test('expiry is enforced and no expired token is returned', async () => {
  const item = await create();
  const now = Date.now();
  await db.invitation.update({
    where: { id: item.id },
    data: { createdAt: new Date(now - 120000), expiresAt: new Date(now - 60000) }
  });
  await invalid(item.token, '已过期');
  const row = await current(item.id);
  assert.ok(row.status === '已过期' && row.token === '');
});

test('list pagination is stable and bounded', async () => {
  const cookie = owner.cookie;
  const first = await request(list, { cookie, query: { limit: '2' } });
  assert.equal(first.headers.get('cache-control'), 'private, no-store');
  const initial = await dataOf(first);
  const cursor = first.headers.get('X-Astra-Next-Cursor');
  assert.equal(cursor, initial[1].id);
  const rest = await dataOf(await request(list, { cookie, query: { cursor, limit: '2' } }));
  assert.equal(new Set([...initial, ...rest].map((item) => item.id)).size, 4);
  assert.equal((await request(list, { cookie, query: { limit: '101' } })).status, 400);
});

test('a missing or mismatched invitation key fails closed without exposing an invitation', async () => {
  const body = draft();
  const item = await create(body);
  const original = process.env.ASTRA_INVITATION_KEY;
  try {
    delete process.env.ASTRA_INVITATION_KEY;
    const attempt = draft();
    const error = await dataOf(await post(list + '/create', attempt), 503);
    assert.equal(error.code, 'SERVICE_UNAVAILABLE');
    assert.equal(await db.invitation.count({ where: { requestId: attempt.requestId } }), 0);
    for (const key of [undefined, randomBytes(32).toString('hex')]) {
      if (key) process.env.ASTRA_INVITATION_KEY = key;
      for (const response of [
        await request(list, { cookie: owner.cookie }),
        await post(list + '/create', body)
      ]) {
        const failure = await dataOf(response, 503);
        assert.ok(!JSON.stringify(failure).includes(item.token));
      }
    }
  } finally {
    process.env.ASTRA_INVITATION_KEY = original;
  }
  assert.ok((await current(item.id)).token === item.token);
});
