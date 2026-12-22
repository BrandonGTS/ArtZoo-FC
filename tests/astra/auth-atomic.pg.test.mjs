import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { lock, transaction } from '@artzoo/db/astra';
import { beijingDateKey, fromBeijingPicker, toBeijingPicker } from '@artzoo/domain';
import { phoneKey } from '../../apps/web/server/astra/auth/password.ts';
import { conflict } from '../../apps/web/server/astra/contract.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { fingerprint } from '../../apps/web/server/astra/service.ts';
import { dataOf, login, member, randomPassword, randomPhone, request } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { installTestSender } from '../fixtures/astra-sms.mjs';

const register = 'auth/register',
  change = 'auth/change',
  code = 'auth/code';
const deliveries = [];
let db, isolated, owner, restore;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
  restore = installTestSender(async (message) => {
    deliveries.push(message);
  });
});
after(async () => {
  restore?.();
  await isolated?.close();
});

const day = 86400000;
const byPhone = (phone) => phoneKey('+86' + phone);
const post = (path, body, cookie) => request(path, { body, cookie });
const receipts = (body) => db.requestReceipt.count({ where: { requestId: body.requestId } });
const activeCode = (tx, phoneHash) => tx.smsCode.findFirstOrThrow({ where: { phoneHash, consumedAt: null } });
const liveSessions = (tx, accountId) => tx.session.count({ where: { accountId, revokedAt: null } });
const memberState = (tx, id) =>
  tx.account.findUniqueOrThrow({ where: { id }, select: { authVersion: true, passwordHash: true } });
const uses = (tx, invitationId) => tx.invitationUse.count({ where: { invitationId } });
const invitation = (id) => db.invitation.findUniqueOrThrow({ where: { id } });
async function invite(mode = '单次使用', lifetime = day) {
  return dataOf(
    await post(
      'management/invitations/create',
      {
        mode,
        membership: '正式成员',
        expires: toBeijingPicker(Date.now() + lifetime)
      },
      owner.cookie
    )
  );
}

const registrationCode = (phone, invite) => ({ purpose: 'register', phone, token: invite.token });
const changeCode = { purpose: 'change' };
async function credentials(phone, body, cookie) {
  const start = deliveries.length;
  await dataOf(await post(code, body, cookie));
  const sent = deliveries.slice(start).find((m) => m.phone === '+86' + phone && m.purpose === body.purpose);
  assert.ok(sent && /^\d{6}$/.test(sent.code));
  const password = randomPassword();
  return { password, confirmPassword: password, requestId: randomUUID(), code: sent.code };
}
async function applicant(item, name = '并发' + randomUUID().slice(0, 8)) {
  const phone = randomPhone();
  return {
    phone,
    name,
    location: ['陆行鸟', '红玉海'],
    token: item.token,
    ...(await credentials(phone, registrationCode(phone, item)))
  };
}
async function unspent(item, body) {
  const row = await invitation(item.id);
  assert.equal(row.version, item.version);
  assert.equal(row.uses, 0);
  assert.ok(!row.usedAt);
  assert.equal(await uses(db, item.id), 0);
  const phoneHash = byPhone(body.phone);
  assert.equal(await db.account.count({ where: { phoneHash } }), 0);
  const otp = await activeCode(db, phoneHash);
  assert.ok(otp.invitationId === item.id && otp.attempts === 0);
  assert.equal(await receipts(body), 0);
}

test('多次邀请的两份独立注册可同时完成，重试后使用次数、明细和账号一一对应', async () => {
  const item = await invite('多次使用');
  const bodies = await Promise.all([applicant(item), applicant(item)]);
  for (let pass = 0; pass < 2; pass++) {
    const results = await Promise.all(bodies.map((body) => post(register, body)));
    for (const result of results) assert.ok((await dataOf(result)).registered);
    const row = await invitation(item.id);
    assert.equal(row.uses, 2);
    assert.equal(row.version, item.version + 2);
    assert.ok(!row.usedAt);
    assert.equal(await uses(db, item.id), 2);
    for (const body of bodies) {
      const phoneHash = byPhone(body.phone);
      const account = await db.account.findUniqueOrThrow({ where: { phoneHash } });
      assert.ok(account.membership === 'MEMBER' && account.name === body.name);
      assert.equal(
        await db.invitationUse.count({ where: { invitationId: item.id, accountId: account.id } }),
        1
      );
      assert.equal(await db.smsCode.count({ where: { phoneHash, consumedAt: null } }), 0);
      assert.equal(await receipts(body), 1);
    }
  }
});

test('不同邀请并发登记相同区服昵称，冲突方保留原邀请和验证码，可更名补交', async () => {
  const name = '同名' + randomUUID().slice(0, 8);
  const items = await Promise.all([invite(), invite()]);
  const bodies = await Promise.all(items.map((item) => applicant(item, name)));
  const attempts = await Promise.all(bodies.map((body) => post(register, body)));
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  const losing = attempts.findIndex((r) => r.status === 409);
  await unspent(items[losing], bodies[losing]);
  assert.ok((await dataOf(await post(register, { ...bodies[losing], name: name + '新' }))).registered);
  for (const item of items) assert.equal(await uses(db, item.id), 1);
});

