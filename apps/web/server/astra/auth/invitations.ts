import { randomBytes, randomUUID } from 'node:crypto';
import { lock, type Invitation, type Tx } from '@artzoo/db/astra';
import { fromBeijingPicker } from '@artzoo/domain';
import {
  assertVersion,
  choice,
  conflict,
  id,
  missing,
  page,
  paged,
  reject,
  signed,
  text,
  type Context,
  type Registry
} from '../contract';
import { digest, seal, unseal } from './password';

const key = 'ASTRA_INVITATION_KEY';
const include = { author: { select: { name: true } } } as const;
const publicFields = { membership: true, revokedAt: true, usedAt: true, expiresAt: true } as const;
type PublicFields = Pick<Invitation, keyof typeof publicFields>;
const membership = (row: PublicFields) => (row.membership === 'MEMBER' ? '正式成员' : '其他亲友');

function status(row: PublicFields | null) {
  if (!row) return '无效';
  if (row.revokedAt) return '已撤回';
  if (row.usedAt) return '已使用';
  return row.expiresAt.getTime() <= Date.now() ? '已过期' : '可使用';
}

function invalid(state: string): never {
  return reject('INVITATION_INVALID', '邀请链接' + state + '，请联系管理员。', 400, 'token');
}

function hashOf(token: unknown) {
  return typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token) ? digest(token) : null;
}

// The lookup only establishes the lock key. Check the live row after acquiring it.
export async function requireInvitation(tx: Tx, token: unknown) {
  const tokenHash = hashOf(token);
  if (!tokenHash) invalid('无效');
  const found = await tx.invitation.findUnique({ where: { tokenHash }, select: { id: true } });
  if (!found) invalid('无效');
  await lock(tx, 'invitation:' + found.id);
  const row = await tx.invitation.findUnique({ where: { id: found.id } });
  if (!row || row.tokenHash !== tokenHash) invalid('无效');
  const state = status(row);
  if (state !== '可使用') invalid(state);
  return row;
}

function invalidateCodes(tx: Tx, invitationId: string, consumedAt: Date) {
  return tx.smsCode.updateMany({ where: { invitationId, consumedAt: null }, data: { consumedAt } });
}

// Called in the same transaction as requireInvitation and account creation.
export async function useInvitation(tx: Tx, invitation: Invitation, accountId: string) {
  const { id, version, single } = invitation;
  const now = new Date();
  const result = await tx.invitation.updateMany({
    where: { id, version, revokedAt: null, usedAt: null, expiresAt: { gt: now } },
    data: { uses: { increment: 1 }, version: { increment: 1 }, ...(single ? { usedAt: now } : {}) }
  });
  if (result.count !== 1) invalid('无效');
  await tx.invitationUse.create({ data: { invitationId: id, accountId } });
  if (single) await invalidateCodes(tx, id, now);
}

function reveal(row: Invitation) {
  try {
    const token = unseal(row.tokenCipher, key, row.id + ':' + row.tokenHash);
    if (hashOf(token) === row.tokenHash) return token;
  } catch {
    // Authentication failures must not expose ciphertext or key material.
  }
  return reject('SERVICE_UNAVAILABLE', '邀请链接暂时无法读取，请检查邀请服务配置。', 503);
}

function present(row: Invitation & { author: { name: string } }) {
  const state = status(row);
  return {
    id: row.id,
    author: row.author.name,
    version: row.version,
    createdAt: row.createdAt.getTime(),
    expiresAt: row.expiresAt.getTime(),
    usedAt: row.usedAt?.getTime(),
    revokedAt: row.revokedAt?.getTime(),
    membership: membership(row),
    mode: row.single ? '单次使用' : '多次使用',
    uses: row.uses,
    status: state,
    token: state === '可使用' ? reveal(row) : ''
  };
}

function expiry(value: unknown) {
  if (typeof value === 'string') {
    try {
      return fromBeijingPicker(value);
    } catch {
      /* Use the same field error for invalid calendar dates and invalid formats. */
    }
  }
  return reject('VALIDATION_ERROR', '请填写有效的北京时间。', 400, 'expires');
}

