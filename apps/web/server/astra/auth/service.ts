import { getDatabase, lock } from '@artzoo/db/astra';
import { reject, type Context, type Registry } from '../contract';
import { charge } from '../service';
import { createSession, revokeCurrent, session } from '../session';
import { matches, normalizePhone, phoneKey } from './password';

async function prepareLogin(ctx: Context) {
  const phoneHash = phoneKey(normalizePhone(ctx.body.phone));
  const password =
    typeof ctx.body.password === 'string' && ctx.body.password.length <= 128 ? ctx.body.password : '';
  await charge([
    { key: 'login:source:' + ctx.source, limit: 30, seconds: 900 },
    { key: 'login:pair:' + ctx.source + ':' + phoneHash, limit: 10, seconds: 900 },
    { key: 'login:phone:' + phoneHash, limit: 50, seconds: 900 }
  ]);
  const record = await getDatabase().account.findUnique({
    where: { phoneHash },
    select: { id: true, authVersion: true, passwordHash: true }
  });
  const verified = await matches(password, record?.passwordHash);
  return { id: record?.id, authVersion: record?.authVersion, verified };
}
function denied(): never {
  return reject('INVALID_CREDENTIALS', '手机号或密码不正确', 401, 'password');
}

export const authentication: Registry = {
  session: { access: 'public', run: session },
  'auth/login': {
    access: 'public',
    write: true,
    receipt: false,
    prepare: prepareLogin,
    async run(tx, ctx) {
      const prepared = ctx.prepared as Awaited<ReturnType<typeof prepareLogin>>;
      if (!prepared.verified || !prepared.id) denied();
      if (ctx.actor) reject('ALREADY_SIGNED_IN', '请先退出当前账号。', 409);
      await lock(tx, 'account:' + prepared.id);
      const account = await tx.account.findUnique({ where: { id: prepared.id } });
      if (!account || account.authVersion !== prepared.authVersion) denied();
      if (account.disabledAt) reject('ACCOUNT_DISABLED', '账号已停用，请联系管理员。', 403, 'phone');
      return createSession(tx, ctx, account);
    }
  },
  'auth/logout': {
    access: 'public',
    write: true,
    exclusive: true,
    receipt: false,
    async run(tx, ctx) {
      await revokeCurrent(tx, ctx);
      return { signedOut: true };
    }
  }
};
