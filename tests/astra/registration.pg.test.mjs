import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { toBeijingPicker } from '@artzoo/domain';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  dataOf,
  login,
  makeAccount,
  member,
  randomPassword,
  randomPhone,
  request
} from '../_shared/astra-api.mjs';
import { installTestSender } from '../../apps/web/server/astra/auth/sms.ts';

let isolated, db, owner, admin, restore;
const deliveries = [];
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  admin = await member(db, { role: 'ADMIN' });
  restore = installTestSender(async ({ phone, purpose, code }) => {
    deliveries.push({ phone, purpose, code });
  });
});
after(async () => {
  restore?.();
  await isolated?.close();
});

const post = (path, body, cookie) => request(path, { body, cookie });
const send = (phone, token) => post('auth/code', { purpose: 'register', phone, token });
const create = (body, cookie) => post('management/invitations/create', body, cookie);
const revoke = (invite, cookie) =>
  post(
    'management/invitations/revoke',
    {
      id: invite.id,
      version: invite.version,
      reason: '收回尚未完成的测试邀请'
    },
    cookie
  );
function invitationDraft(extra = {}) {
  return {
    membership: '其他亲友',
    mode: '单次使用',
    expires: toBeijingPicker(Date.now() + 86_400_000),
    ...extra
  };
}
async function invite(extra) {
  const value = await dataOf(await create(invitationDraft(extra), owner.cookie));
  assert.ok(
    value.id && typeof value.token === 'string' && value.token.length >= 40,
    'missing invite credential'
  );
  return value;
}
const record = (item) => db.invitation.findUniqueOrThrow({ where: { id: item.id } });
async function checkUses(invitation, count) {
  const row = await record(invitation);
  assert.equal(row.uses, count);
  assert.equal(await db.invitationUse.count({ where: { invitationId: invitation.id } }), count);
  assert.ok(!row.single || Boolean(row.usedAt) === (count === 1), 'invitation counters disagree');
}
async function applicant(
  invitation,
  { phone = randomPhone(), name = '测试' + randomUUID().slice(0, 12) } = {}
) {
  const before = deliveries.length;
  const sent = await dataOf(await send(phone, invitation.token));
  assert.ok(sent.sent === true);
  const message = deliveries[before];
  assert.ok(
    deliveries.length === before + 1 && message?.phone === '+86' + phone && message.purpose === 'register'
  );
  assert.ok(/^\d{6}$/.test(message.code));
  const password = randomPassword();
  return {
    name,
    phone,
    code: message.code,
    password,
    confirmPassword: password,
    location: ['陆行鸟', '红玉海'],
    token: invitation.token,
    requestId: randomUUID()
  };
}
async function register(body, expected = 200) {
  const response = await post('auth/register', body);
  assert.ok(!response.headers.has('set-cookie'), 'registration must not sign in automatically');
  const data = await dataOf(response, expected);
  if (expected === 200) assert.ok(data.registered === true);
  return data;
}
async function invalidInvite(response) {
  const failure = await dataOf(response, 400);
  assert.ok(failure.code === 'INVITATION_INVALID');
}

