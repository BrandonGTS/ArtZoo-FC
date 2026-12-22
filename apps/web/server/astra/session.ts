import { randomBytes } from 'node:crypto';
import { lock, lockShared, type Account, type Tx } from '@artzoo/db/astra';
import { digest } from './auth/password';
import { reject, type Context } from './contract';

export const sessionSeconds = 30 * 86400;
const fields = {
  id: true,
  name: true,
  membership: true,
  version: true,
  role: true,
  disabledAt: true,
  authVersion: true
} as const;

export function publicPerson(
  account: Pick<
    Account,
    | 'id'
    | 'name'
    | 'region'
    | 'world'
    | 'membership'
    | 'jobs'
    | 'bio'
    | 'avatar'
    | 'cover'
    | 'coverX'
    | 'coverY'
  >
) {
  return {
    id: account.id,
    name: account.name,
    location: [account.region, account.world],
    membership: account.membership === 'MEMBER' ? '正式成员' : '其他亲友',
    jobs: account.jobs,
    bio: account.bio,
    avatar: account.avatar,
    cover: account.cover,
    coverX: account.coverX,
    coverY: account.coverY
  };
}
// A stale role on a non-member must never grant access, including after a fresh sign-in.
function currentRole(account: Pick<Account, 'membership' | 'role'>) {
  return account.membership === 'MEMBER' ? account.role : 'NONE';
}
export function sessionUser(account: Account) {
  return {
    ...publicPerson(account),
    role: currentRole(account),
    version: account.version,
    phoneTail: account.phoneTail
  };
}
function cookie(ctx: Context, token: string, maxAge: number) {
  const { secure } = ctx;
  ctx.headers.set(
    'Set-Cookie',
    (secure ? '__Host-' : '') +
      'astra-session=' +
      token +
      '; Path=/; Max-Age=' +
      maxAge +
      '; HttpOnly; SameSite=Lax' +
      (secure ? '; Secure' : '')
  );
}
export async function readIdentity(tx: Tx, ctx: Context, exclusive = false) {
  ctx.actor = null;
  delete ctx.interruption;
  if (!ctx.credential) return;
  const tokenHash = digest(ctx.credential);
  const identity = await tx.session.findUnique({ where: { tokenHash }, select: { accountId: true } });
  if (identity) {
    await (exclusive ? lock : lockShared)(tx, 'account:' + identity.accountId);
    const current = await tx.session.findUnique({
      where: { tokenHash },
      include: { account: { select: fields } }
    });
    if (current?.account.disabledAt) {
      ctx.interruption = 'disabled';
      return;
    }
    if (
      current &&
      !current.revokedAt &&
      current.expiresAt.getTime() > Date.now() &&
      current.authVersion === current.account.authVersion
    ) {
      const { id, name, membership, version } = current.account;
      ctx.actor = { id, role: currentRole(current.account), name, membership, version };
      return;
    }
  }
  ctx.interruption = 'expired';
}
export async function revokeCurrent(tx: Tx, ctx: Context) {
  if (ctx.credential)
    await tx.session.updateMany({
      where: { tokenHash: digest(ctx.credential), revokedAt: null },
      data: { revokedAt: ctx.now }
    });
  cookie(ctx, '', 0);
}
export async function createSession(tx: Tx, ctx: Context, account: Account) {
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(ctx.now.getTime() + sessionSeconds * 1000);
  await tx.session.create({
    data: {
      accountId: account.id,
      tokenHash: digest(token),
      authVersion: account.authVersion,
      createdAt: ctx.now,
      expiresAt
    }
  });
  cookie(ctx, token, sessionSeconds);
  return { user: sessionUser(account), expiresAt };
}
export async function session(tx: Tx, ctx: Context) {
  if (!ctx.actor) {
    const marker = await tx.astraSystem.findUnique({ where: { marker: 'astra' } });
    if (!marker) reject('SERVICE_UNAVAILABLE', '服务暂时不可用。', 503);
    if (ctx.credential) cookie(ctx, '', 0);
    return { user: null, interruption: ctx.interruption };
  }
  const account = await tx.account.findUniqueOrThrow({ where: { id: ctx.actor.id } });
  return { user: sessionUser(account) };
}
