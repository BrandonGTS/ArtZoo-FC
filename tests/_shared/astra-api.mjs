import { randomBytes, randomUUID, randomInt } from 'node:crypto';
import { dispatch } from '../../apps/web/server/astra/http.ts';
import { accountData } from '../../apps/web/server/astra/auth/password.ts';

export const appOrigin = 'http://127.0.0.1:3414';
process.env.ARTZOO_DEPLOYMENT_ENV = 'local';
process.env.ARTZOO_PUBLIC_ORIGIN = appOrigin;
for (const key of ['ASTRA_SIGNING_KEY', 'ASTRA_PHONE_KEY', 'ASTRA_INVITATION_KEY'])
  process.env[key] = randomBytes(32).toString('hex');
export const randomPhone = () => '1' + randomInt(3, 10) + randomInt(100000000, 1000000000);
export const randomPassword = () => randomBytes(14).toString('base64url');
export async function makeAccount(
  db,
  {
    role = 'NONE',
    membership = 'MEMBER',
    phone = randomPhone(),
    password = randomPassword(),
    name = '测试' + randomUUID().slice(0, 12),
    location = ['陆行鸟', '红玉海'],
    ...extra
  } = {}
) {
  const common = await accountData({
    phone,
    password,
    confirmPassword: password,
    name,
    location,
    membership
  });
  const account = await db.account.create({ data: { ...common, role, ...extra } });
  return { account, phone, password };
}
export function request(
  path,
  { body, cookie, query, registry, origin = process.env.ARTZOO_PUBLIC_ORIGIN, headers = {}, method } = {}
) {
  const url = new URL('/api/astra/' + path, process.env.ARTZOO_PUBLIC_ORIGIN);
  if (query) url.search = new URLSearchParams(query).toString();
  const write = body !== undefined;
  return dispatch(
    new Request(url, {
      method: method ?? (write ? 'POST' : 'GET'),
      headers: {
        ...(cookie ? { cookie } : {}),
        ...(write ? { origin, 'content-type': 'application/json', 'x-artzoo-request': '1' } : {}),
        ...headers
      },
      body: write ? JSON.stringify({ requestId: randomUUID(), ...body }) : undefined
    }),
    path,
    registry
  );
}
export function cookieOf(response) {
  const value = response.headers.get('set-cookie')?.split(';')[0];
  if (!value) throw new Error('预期服务设置会话 Cookie。');
  return value;
}
export async function login(person) {
  const result = await request('auth/login', { body: { phone: person.phone, password: person.password } });
  if (result.status !== 200) throw Error('登录未成功，HTTP ' + result.status);
  return cookieOf(result);
}
export async function member(db, options) {
  const person = await makeAccount(db, options);
  return { ...person, cookie: await login(person) };
}
export async function dataOf(response, expected = 200) {
  const result = await response.json();
  if (response.status !== expected)
    throw Error(
      'HTTP ' + response.status + ' / ' + (result.error?.code ?? 'UNEXPECTED') + '，预期 ' + expected
    );
  return result.ok ? result.data : result.error;
}
