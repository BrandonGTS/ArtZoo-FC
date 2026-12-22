import { isMemberId } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiRead, apiWrite, errorDetail } from '../client';

export type QqMode = 'off' | 'mock' | 'official';
export type Binding = { id: string; version: number; boundAt: number };
export type Group = { id: string; version: number; name: string; enabled: boolean; binding?: Binding };
export type Waiting = { id: string; groupId: string; expiresAt: number };
export type Issued = Waiting & { now: number; command: string };
export type GroupRecord = { mode: QqMode; now: number; groups: Group[]; pending?: Waiting };
type Operation =
  | { action: 'issue'; groupId: string; version: number }
  | { action: 'unlink'; id: string; version: number; confirmed: true }
  | { action: 'cancel'; id: string };

export const qqId = (id: string) => typeof id === 'string' && isMemberId(id);
export const count = (value: number) => Number.isSafeInteger(value) && value >= 0;
export const validMode = (mode: string) => ['off', 'mock', 'official'].includes(mode);
export const validName = (name: string) =>
  typeof name === 'string' &&
  !!name.trim() &&
  Array.from(name).length <= 40 &&
  !/[@＠\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/u.test(name);
export const qqPath = (viewer: string) => (qqId(viewer) ? 'qq/groups?expectedViewer=' + viewer : null);

export function qqUnavailable(): never {
  throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '暂时无法确认操作结果。' });
}
export function qqConflict(): never {
  throw new AccountApiError({ code: 'CONFLICT', message: '群设置或账号已变化，请重新核对。' });
}

// Never display raw server details here. They may contain external identifiers or command text.
export function qqProblem(code?: string, issuing = false) {
  switch (code) {
    case 'UNAUTHENTICATED':
    case 'SESSION_CHANGED':
    case 'FORBIDDEN':
    case 'ACCOUNT_DISABLED':
      return '登录状态或权限已变化，请重新确认身份。';
    case 'RATE_LIMITED':
      return issuing ? '生成次数已达上限，15 分钟内最多 5 次。' : '操作过于频繁，请稍后重试。';
    case 'NOT_FOUND':
      return '群或绑定记录已不可用，请重新核对。';
    case 'CONFLICT':
      return '记录已变化，请核对最新状态。';
    case 'VALIDATION_ERROR':
      return '请检查填写的内容。';
    default:
      return issuing ? '未能确认生成结果。请先核对绑定进度，需要时重新生成。' : '暂时无法确认结果，请重试。';
  }
}

function checkWaiting(pending: Waiting) {
  return qqId(pending.id) && qqId(pending.groupId) && count(pending.expiresAt);
}
export async function readGroups(
  path: string,
  signal: AbortSignal,
  read = apiRead<GroupRecord>
): Promise<GroupRecord> {
  const data = await read(path, signal);
  signal.throwIfAborted();
  if (!data || !validMode(data.mode) || !count(data.now) || !Array.isArray(data.groups)) qqUnavailable();
  const ids = new Set<string>();
  const groups = data.groups.map((group) => {
    if (
      !group ||
      !qqId(group.id) ||
      ids.has(group.id) ||
      !validName(group.name) ||
      !count(group.version) ||
      typeof group.enabled !== 'boolean' ||
      (!group.enabled && !group.binding)
    )
      qqUnavailable();
    ids.add(group.id);
    const { id, version, enabled, name, binding } = group;
    if (binding && (!qqId(binding.id) || !count(binding.version) || !count(binding.boundAt))) qqUnavailable();
    return {
      id,
      version,
      enabled,
      name,
      ...(binding ? { binding: { id: binding.id, version: binding.version, boundAt: binding.boundAt } } : {})
    };
  });
  const pending = data.pending;
  if (pending && !checkWaiting(pending)) qqUnavailable();
  return {
    mode: data.mode,
    now: data.now,
    groups,
    ...(pending
      ? { pending: { id: pending.id, groupId: pending.groupId, expiresAt: pending.expiresAt } }
      : {})
  };
}

export function livePending(data?: GroupRecord) {
  const value = data?.pending;
  if (!data || !value || data.mode === 'off' || value.expiresAt <= data.now) return;
  if (data.groups.some((g) => g.enabled && !g.binding && g.id === value.groupId)) return value;
}

export function visibleCommand(receipt: Issued | undefined, current: Waiting | undefined) {
  if (
    !receipt ||
    !current ||
    receipt.id !== current.id ||
    receipt.groupId !== current.groupId ||
    receipt.expiresAt !== current.expiresAt
  )
    return;
  return receipt.command;
}

export function canIssue(data: GroupRecord, groupId: string, version: number) {
  return (
    data.mode !== 'off' &&
    data.groups.some((g) => g.id === groupId && g.enabled && !g.binding && g.version === version)
  );
}

export function qqWriter(owner: string, write = apiWrite<{ id: string } | Issued>) {
  let sending = false;
  let attempt: { body: string; key: string } | undefined;
  return async (expectedViewer: string, data: GroupRecord, operation: Operation) => {
    if (sending || !qqId(owner) || expectedViewer !== owner) qqConflict();
    const { action } = operation;
    if (operation.action === 'issue') {
      if (!canIssue(data, operation.groupId, operation.version)) qqConflict();
    } else if (operation.action === 'cancel') {
      if (livePending(data)?.id !== operation.id) qqConflict();
    } else if (
      operation.action !== 'unlink' ||
      !operation.confirmed ||
      !data.groups.some((g) => g.binding?.id === operation.id && g.binding?.version === operation.version)
    )
      qqConflict();

    const body =
      operation.action === 'issue'
        ? { groupId: operation.groupId, version: operation.version, expectedViewer }
        : operation.action === 'cancel'
          ? { id: operation.id, expectedViewer }
          : { id: operation.id, version: operation.version, confirmed: true, expectedViewer };
    const identity = action + JSON.stringify(body);
    // Issue responses are single-read only. A deliberate replacement gets a new request id.
    if (action === 'issue' || attempt?.body !== identity)
      attempt = { body: identity, key: crypto.randomUUID() };
    sending = true;
    try {
      const saved = await write('qq/' + action, body, attempt.key);
      if (!saved || !qqId(saved.id)) qqUnavailable();
      if (operation.action === 'issue') {
        if (
          !('command' in saved) ||
          !checkWaiting(saved) ||
          saved.groupId !== operation.groupId ||
          !count(saved.now) ||
          saved.expiresAt <= saved.now ||
          saved.expiresAt - saved.now > 300000 ||
          typeof saved.command !== 'string' ||
          !/^绑定 [A-Za-z0-9_-]{43}$/.test(saved.command)
        )
          qqUnavailable();
        return {
          id: saved.id,
          groupId: saved.groupId,
          expiresAt: saved.expiresAt,
          now: saved.now,
          command: saved.command
        };
      }
      if (saved.id !== operation.id) qqUnavailable();
    } catch (error) {
      if (['CONFLICT', 'NOT_FOUND', 'SESSION_CHANGED'].includes(errorDetail(error).code)) attempt = undefined;
      throw error;
    } finally {
      sending = false;
    }
  };
}
export type QqOperation = Operation;
