import { apiRead, apiWrite, errorDetail } from '../client';
import {
  count,
  qqId,
  qqUnavailable,
  qqConflict,
  validMode,
  validName,
  type QqMode
} from '../account/qq-client';
import type { PreviewAccess } from '../profile/preview-access';
import { memberReasonError } from './members';

export type AdminAccess = Pick<PreviewAccess, 'signed' | 'superAdmin' | 'accountId'>;
export type AdminGroup = {
  id: string;
  name: string;
  version: number;
  generation: number;
  enabled: boolean;
  notify: boolean;
};
export type Preview = { id: string; name: string; hint: string; pattern: string; example: string };
export type Delivery = {
  id: string;
  groupId: string;
  kind: string;
  summary: string;
  startedAt: number;
  fence: number;
};
export type AdminBoard = {
  mode: QqMode;
  now: number;
  groups: AdminGroup[];
  templates: Preview[];
  unknown: Delivery[];
};
export type Outcome = 'SENT' | 'CLOSED';
export type Operation =
  | { action: 'create'; name: string; groupOpenId: string }
  | { action: 'notify'; id: string; version: number; enabled: boolean }
  | { action: 'toggle'; id: string; version: number; enabled: boolean; confirmed: true }
  | { action: 'resolve'; id: string; fence: number; outcome: Outcome; reason: string; confirmed: true };

export function adminPath({ signed, superAdmin, accountId }: AdminAccess) {
  return signed && superAdmin && qqId(accountId) ? 'management/groups?expectedViewer=' + accountId : null;
}

export function registrationErrors(name: string, groupOpenId: string) {
  return {
    name: !validName(name.trim()) ? '请填写 1–40 字的群名，不可包含 @ 或控制符。' : undefined,
    groupOpenId: !/^[A-Za-z0-9_-]{5,128}$/.test(groupOpenId.trim())
      ? '请填写 5–128 位英文字母、数字、下划线或短横线。'
      : undefined
  };
}
export const reasonError = (reason: string) => memberReasonError(reason)?.replace('调整原因', '核实原因');

const text = (v: string) => typeof v === 'string' && !!v.trim();
function unique(items: { id: string }[]) {
  return Array.isArray(items) && new Set(items.map((item) => item?.id)).size === items.length;
}

export async function readAdmin(
  path: string,
  signal: AbortSignal,
  read = apiRead<AdminBoard>
): Promise<AdminBoard> {
  const data = await read(path, signal);
  signal.throwIfAborted();
  if (
    !data ||
    !validMode(data.mode) ||
    !count(data.now) ||
    !unique(data.groups) ||
    !unique(data.templates) ||
    !unique(data.unknown)
  )
    qqUnavailable();
  const groups = data.groups.map((item) => {
    if (
      !item ||
      !qqId(item.id) ||
      !validName(item.name) ||
      !count(item.version) ||
      !count(item.generation) ||
      typeof item.notify !== 'boolean' ||
      typeof item.enabled !== 'boolean' ||
      (!item.enabled && item.notify)
    )
      qqUnavailable();
    const { id, name, version, generation, enabled, notify } = item;
    return { id, name, version, generation, enabled, notify };
  });
  const templates = data.templates.map((item) => {
    if (
      !item ||
      !text(item.id) ||
      !text(item.name) ||
      typeof item.hint !== 'string' ||
      !text(item.pattern) ||
      !text(item.example)
    )
      qqUnavailable();
    const { id, name, hint, pattern, example } = item;
    return { id, name, hint, pattern, example };
  });
  const unknown = data.unknown.map((item) => {
    if (
      !item ||
      !qqId(item.id) ||
      !qqId(item.groupId) ||
      !count(item.fence) ||
      !text(item.kind) ||
      !text(item.summary) ||
      !count(item.startedAt) ||
      item.startedAt > 8640000000000000
    )
      qqUnavailable();
    const { id, groupId, kind, summary, startedAt, fence } = item;
    return { id, groupId, kind, summary, startedAt, fence };
  });
  return { mode: data.mode, now: data.now, groups, templates, unknown };
}

function bodyFor(data: AdminBoard, request: Operation, expectedViewer: string) {
  if (request.action === 'resolve') {
    const { id, fence, reason, outcome, confirmed } = request;
    if (
      confirmed !== true ||
      !['SENT', 'CLOSED'].includes(outcome) ||
      reasonError(reason) ||
      !data.unknown.some((d) => d.id === id && d.fence === fence)
    )
      qqConflict();
    return { id, fence, reason: reason.trim(), outcome, confirmed: true, expectedViewer };
  }
  if (data.mode === 'off') qqConflict();
  if (request.action === 'create') {
    const { name, groupOpenId } = request;
    if (Object.values(registrationErrors(name, groupOpenId)).some(Boolean)) qqConflict();
    return { name: name.trim(), groupOpenId: groupOpenId.trim(), expectedViewer };
  }
  const { id, version, enabled } = request;
  const group = data.groups.find((g) => g.id === id && g.version === version);
  if (!group || typeof enabled !== 'boolean') qqConflict();
  if (request.action === 'toggle') {
    if (request.confirmed !== true || enabled === group.enabled) qqConflict();
  } else if (request.action !== 'notify' || !group.enabled || enabled === group.notify) qqConflict();
  return { id, version, enabled, expectedViewer };
}

type Receipt = { id: string; version?: number; outcome?: Outcome };

// Keep retries local to the open sheet. Closing a registration also forgets its platform identifier.
export function adminWriter(owner: string, write = apiWrite<Receipt>) {
  let attempt: { body: string; key: string } | undefined;
  let sending = false;
  return async (access: AdminAccess, data: AdminBoard, request: Operation) => {
    if (sending || !adminPath(access) || access.accountId !== owner) qqConflict();
    const body = bodyFor(data, request, owner);
    const identity = request.action + JSON.stringify(body);
    if (attempt?.body !== identity) attempt = { body: identity, key: crypto.randomUUID() };
    sending = true;
    try {
      const saved = await write('management/groups/' + request.action, body, attempt.key);
      if (!saved || !qqId(saved.id) || (request.action !== 'create' && saved.id !== request.id))
        qqUnavailable();
      if (request.action === 'resolve') {
        if (saved.outcome !== request.outcome) qqUnavailable();
      } else if (
        saved.version === undefined ||
        !count(saved.version) ||
        (request.action !== 'create' && saved.version !== request.version + 1)
      )
        qqUnavailable();
      attempt = undefined;
    } catch (error) {
      if (['CONFLICT', 'NOT_FOUND', 'SESSION_CHANGED'].includes(errorDetail(error).code)) attempt = undefined;
      throw error;
    } finally {
      sending = false;
    }
  };
}
