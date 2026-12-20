import type { PenaltyAppeal } from '@artzoo/domain';
import type { PreviewSingleGameActivity } from '../activities/activities-preview-data';

export const categories = ['全部', '可申诉', '已申诉'].map((key) => ({ key, label: key }));
export type Appeal = Pick<PenaltyAppeal, 'status' | 'createdAt' | 'reason' | 'decidedAt' | 'decisionReason'>;

export type RecordItem = {
  id: string;
  activity: PreviewSingleGameActivity;
  kind: 'WITHDRAW' | 'CANCEL' | 'ABSENT';
  version: number;
  revoked: boolean;
  createdAt: string;
  points: number;
  appeal?: Appeal;
  deadline: string;
  reason: string;
  description: string;
  canAppeal: boolean;
  status: string;
};

export type Standing = {
  restrictedSince?: string;
  nextDecayAt?: string;
  releaseAt?: string;
  total: number;
  revoked: number;
  completed: number;
  points: number;
  restricted: boolean;
  adjustment?: number;
};

export function filterRecords(items: RecordItem[], category: string) {
  if (category === '可申诉') return items.filter((item) => item.canAppeal);
  if (category === '已申诉') return items.filter((item) => item.appeal);
  return items;
}

export function reasonError(item: RecordItem, reason: string) {
  if (item.kind === 'ABSENT') return '请在原活动的到场记录中申请更正';
  if (!item.canAppeal || item.revoked) return '当前记录无法申诉';
  if (!validExplanation(reason)) return '请填写 1 至 1000 字的申诉理由';
  if (item.appeal?.reason.trim() === reason.trim()) return '请补充与上次不同的理由';
}

export function validExplanation(reason: string) {
  return (
    !!reason.trim() &&
    Array.from(reason.trim()).length <= 1000 &&
    !/[\p{Cc}\p{Cf}]/u.test(reason.replace(/\r?\n/g, ''))
  );
}

export function withinDeadline(item: RecordItem, now: number) {
  return (
    item.canAppeal &&
    !item.revoked &&
    (!item.appeal || item.appeal.status === 'REJECTED') &&
    now < Date.parse(item.deadline)
  );
}