async function abortAtEnd(path, body, cookie, check) {
  const endpoint = endpoints[path];
  let reached = false;
  const registry = {
    [path]: {
      ...endpoint,
      async run(tx, ctx) {
        const data = await endpoint.run(tx, ctx);
        reached = await check(tx, data);
        conflict('模拟提交前的事务冲突。');
      }
    }
  };
  const response = await request(path, { body, cookie, registry });
  await dataOf(response, 409);
  assert.ok(reached, '未观察到提交前的全部业务修改');
  assert.ok(!response.headers.has('set-cookie'));
  assert.equal(await receipts(body), 0);
}

test('注册在写入使用记录后回滚时，账号、单次邀请、同邀请其他验证码和回执整体撤销', async () => {
  const item = await invite();
  const [first, second] = await Promise.all([applicant(item), applicant(item)]);
  const where = { invitationId: item.id, consumedAt: null };
  await abortAtEnd(
    register,
    first,
    undefined,
    async (tx, result) =>
      result.registered &&
      (await uses(tx, item.id)) === 1 &&
      (await tx.account.count({ where: { phoneHash: byPhone(first.phone) } })) === 1 &&
      (await tx.smsCode.count({ where })) === 0
  );
  await unspent(item, first);
  await unspent(item, second);
  assert.ok((await dataOf(await post(register, first))).registered);
  assert.equal(await uses(db, item.id), 1);
  assert.equal(await db.smsCode.count({ where }), 0);
});

test('改密在注销设备后回滚，原密码记录、两端会话及验证码全部保留，同号重试只生效一次', async () => {
  const person = await member(db);
  const { account, cookie, phone } = person;
  const other = await login(person);
  const body = await credentials(phone, changeCode, cookie);
  await abortAtEnd(
    change,
    body,
    cookie,
    async (tx, result) =>
      result.changed &&
      (await memberState(tx, account.id)).authVersion === account.authVersion + 1 &&
      (await liveSessions(tx, account.id)) === 0
  );
  const original = await memberState(db, account.id);
  assert.ok(original.passwordHash === account.passwordHash && original.authVersion === account.authVersion);
  assert.equal((await activeCode(db, account.phoneHash)).attempts, 0);
  for (const device of [cookie, other]) {
    const state = await dataOf(await request('session', { cookie: device }));
    assert.ok(state.user?.id === account.id);
  }
  assert.ok((await dataOf(await post(change, body, cookie))).changed);
  assert.equal((await memberState(db, account.id)).authVersion, account.authVersion + 1);
  assert.equal(await liveSessions(db, account.id), 0);
  assert.equal(await receipts(body), 1);
});

