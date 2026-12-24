import { randomInt } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { getDatabase, lock, type Tx } from '@artzoo/db/astra';
import { AccountError } from '@artzoo/domain';
import { choice, reject, signed, type Context, type Registry } from '../contract';
import { chargeIn, chargeDailyIn } from '../service';
import { readIdentity } from '../session';
import { deliveryMs, productionSender } from './pnvs';
import { requireInvitation } from './invitations';
import { hash, normalizePhone, phoneKey, unseal } from './password';

export type Purpose = 'register' | 'reset' | 'change';
type Sender = (message: { phone: string; code: string; purpose: Purpose }) => Promise<void>;

// Test runners inject an in-memory receiver. HTTP and environment variables cannot supply a code.
const local = globalThis as typeof globalThis & { astraTestSender?: Sender };
function unavailable(): never {
  return reject('SMS_UNAVAILABLE', '短信服务暂不可用，请稍后再试。', 503);
}
function receiver(): Sender {
  if (process.env.ARTZOO_DEPLOYMENT_ENV === 'production') {
    try {
      return productionSender(process.env).send;
    } catch {
      unavailable();
    }
  }
  const db = URL.parse(process.env.ASTRA_DATABASE_URL ?? '');
  const sender = local.astraTestSender;
  if (
    !sender ||
    process.env.ARTZOO_DEPLOYMENT_ENV !== 'local' ||
    !db ||
    !['localhost', '127.0.0.1', '[::1]'].includes(db.hostname) ||
    !/^\/astra_test_[a-z0-9_]+$/.test(db.pathname)
  )
    unavailable();
  return sender;
}

export async function target(ctx: Context, purpose: Purpose) {
  if (purpose === 'change') {
    const { id } = signed(ctx);
    if (ctx.body.phone !== undefined) reject('VALIDATION_ERROR', '改密只使用当前账号绑定的手机号。');
    const { phoneHash, phoneCipher } = await getDatabase().account.findUniqueOrThrow({
      where: { id },
      select: { phoneHash: true, phoneCipher: true }
    });
    const phone = unseal(phoneCipher, 'ASTRA_PHONE_KEY', phoneHash);
    if (phoneKey(phone) !== phoneHash) unavailable();
    return { phone, phoneHash };
  }
  if (ctx.actor) reject('ALREADY_SIGNED_IN', '请先退出当前账号。', 409);
  const phone = normalizePhone(ctx.body.phone);
  return { phone, phoneHash: phoneKey(phone) };
}

async function prepareCode(ctx: Context) {
  const purpose = choice(ctx.body.purpose, ['register', 'reset', 'change'] as const, 'purpose');
  const start = performance.now();
  const recipient = await target(ctx, purpose);
  const send = receiver();
  const privacyWindow = process.env.ARTZOO_DEPLOYMENT_ENV === 'production' ? deliveryMs + 1002 : 1002;
  const code = randomInt(1000000).toString().padStart(6, '0');
  return { ...recipient, purpose, start, privacyWindow, send, code, codeHash: await hash(code) };
}

async function quota(tx: Tx, phoneHash: string) {
  await chargeIn(tx, [
    { key: 'sms:minute:' + phoneHash, limit: 1, seconds: 60 },
    { key: 'sms:hour:' + phoneHash, limit: 5, seconds: 3600 },
    { key: 'sms:day:' + phoneHash, limit: 10, seconds: 86400 }
  ]);
  try {
    const cap = Number(process.env.AUTH_SMS_DAILY_LIMIT ?? 200);
    if (!Number.isInteger(cap) || cap < 1 || cap > 10000) throw Error('SMS_CONFIGURATION');
    await chargeDailyIn(tx, 'sms:global', cap);
  } catch (error) {
    if (error instanceof AccountError && error.status === 429) unavailable();
    throw error;
  }
}

async function reserve(tx: Tx, ctx: Context) {
  const { phone, phoneHash, purpose, start, privacyWindow, send, code, codeHash } = ctx.prepared as Awaited<
    ReturnType<typeof prepareCode>
  >;
  const invitation = purpose === 'register' ? await requireInvitation(tx, ctx.body.token) : null;
  await lock(tx, 'phone:' + phoneHash);
  await quota(tx, phoneHash);
  // Waiting for the phone and rate locks can outlive an invitation or session.
  // A rejection here rolls back the reservations before any delivery.
  if (invitation) await requireInvitation(tx, ctx.body.token);
  if (purpose === 'change') {
    const before = signed(ctx).id;
    await readIdentity(tx, ctx);
    if (signed(ctx).id !== before) reject('SESSION_CHANGED', '登录状态已变化，请刷新。', 401);
  }
  const sendable =
    purpose !== 'reset' ||
    !!(await tx.account.findFirst({
      where: { phoneHash, disabledAt: null },
      select: { id: true }
    }));
  const now = new Date();
  await tx.smsCode.updateMany({
    where: { phoneHash, consumedAt: null },
    data: { consumedAt: now }
  });
  // Only a successful delivery can activate a reservation. A later resend or revocation wins.
  const { id } = await tx.smsCode.create({
    data: {
      phoneHash,
      purpose,
      invitationId: invitation?.id,
      codeHash: '',
      createdAt: now,
      expiresAt: new Date(now.getTime() + 300000),
      consumedAt: sendable ? null : now
    },
    select: { id: true }
  });
  return async () => {
    if (sendable) {
      try {
        await send({ phone, code, purpose });
        await getDatabase().smsCode.updateMany({
          where: { id, consumedAt: null, expiresAt: { gt: new Date() } },
          data: { codeHash }
        });
      } catch {
        await getDatabase().smsCode.updateMany({
          where: { id, consumedAt: null },
          data: { consumedAt: new Date() }
        });
        // A provider error for a registered phone must not reveal that a recipient exists.
        if (purpose !== 'reset') unavailable();
      }
    }
    if (purpose === 'reset') await delay(Math.max(0, Math.ceil(start + privacyWindow - performance.now())));
    return { sent: true };
  };
}

export const codes: Registry = {
  'auth/code': {
    access: 'public',
    write: true,
    receipt: false,
    prepare: prepareCode,
    run: reserve,
    afterCommit: (deliver) => (deliver as Awaited<ReturnType<typeof reserve>>)()
  }
};