async function create(tx: Tx, ctx: Context) {
  const authorId = signed(ctx).id;
  const { body, requestId } = ctx;
  const membership =
    choice(
      body.membership === undefined ? '其他亲友' : body.membership,
      ['其他亲友', '正式成员'],
      'membership'
    ) === '正式成员'
      ? 'MEMBER'
      : 'FRIEND';
  const single =
    choice(body.mode === undefined ? '单次使用' : body.mode, ['单次使用', '多次使用'], 'mode') === '单次使用';
  const expiresAt = expiry(body.expires);

  // Use the invitation itself as the request record. Never persist the returned bearer token.
  await lock(tx, 'invitation-create:' + requestId);
  const prior = await tx.invitation.findUnique({ where: { requestId } });
  if (prior) {
    if (
      prior.authorId !== authorId ||
      prior.membership !== membership ||
      prior.single !== single ||
      prior.expiresAt.getTime() !== expiresAt.getTime()
    )
      conflict('该请求编号已用于其他邀请。');
    await lock(tx, 'invitation:' + prior.id);
    return present(await tx.invitation.findUniqueOrThrow({ where: { id: prior.id }, include }));
  }
  const createdAt = new Date();
  if (expiresAt <= createdAt) reject('VALIDATION_ERROR', '请选择晚于当前时间的有效期。', 400, 'expires');
  const id = randomUUID();
  const token = randomBytes(32).toString('base64url');
  const tokenHash = digest(token);
  const tokenCipher = seal(token, key, id + ':' + tokenHash);
  const row = await tx.invitation.create({
    data: { id, requestId, authorId, membership, single, createdAt, expiresAt, tokenHash, tokenCipher },
    include
  });
  await tx.audit.create({
    data: {
      actorId: authorId,
      targetId: id,
      action: 'INVITATION_CREATED',
      reason: '创建邀请',
      after: { membership, single, expiresAt: expiresAt.toISOString() }
    }
  });
  return present(row);
}

async function revoke(tx: Tx, ctx: Context) {
  const actorId = signed(ctx).id;
  const targetId = id(ctx.body.id);
  const reason = ctx.body.reason === undefined ? '' : text(ctx.body.reason, 'reason', 1000, 0);
  await lock(tx, 'invitation:' + targetId);
  const row = await tx.invitation.findUnique({ where: { id: targetId } });
  if (!row) missing();
  assertVersion(ctx.body.version, row.version);
  if (
    /[\u0080-\u009f\u202a-\u202e\u2066-\u2069]/u.test(reason) ||
    /\/invite\/[A-Za-z0-9_-]{43}/.test(reason) ||
    reason.match(/[A-Za-z0-9_-]{43}/g)?.some((value) => digest(value) === row.tokenHash)
  )
    reject('VALIDATION_ERROR', '撤回原因中不能包含邀请链接、令牌或特殊控制字符。', 400, 'reason');
  if (status(row) !== '可使用') conflict('此邀请已失效，请刷新后重试。');
  const revokedAt = new Date();
  const saved = await tx.invitation.update({
    where: { id: targetId },
    data: { revokedAt, version: { increment: 1 } }
  });
  await invalidateCodes(tx, targetId, revokedAt);
  await tx.audit.create({
    data: {
      actorId,
      targetId,
      action: 'INVITATION_REVOKED',
      reason: reason || '撤回邀请',
      before: { version: row.version, uses: row.uses },
      after: { version: saved.version, revokedAt: revokedAt.toISOString() }
    }
  });
  return { id: targetId, version: saved.version, revokedAt: revokedAt.getTime() };
}

export const invitations: Registry = {
  'management/invitations': {
    access: 'owner',
    async run(tx, ctx) {
      const options = page(ctx.query);
      const rows = await tx.invitation.findMany({
        ...options,
        include,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }]
      });
      const { items, next } = paged(rows, options.take);
      if (next) ctx.headers.set('X-Astra-Next-Cursor', next);
      return items.map(present);
    }
  },
  'management/invitations/create': { access: 'owner', write: true, receipt: false, run: create },
  'management/invitations/revoke': { access: 'owner', write: true, run: revoke },
  'auth/invitation': {
    access: 'public',
    write: true,
    receipt: false,
    async run(tx, ctx) {
      const tokenHash = hashOf(ctx.body.token);
      const row = tokenHash
        ? await tx.invitation.findUnique({ where: { tokenHash }, select: publicFields })
        : null;
      const state = status(row);
      return row && state === '可使用' ? { status: state, membership: membership(row) } : { status: state };
    }
  }
};
