import { isMemberId, toBeijingPicker } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiWrite, errorDetail } from '../client';
import type { PreviewAccess } from '../profile/preview-access';
import { canChangeStatus, memberReasonError, type ManagedMember } from './members';

type Owner = Pick<PreviewAccess, 'superAdmin' | 'accountId'>;
type Target = Pick<ManagedMember, 'id' | 'version' | 'disabled'>;
export type ImpactActivity = {
  id: string;
  title: string;
  scene: 'GAME' | 'OFFLINE';
  startsAt: string;
  endsAt: string;
  periodNumber?: number;
  formed: boolean;
  started: boolean;
  seatNumber?: number;
  people: { id: string; name: string }[];
  reversed: number;
};
export type MemberImpact = Target & {
  sessions: number;
  qqBindings?: number;
  qqCodes?: number;
  affected: number;
  hosted: ImpactActivity[];
  joined: ImpactActivity[];
};
export type ImpactPreview = MemberImpact & { fingerprint: string };

const id = (value: string) => typeof value === 'string' && isMemberId(value);
const count = (value: number) => Number.isSafeInteger(value) && value >= 0;
const label = (value: string) => typeof value === 'string' && !!value.trim();

export function impactPath(access: Owner, member: ManagedMember) {
  if (!canChangeStatus(access, member) || !id(access.accountId) || !id(member.id)) return null;
  return (
    'management/members/impact?' + new URLSearchParams({ id: member.id, expectedViewer: access.accountId })
  );
}

function validTime(value: string) {
  if (typeof value !== 'string') return false;
  try {
    toBeijingPicker(value);
    return true;
  } catch {
    return false;
  }
}

// An incomplete response must not look like a safe transition affecting nobody.
export function validImpact(target: Target, impact?: MemberImpact): impact is MemberImpact {
  if (
    !impact ||
    impact.id !== target.id ||
    impact.version !== target.version ||
    impact.disabled !== target.disabled ||
    !count(impact.sessions) ||
    (impact.qqBindings !== undefined && !count(impact.qqBindings)) ||
    (impact.qqCodes !== undefined && !count(impact.qqCodes)) ||
    !count(impact.affected) ||
    !Array.isArray(impact.hosted) ||
    !Array.isArray(impact.joined)
  )
    return false;
  if (impact.disabled)
    return (
      !impact.sessions &&
      !impact.qqBindings &&
      !impact.qqCodes &&
      !impact.affected &&
      !impact.hosted.length &&
      !impact.joined.length
    );
  const people = new Set<string>();
  const activities = new Set<string>();
  for (const [index, row] of [...impact.hosted, ...impact.joined].entries()) {
    if (
      !row ||
      !id(row.id) ||
      activities.has(row.id) ||
      !label(row.title) ||
      !validTime(row.startsAt) ||
      !validTime(row.endsAt) ||
      Date.parse(row.startsAt) >= Date.parse(row.endsAt) ||
      (row.scene !== 'GAME' && row.scene !== 'OFFLINE') ||
      typeof row.formed !== 'boolean' ||
      typeof row.started !== 'boolean' ||
      !count(row.reversed) ||
      !Array.isArray(row.people)
    )
      return false;
    for (const n of [row.periodNumber, row.seatNumber])
      if (n !== undefined && (!count(n) || n < 1)) return false;
    const joined = index >= impact.hosted.length;
    if (joined && row.people.length !== 1) return false;
    if ((joined && row.scene === 'GAME') !== (row.seatNumber !== undefined)) return false;
    activities.add(row.id);
    const notified = new Set<string>();
    for (const person of row.people) {
      if (
        !person ||
        !id(person.id) ||
        !label(person.name) ||
        person.id === target.id ||
        notified.has(person.id)
      )
        return false;
      notified.add(person.id);
      people.add(person.id);
    }
  }
  return people.size === impact.affected;
}

export function validPreview(member: ManagedMember, impact?: ImpactPreview): impact is ImpactPreview {
  return validImpact(member, impact) && label(impact.fingerprint);
}

export function nextImpactChange(impact: MemberImpact, now: number) {
  let time: number | undefined;
  for (const row of [...impact.hosted, ...impact.joined]) {
    for (const value of [row.startsAt, row.endsAt]) {
      const t = Date.parse(value);
      if (t > now && (time === undefined || t < time)) time = t;
    }
  }
  return time;
}

export function impactPage(impact: MemberImpact, requested: number) {
  const size = 4;
  const total = impact.hosted.length + impact.joined.length;
  const totalPages = Math.max(1, Math.ceil(total / size));
  const page = Math.min(totalPages, Math.max(requested, 1));
  const first = (page - 1) * size;
  const rows = Array.from({ length: Math.min(size, total - first) }, (_, i) => {
    const idx = first + i;
    const hosted = idx < impact.hosted.length;
    return { hosted, activity: hosted ? impact.hosted[idx]! : impact.joined[idx - impact.hosted.length]! };
  });
  const reversed = [...impact.hosted, ...impact.joined].reduce((sum, row) => sum + row.reversed, 0);
  return { page, totalPages, rows, total, reversed, first };
}

type Write = (path: string, body: object, requestId: string) => Promise<unknown>;
export function memberStatusWriter(owner: string, member: ManagedMember, write: Write = apiWrite) {
  let pending: { key: string; requestId: string } | undefined;
  let rejected: ImpactPreview | undefined;
  let busy = false;
  return async (
    access: Owner,
    preview: ImpactPreview,
    confirmed: ImpactPreview | undefined,
    reason: string
  ) => {
    if (
      busy ||
      owner !== access.accountId ||
      !impactPath(access, member) ||
      !validPreview(member, preview) ||
      preview !== confirmed ||
      rejected === preview
    )
      throw new AccountApiError({ code: 'CONFLICT', message: '请重新读取并确认本次操作的影响。' });
    const issue = memberReasonError(reason);
    if (issue) throw new AccountApiError({ code: 'VALIDATION_ERROR', message: issue });
    const { id, version } = member;
    const disabled = !member.disabled;
    const body = {
      id,
      version,
      disabled,
      reason: reason.trim(),
      confirmed: true,
      fingerprint: preview.fingerprint,
      expectedViewer: owner
    };
    const key = JSON.stringify(body);
    if (pending?.key !== key) pending = { key, requestId: crypto.randomUUID() };
    busy = true;
    try {
      const receipt = (await write('management/members/status', body, pending.requestId)) as Target;
      if (receipt?.id !== id || receipt.version !== version + 1 || receipt.disabled !== disabled)
        throw new AccountApiError({
          code: 'SERVICE_UNAVAILABLE',
          message: '无法确认操作结果，请重试或刷新成员信息。'
        });
      rejected = preview;
      pending = undefined;
      return receipt;
    } catch (error) {
      const { code } = errorDetail(error);
      if (
        [
          'CONFLICT',
          'NOT_FOUND',
          'FORBIDDEN',
          'UNAUTHENTICATED',
          'SESSION_CHANGED',
          'ACCOUNT_DISABLED'
        ].includes(code)
      ) {
        rejected = preview;
        pending = undefined;
      }
      throw error;
    } finally {
      busy = false;
    }
  };
}
