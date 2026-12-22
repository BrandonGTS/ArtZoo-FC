import { calendarKey, lock, lockShared, qqKey, type QqGroup, type Tx } from '@artzoo/db/astra';
import { conflict, forbidden, missing, reject, type Input } from '../contract';
import { fingerprint } from '../service';
import { codeDigest, externalId } from './scope';
import { signUp } from './booking';

export type Reply = { code: string; reply: string | null };
const unavailable: Reply = { code: 'BIND_REJECTED', reply: '绑定未完成，请回到网站检查群和命令是否有效。' };
export function nativeMessage(value: unknown) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.:-]{1,160}$/.test(value))
    reject('VALIDATION_ERROR', '消息编号无效。');
  return value;
}
export function only(body: Input, keys: string[]) {
  if (Object.keys(body).some((key) => !['appId', 'botId', 'groupOpenId', ...keys].includes(key)))
    reject('VALIDATION_ERROR', '请求字段无效。');
}
async function bind(
  tx: Tx,
  group: QqGroup,
  memberHash: string,
  digest: string,
  accountId: string | undefined,
  now: Date
): Promise<Reply> {
  if (!accountId) return unavailable;
  const groupId = group.id;
  const code = await tx.qqCode.findFirst({
    where: {
      digest,
      accountId,
      groupId,
      generation: group.generation,
      usedAt: null,
      canceledAt: null,
      createdAt: { lte: now },
      expiresAt: { gt: now }
    }
  });
  if (!code) return unavailable;
  const session = await tx.session.findFirst({
    where: { tokenHash: code.sessionHash, accountId, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { authVersion: true, account: { select: { authVersion: true, disabledAt: true } } }
  });
  if (!session || session.account.disabledAt || session.authVersion !== session.account.authVersion)
    return unavailable;
  const duplicate = await tx.qqBinding.findFirst({
    where: { groupId, revokedAt: null, OR: [{ accountId }, { memberHash }] },
    select: { id: true }
  });
  if (duplicate) return unavailable;
  await tx.qqCode.update({ where: { id: code.id }, data: { usedAt: now } });
  const binding = await tx.qqBinding.create({ data: { accountId, groupId, memberHash, boundAt: now } });
  await tx.audit.create({
    data: {
      actorId: accountId,
      targetId: binding.id,
      action: 'QQ_BOUND',
      createdAt: now,
      reason: '已核验群内一次性命令',
      after: { groupId, version: binding.version }
    }
  });
  return { code: 'BOUND', reply: '已完成群身份绑定，可回网站查看。' };
}

export async function command(tx: Tx, scope: string, body: Input, clock: () => Date): Promise<Reply> {
  only(body, ['eventId', 'memberOpenId', 'text', 'replyTo']);
  const eventHash = fingerprint('qq-event:' + scope + ':' + nativeMessage(body.eventId));
  const memberHash = fingerprint('qq-member:' + scope + ':' + externalId(body.memberOpenId));
  const text = body.text;
  if (typeof text !== 'string' || Array.from(text).length > 512 || /[\p{C}<>@＠]/u.test(text))
    reject('VALIDATION_ERROR', '命令格式无效。');
  const match = /^绑定 ([a-zA-Z0-9_-]{43})$/.exec(text);
  const replyTo = 'replyTo' in body ? nativeMessage(body.replyTo) : undefined;
  const signature = fingerprint(
    'qq-command:' + JSON.stringify([scope, eventHash, memberHash, text, replyTo])
  );
  // The first lookup is only a lock hint. Always recheck the group, code or
  // binding after the account and calendar have been locked in that order.
  const groupHint = await tx.qqGroup.findUnique({ where: { scope }, select: { id: true } });
  if (!groupHint) missing();
  const groupId = groupHint.id;
  const digest = match ? codeDigest(match[1]!) : null;
  const hint = digest
    ? await tx.qqCode.findFirst({ where: { groupId, digest }, select: { accountId: true } })
    : await tx.qqBinding.findFirst({
        where: { groupId, memberHash, revokedAt: null },
        select: { accountId: true }
      });
  if (hint) await lockShared(tx, 'account:' + hint.accountId);
  if (!digest) await lock(tx, calendarKey);
  await lock(tx, qqKey);
  const now = clock();
  const group = await tx.qqGroup.findUnique({ where: { id: groupId, scope } });
  if (!group) missing();
  if (!group.enabled) forbidden();
  const prior = await tx.qqEvent.findUnique({ where: { groupId_eventHash: { groupId, eventHash } } });
  if (prior) {
    if (prior.signature !== signature) conflict('消息编号与内容不符。');
    return { code: prior.code, reply: null };
  }
  if (match ? replyTo !== undefined : !/^报名(?: [^\s]+)*$/.test(text))
    reject('VALIDATION_ERROR', '请使用绑定或报名命令。');
  const where = { groupId, at: { gt: new Date(now.getTime() - 60000) } };
  if (
    (await tx.qqEvent.count({ where })) >= 10 ||
    (await tx.qqEvent.count({ where: { ...where, memberHash } })) >= 3
  )
    reject('RATE_LIMITED', '群命令过于频繁。', 429);
  const response = digest
    ? await bind(tx, group, memberHash, digest, hint?.accountId, now)
    : await signUp(tx, group, memberHash, hint?.accountId, text, replyTo, now);
  await tx.qqEvent.create({ data: { groupId, eventHash, memberHash, signature, at: now, ...response } });
  return response;
}