test('only super admins may create or revoke invitations, and retries do not mint a second token', async () => {
  const draft = invitationDraft({ requestId: randomUUID() });
  await dataOf(await request('management/invitations', { cookie: admin.cookie }), 403);
  await dataOf(await request('management/invitations'), 401);
  await dataOf(await create(draft), 401);
  await dataOf(await create(draft, admin.cookie), 403);
  await dataOf(await create({ ...draft, expires: toBeijingPicker(Date.now() - 60_000) }, owner.cookie), 400);
  const first = await dataOf(await create(draft, owner.cookie));
  const again = await dataOf(await create(draft, owner.cookie));
  assert.ok(
    first.id === again.id && !!first.token && first.token === again.token,
    'creation was not idempotent'
  );
  assert.equal(await db.invitation.count({ where: { requestId: draft.requestId } }), 1);
  const publicView = await dataOf(await post('auth/invitation', { token: first.token }));
  assert.ok(
    publicView.status === '可使用' && publicView.membership === '其他亲友' && !('token' in publicView)
  );
  const listed = await dataOf(await request('management/invitations', { cookie: owner.cookie }));
  assert.ok(
    listed.some((item) => item.id === first.id && item.token === first.token),
    'owner cannot reopen an active invitation'
  );
  const row = await record(first);
  assert.ok(row.single && row.membership === 'FRIEND' && row.authorId === owner.account.id);
  assert.ok(toBeijingPicker(row.expiresAt) === draft.expires);
  assert.ok(!JSON.stringify(row).includes(first.token), 'plain invitation token in storage');
  await dataOf(await revoke(first, admin.cookie), 403);
  await dataOf(await revoke(first), 401);
  assert.ok((await record(first)).revokedAt === null);
  await dataOf(await revoke({ ...first, version: first.version + 1 }, owner.cookie), 409);
  await dataOf(await revoke(first, owner.cookie));
  const ended = await dataOf(await create(draft, owner.cookie));
  assert.ok(ended.status === '已撤回' && !ended.token);
  assert.ok((await dataOf(await post('auth/invitation', { token: first.token }))).status === '已撤回');
  assert.ok((await record(first)).revokedAt !== null);
  const audit = await db.audit.findMany({ where: { targetId: first.id } });
  const receipts = await db.requestReceipt.findMany({ where: { requestId: draft.requestId } });
  assert.ok(!JSON.stringify([audit, receipts]).includes(first.token), 'plain token in audit or receipt');
});

test('concurrent applicants on one single-use invitation have exactly one committed winner', async () => {
  const invitation = await invite({ membership: '正式成员' });
  const first = await applicant(invitation);
  const second = await applicant(invitation);
  const requests = [first, second];
  const responses = await Promise.all(requests.map((body) => post('auth/register', body)));
  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 400]);
  const win = responses.findIndex((r) => r.status === 200);
  const winner = requests[win];
  assert.ok((await dataOf(responses[win])).registered === true);
  await invalidInvite(responses[1 - win]);
  assert.ok(responses.every((r) => !r.headers.has('set-cookie')));
  await checkUses(invitation, 1);
  const accounts = await db.account.findMany({ where: { name: { in: requests.map((row) => row.name) } } });
  assert.equal(accounts.length, 1);
  assert.ok(
    accounts[0].name === winner.name && accounts[0].membership === 'MEMBER' && accounts[0].role === 'NONE'
  );
  await register(winner);
  await register({ ...winner, name: winner.name + '改' }, 409);
  await checkUses(invitation, 1);
  const prior = deliveries.length;
  await invalidInvite(await send(randomPhone(), invitation.token));
  assert.equal(deliveries.length, prior);
  const cookie = await login(winner);
  const me = await dataOf(await request('session', { cookie }));
  assert.ok(me.user.id === accounts[0].id);
});

test('multi-use registrations bind membership to the invite and the request number to the original action', async () => {
  const invitation = await invite({ mode: '多次使用' });
  const first = await applicant(invitation);
  const second = await applicant(invitation);
  const spoofed = { ...first, role: 'SUPER_ADMIN', membership: '正式成员' };
  await Promise.all([register(spoofed), register(spoofed)]);
  await checkUses(invitation, 1);
  await register(second);
  await checkUses(invitation, 2);
  const row = await record(invitation);
  assert.ok(!row.single);
  const accounts = await db.account.findMany({ where: { name: { in: [first.name, second.name] } } });
  assert.ok(accounts.length === 2 && accounts.every((a) => a.role === 'NONE' && a.membership === 'FRIEND'));
  const receipts = await db.requestReceipt.findMany({
    where: { requestId: { in: [first.requestId, second.requestId] } }
  });
  assert.equal(receipts.length, 2);
  assert.ok(receipts.every((r) => r.result?.registered === true && Object.keys(r.result).length === 1));
  const stored = JSON.stringify([accounts, receipts]);
  assert.ok(
    [first.phone, first.token, first.password, second.phone, second.password].every(
      (value) => !stored.includes(value)
    )
  );
  await dataOf(await revoke(row, owner.cookie));
  const prior = deliveries.length;
  await invalidInvite(await send(randomPhone(), invitation.token));
  assert.equal(deliveries.length, prior);
  assert.ok(await login(first));
  await checkUses(invitation, 2);
});

