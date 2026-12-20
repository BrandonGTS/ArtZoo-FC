import { getDatabase, lock, type Tx } from '@artzoo/db/astra';
import { AccountError, validatePassword } from '@artzoo/domain';
import { reject, signed, type Context, type Registry } from '../contract';
import { charge } from '../service';
import { readIdentity, revokeCurrent } from '../session';
import { requireInvitation, useInvitation as consumeInvitation } from './invitations';
import { accountData, hash, matches } from './password';
import { target, type Purpose } from './sms';

function invalid() {
  const message = '验证码错误或已失效，请重新确认。';
  return new AccountError('INVALID_CODE', message, 400, { code: message });
}

async function proof(ctx: Context, purpose: Purpose) {
  const { phoneHash } = await target(ctx, purpose);
  const { code } = ctx.body;
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) throw invalid();
  const pending = await getDatabase().smsCode.findFirst({
    where: { phoneHash, consumedAt: null, purpose },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { id: true, codeHash: true }
  });
  // scrypt happens before acquiring transaction locks, including when there is no pending code.
  const valid = await matches(code, pending?.codeHash);
  return { phoneHash, pending, valid, purpose };
}

type Proof = Awaited<ReturnType<typeof proof>>;
async function verify(tx: Tx, { phoneHash, pending, valid, purpose }: Proof, invitationId: string | null) {
  if (!pending?.codeHash) return invalid();
  const current = await tx.smsCode.findUnique({ where: { id: pending.id } });
  const now = new Date();
  if (
    !current ||
    current.phoneHash !== phoneHash ||
    current.codeHash !== pending.codeHash ||
    current.purpose !== purpose ||
    current.invitationId !== invitationId ||
    current.attempts >= 5 ||
    current.consumedAt ||
    current.expiresAt <= now
  )
    return invalid();
  if (!valid) {
    await tx.smsCode.update({
      where: { id: current.id },
      data: { attempts: { increment: 1 }, consumedAt: current.attempts >= 4 ? now : null }
    });
    // Returning this error allows the transaction to commit the attempt counter.
    return invalid();
  }
  await tx.smsCode.update({ where: { id: current.id }, data: { consumedAt: now } });
}

async function prepareRegistration(ctx: Context) {
  const { phone, password, confirmPassword, name, location } = ctx.body;
  const data = await accountData({ phone, password, confirmPassword, name, location, membership: 'FRIEND' });
  return { data, challenge: await proof(ctx, 'register') };
}
async function register(tx: Tx, ctx: Context) {
  const { data, challenge } = ctx.prepared as Awaited<ReturnType<typeof prepareRegistration>>;
  const invitation = await requireInvitation(tx, ctx.body.token);
  await lock(tx, 'phone:' + challenge.phoneHash);
  const error = await verify(tx, challenge, invitation.id);
  if (error) return error;
  const { phoneHash, world, name } = data;
  if (await tx.account.findUnique({ where: { phoneHash }, select: { id: true } }))
    reject('CONFLICT', '此手机号已注册，请登录。', 409, 'phone');
  if (await tx.account.findUnique({ where: { world_name: { world, name } }, select: { id: true } }))
    reject('CONFLICT', '该服务器已有同名成员。', 409, 'name');
  const { id } = await tx.account.create({
    data: { ...data, membership: invitation.membership, role: 'NONE' },
    select: { id: true }
  });
  await consumeInvitation(tx, invitation, id);
  return { registered: true };
}

async function preparePassword(ctx: Context, purpose: 'reset' | 'change') {
  if (purpose === 'change') await charge([{ key: 'password:' + signed(ctx).id, limit: 10, seconds: 900 }]);
  const password = validatePassword(ctx.body.password, ctx.body.confirmPassword);
  const challenge = await proof(ctx, purpose);
  const { phoneHash } = challenge;
  const account = await getDatabase().account.findUnique({ where: { phoneHash }, select: { id: true } });
  return { challenge, passwordHash: await hash(password), id: account?.id };
}
async function replacePassword(tx: Tx, ctx: Context) {
  const { challenge, passwordHash, id } = ctx.prepared as Awaited<ReturnType<typeof preparePassword>>;
  if (id) await lock(tx, 'account:' + id);
  await lock(tx, 'phone:' + challenge.phoneHash);
  if (challenge.purpose === 'change') {
    await readIdentity(tx, ctx, true);
    if (signed(ctx).id !== id) throw invalid();
  }
  const error = await verify(tx, challenge, null);
  if (error) return error;
  const where = { id, phoneHash: challenge.phoneHash, disabledAt: null };
  if (!id) throw invalid();
  const changed = await tx.account.updateMany({
    where,
    data: { passwordHash, authVersion: { increment: 1 } }
  });
  if (changed.count !== 1) throw invalid();
  await tx.session.updateMany({ where: { accountId: id, revokedAt: null }, data: { revokedAt: new Date() } });
  if (challenge.purpose === 'change') await revokeCurrent(tx, ctx);
  return { changed: true };
}

export const accessRecovery: Registry = {
  'auth/register': { access: 'public', write: true, prepare: prepareRegistration, run: register },
  'auth/reset': {
    access: 'public',
    write: true,
    prepare: (ctx) => preparePassword(ctx, 'reset'),
    run: replacePassword
  },
  'auth/change': {
    access: 'user',
    write: true,
    exclusive: true,
    prepare: (ctx) => preparePassword(ctx, 'change'),
    run: replacePassword
  }
};