// 只推进 Date。用 PostgreSQL 的实际阻塞关系确认请求已到达锁上，不靠 sleep 猜测耗时。
async function crossing(t, key, at, path, body, cookie) {
  const endpoint = endpoints[path];
  const entering = Promise.withResolvers();
  const registry = {
    [path]: {
      ...endpoint,
      async run(tx, ctx) {
        const [row] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`;
        entering.resolve(row.pid);
        return endpoint.run(tx, ctx);
      }
    }
  };
  let pending,
    blocked = false;
  t.mock.timers.enable({ apis: ['Date'], now: at - 1 });
  try {
    await transaction(async (holder) => {
      await lock(holder, key);
      pending = request(path, { body, cookie, registry });
      const pid = await Promise.race([entering.promise, pending.then(() => null)]);
      const until = performance.now() + 4000;
      while (pid && performance.now() < until) {
        const [row] =
          await holder.$queryRaw`SELECT pg_backend_pid() = ANY(pg_blocking_pids(${pid}::integer)) AS waiting`;
        if (row.waiting) {
          blocked = true;
          t.mock.timers.setTime(at);
          break;
        }
        await delay(10);
      }
    });
  } finally {
    if (pending) await pending;
  }
  assert.ok(blocked, '未观察到业务请求等待指定事务锁');
  return pending;
}

test('注册完成邀请校验后等手机号锁，邀请恰好过期时不得创建账号或消耗验证码', async (t) => {
  const item = await invite('单次使用', 120000);
  const body = await applicant(item);
  const response = await crossing(t, 'phone:' + byPhone(body.phone), item.expiresAt, register, body);
  assert.equal((await dataOf(response, 400)).code, 'INVITATION_INVALID');
  await unspent(item, body);
});

test('注册的验证码在等待手机号锁期间过期，已通过的预检查不能替代最终核验', async (t) => {
  const item = await invite();
  const body = await applicant(item);
  const phoneHash = byPhone(body.phone);
  const otp = await activeCode(db, phoneHash);
  const response = await crossing(t, 'phone:' + phoneHash, otp.expiresAt.getTime(), register, body);
  assert.equal((await dataOf(response, 400)).code, 'INVALID_CODE');
  await unspent(item, body);
});

async function shortenSession(account) {
  const at = Date.now() + 120000;
  const { count } = await db.session.updateMany({
    where: { accountId: account.id },
    data: { expiresAt: new Date(at) }
  });
  assert.equal(count, 1);
  return at;
}

test('改密在等待手机号锁时当前会话到期，不能更新口令、消耗验证码或踢出其他设备', async (t) => {
  const person = await member(db);
  const { phone, cookie, account } = person;
  const at = await shortenSession(account);
  const other = await login(person);
  const body = await credentials(phone, changeCode, cookie);
  const response = await crossing(t, 'phone:' + account.phoneHash, at, change, body, cookie);
  await dataOf(response, 401);
  const current = await memberState(db, account.id);
  assert.ok(current.authVersion === account.authVersion && current.passwordHash === account.passwordHash);
  assert.equal((await activeCode(db, account.phoneHash)).attempts, 0);
  assert.equal(await receipts(body), 0);
  assert.ok((await dataOf(await request('session', { cookie: other }))).user?.id === account.id);
});

const daily = (instant) => fingerprint('quota:sms:global:' + beijingDateKey(instant));
const tally = (bucket) => db.rateSample.count({ where: { bucket } });
async function fill(bucket, count, instant) {
  const data = Array.from({ length: count }, () => ({ bucket, createdAt: new Date(instant) }));
  await db.rateSample.createMany({ data });
}

async function notReserved(phoneHash) {
  assert.equal(await db.smsCode.count({ where: { phoneHash } }), 0);
  assert.ok(!deliveries.some((item) => phoneKey(item.phone) === phoneHash));
  for (const unit of ['minute', 'hour', 'day']) {
    assert.equal(await tally(fingerprint('quota:sms:' + unit + ':' + phoneHash)), 0);
  }
}

test('注册短信等到日额度锁时邀请过期，拒绝投递且不留任何短信额度记录', async (t) => {
  const item = await invite('多次使用', 120000);
  const phone = randomPhone();
  const bucket = daily(item.expiresAt - 1);
  const before = await tally(bucket);
  const response = await crossing(t, 'quota:' + bucket, item.expiresAt, code, registrationCode(phone, item));
  assert.equal((await dataOf(response, 400)).code, 'INVITATION_INVALID');
  assert.equal(await tally(bucket), before);
  await notReserved(byPhone(phone));
});

test('改密短信领取日额度时会话刚到期，拒绝投递且不预留额度', async (t) => {
  const { account, cookie } = await member(db);
  const at = await shortenSession(account);
  const bucket = daily(at - 1);
  const before = await tally(bucket);
  await dataOf(await crossing(t, 'quota:' + bucket, at, code, changeCode, cookie), 401);
  assert.equal(await tally(bucket), before);
  await notReserved(account.phoneHash);
});

test('全站当天最后一个短信名额只允许一个账号发出，落选账号不损失手机号额度', async (t) => {
  const users = await Promise.all([member(db), member(db)]);
  const now = Date.now() + 2 * day;
  t.mock.timers.enable({ apis: ['Date'], now });
  const bucket = daily(now);
  await fill(bucket, 199, now);
  const start = deliveries.length;
  const responses = await Promise.all(users.map((item) => post(code, changeCode, item.cookie)));
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 503]);
  const win = responses.findIndex((r) => r.status === 200);
  assert.ok((await dataOf(responses[win])).sent);
  assert.equal((await dataOf(responses[1 - win], 503)).code, 'SMS_UNAVAILABLE');
  assert.equal(await tally(bucket), 200);
  assert.equal(deliveries.length - start, 1);
  assert.ok(deliveries[start].phone === '+86' + users[win].phone);
  assert.ok((await activeCode(db, users[win].account.phoneHash)).codeHash);
  await notReserved(users[1 - win].account.phoneHash);
});

for (const wasFull of [true, false]) {
  test('短信等日额度锁跨北京零点，按新日期决定' + (wasFull ? '放行' : '拒绝'), async (t) => {
    const { account, cookie } = await member(db);
    const target = beijingDateKey(Date.now() + (wasFull ? 4 : 6) * day);
    const at = fromBeijingPicker(target + 'T00:00').getTime();
    const prior = daily(at - 1),
      current = daily(at);
    const start = deliveries.length;
    if (wasFull) await fill(prior, 200, at - 1);
    else await fill(current, 200, at);
    const response = await crossing(t, 'quota:' + prior, at, code, changeCode, cookie);
    if (wasFull) {
      assert.ok((await dataOf(response)).sent);
      assert.equal(deliveries.length - start, 1);
      assert.equal((await activeCode(db, account.phoneHash)).createdAt.getTime(), at);
    } else {
      assert.equal((await dataOf(response, 503)).code, 'SMS_UNAVAILABLE');
      await notReserved(account.phoneHash);
    }
    assert.equal(await tally(prior), wasFull ? 200 : 0);
    assert.equal(await tally(current), wasFull ? 1 : 200);
  });
}