test('unknown, expired and revoked invitations cannot reserve SMS or use a previously sent code', async () => {
  const unknown = randomBytes(32).toString('base64url');
  const start = deliveries.length;
  await invalidInvite(await send(randomPhone(), unknown));
  assert.equal(deliveries.length, start);
  for (const state of ['expired', 'revoked']) {
    const invitation = await invite();
    const body = await applicant(invitation);
    if (state === 'expired') {
      const end = Date.now() - 1000;
      await db.invitation.update({
        where: { id: invitation.id },
        data: {
          createdAt: new Date(end - 86_400_000),
          expiresAt: new Date(end)
        }
      });
    } else {
      await dataOf(await revoke(invitation, owner.cookie));
    }
    const before = deliveries.length;
    await invalidInvite(await send(randomPhone(), invitation.token));
    assert.equal(deliveries.length, before);
    await invalidInvite(await post('auth/register', body));
    await checkUses(invitation, 0);
    assert.equal(await db.account.count({ where: { name: body.name } }), 0);
  }
});

test('an OTP is scoped to the recipient, purpose and original invitation', async () => {
  const first = await invite();
  const second = await invite();
  const body = await applicant(first);
  await register({ ...body, token: second.token }, 400);
  await register({ ...body, phone: randomPhone() }, 400);
  await dataOf(
    await post('auth/reset', {
      phone: body.phone,
      password: body.password,
      confirmPassword: body.password,
      code: body.code
    }),
    400
  );
  await checkUses(first, 0);
  await checkUses(second, 0);
  await register(body);
  await checkUses(first, 1);
  await checkUses(second, 0);
});

test('invalid registration data cannot consume a reserved invitation or a usable code', async () => {
  const invitation = await invite();
  const before = deliveries.length;
  await dataOf(await send('not-a-number', invitation.token), 400);
  assert.equal(deliveries.length, before);
  const body = await applicant(invitation);
  for (const invalid of [
    { name: ' ' },
    { name: '测'.repeat(31) },
    { location: ['陆行鸟', '不存在的服务器'] },
    { password: 'short', confirmPassword: 'short' },
    { password: '多字节密码的无效样例', confirmPassword: '多字节密码的无效样例' },
    { confirmPassword: randomPassword() }
  ])
    await register({ ...body, ...invalid }, 400);
  await checkUses(invitation, 0);
  const code = await db.smsCode.findFirstOrThrow({ where: { invitationId: invitation.id } });
  assert.ok(code.consumedAt === null && code.attempts === 0);
  assert.ok(code.codeHash !== body.code && code.expiresAt.getTime() - code.createdAt.getTime() === 300_000);
  await register(body);
  await checkUses(invitation, 1);
});

test('duplicate phone and nickname conflicts do not spend the link or invalidate a correct OTP', async () => {
  const existing = await makeAccount(db);
  const invitation = await invite();
  const taken = await applicant(invitation, { phone: existing.phone });
  await register(taken, 409);
  await checkUses(invitation, 0);
  const sameName = await applicant(invitation, { name: existing.account.name });
  await register(sameName, 409);
  await checkUses(invitation, 0);
  const pending = await db.smsCode.findMany({ where: { invitationId: invitation.id } });
  assert.ok(pending.length === 2 && pending.every((row) => row.consumedAt === null));
  await register({ ...sameName, name: sameName.name + '新' });
  await checkUses(invitation, 1);
});
