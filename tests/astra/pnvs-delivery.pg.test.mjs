import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import { toBeijingPicker } from '@artzoo/domain';
import { member, request, dataOf, randomPassword, randomPhone, login } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { installTestSender } from '../fixtures/astra-sms.mjs';
import { createAliyunSms } from '../../apps/web/server/astra/auth/pnvs.ts';
import { matches, phoneKey } from '../../apps/web/server/astra/auth/password.ts';

let isolated, db, owner;
const receiver = (test, transport) => {
  const adapter = createAliyunSms(
    {
      accessKeyId: 'syntheticId',
      accessKeySecret: 'synthetic',
      signName: '测试',
      registerTemplateCode: '100001',
      resetTemplateCode: '100003'
    },
    transport
  );
  test.after(installTestSender(adapter.send));
};
const command = (path, body, cookie) => request('auth/' + path, { body, cookie });
const invitation = async () =>
  dataOf(
    await request('management/invitations/create', {
      body: { expires: toBeijingPicker(Date.now() + 86400000) },
      cookie: owner.cookie
    })
  );
const record = (phone) =>
  db.smsCode.findFirstOrThrow({
    where: { phoneHash: phoneKey('+86' + phone) },
    orderBy: { createdAt: 'desc' }
  });
async function drift() {
  await db.rateSample.updateMany({ data: { createdAt: new Date(Date.now() - 3_600_000) } });
}
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => {
  await isolated?.close();
});
test('registration, recovery and authenticated change use the same signed adapter and real session revocation', async (t) => {
  const phone = randomPhone();
  let password = randomPassword();
  const messages = [];
  receiver(t, async (url, init) => {
    const q = new URL(url).searchParams;
    assert.ok(
      init.method === 'POST' &&
        init.redirect === 'error' &&
        init.headers.Authorization.startsWith('ACS3-HMAC-SHA256 ')
    );
    assert.ok(q.get('PhoneNumber') === phone);
    const code = JSON.parse(q.get('TemplateParam')).code;
    const pending = await record(phone);
    assert.ok(pending.codeHash === '' && !pending.consumedAt);
    messages.push({ code, template: q.get('TemplateCode') });
    return Response.json({ Code: 'OK', Success: true, Model: { VerifyCode: 'ignored' } });
  });
  const { token } = await invitation();
  let cookie;
  for (const [n, purpose] of ['register', 'reset', 'change'].entries()) {
    if (n) await drift();
    const sent = await dataOf(
      await command(
        'code',
        { purpose, phone: n === 2 ? undefined : phone, token: n ? undefined : token },
        n === 2 ? cookie : undefined
      )
    );
    assert.ok(sent.sent === true && Object.keys(sent).length === 1);
    assert.equal(messages.length, n + 1);
    const { code, template } = messages[n];
    assert.equal(template, n ? '100003' : '100001');
    const row = await record(phone);
    assert.ok(
      row.purpose === purpose &&
        !row.consumedAt &&
        row.codeHash !== code &&
        (await matches(code, row.codeHash))
    );
    password = randomPassword();
    const patch = n
      ? n === 1
        ? { phone }
        : {}
      : { phone, token, location: ['陆行鸟', '红玉海'], name: '隔离验证' };
    const result = await command(
      purpose,
      { ...patch, password, confirmPassword: password, code },
      n === 2 ? cookie : undefined
    );
    assert.equal(result.status, 200);
    if (cookie) assert.equal((await request('inbox', { cookie })).status, 401);
    cookie = await login({ phone, password });
    assert.equal((await request('inbox', { cookie })).status, 200);
  }
  assert.equal(await db.smsCode.count({ where: { consumedAt: null } }), 0);
});

test('uncertain delivery is never retried and the code cannot be used, unknown recovery remains indistinguishable', async (t) => {
  let calls = 0;
  receiver(t, async (url) => {
    calls++;
    throw new Error('private ' + url);
  });
  const phone = randomPhone(),
    { token } = await invitation();
  const rejected = await command('code', { purpose: 'register', phone, token });
  assert.equal(rejected.status, 503);
  const content = await rejected.text();
  assert.ok(!content.includes(phone) && !content.includes('private') && !content.includes('TemplateParam'));
  const row = await record(phone);
  assert.ok(row.consumedAt && row.codeHash === '');
  assert.equal(calls, 1);
  const existing = await member(db);
  const absent = randomPhone();
  const send = async (n) => dataOf(await command('code', { purpose: 'reset', phone: n }));
  const [known, unknown] = await Promise.all([send(existing.phone), send(absent)]);
  assert.ok(known.sent && JSON.stringify(known) === JSON.stringify(unknown));
  assert.equal(calls, 2);
  for (const value of [existing.phone, absent]) {
    const code = await record(value);
    assert.ok(code.consumedAt && code.codeHash === '');
  }
});
