import type { SeatRequirement } from './activity-contract.js';

export const DUTY_TYPE_LABELS = {
  ULTIMATE: '绝境战',
  SAVAGE: '零式',
  VARIANT: '多变迷宫',
  TRIAL: '歼灭战',
  EXTREME: '歼殛战',
  ALLIANCE_RAID: '团队任务',
  RAID: '大型任务',
  DUNGEON: '迷宫探索',
  UNREAL: '幻巧战',
  OTHER: '其他'
} as const;
export type DutyType = keyof typeof DUTY_TYPE_LABELS;
export type CatalogDutyType = Exclude<DutyType, 'OTHER'>;
export const DUTY_TYPES = Object.entries(DUTY_TYPE_LABELS).map(([value, label]) => ({
  value: value as DutyType,
  label
}));
export const PARTY_COMPOSITION_LABELS = {
  LIGHT: '轻锐小队（4人）',
  FULL: '满编小队（8人）',
  ALLIANCE: '团队（24人）',
  CUSTOM: '其他（自定义人数）'
} as const;
export type PartyComposition = keyof typeof PARTY_COMPOSITION_LABELS;
export type DutyGroupKey = 'A' | 'B' | 'C';
export interface DutySeatTemplate {
  groupKey: DutyGroupKey | null;
  requirement: SeatRequirement;
}
export interface DutyCatalogEntry {
  id: string;
  name: string;
  type: CatalogDutyType;
  capacity: number;
  defaultSeats: readonly DutySeatTemplate[];
  enabled: boolean;
  entryRevision: number;
  partyComposition: Exclude<PartyComposition, 'CUSTOM'>;
}
export function dutyPresetSeats(composition: PartyComposition): DutySeatTemplate[] {
  const party = (
    tanks: number,
    healers: number,
    damage: number,
    groupKey: DutyGroupKey | null
  ): DutySeatTemplate[] =>
    (['TANK', 'HEALER', 'DAMAGE'] as const).flatMap((role, i) =>
      Array.from({ length: [tanks, healers, damage][i] ?? 0 }, () => ({
        groupKey,
        requirement: { kind: 'ROLE' as const, role }
      }))
    );
  if (composition === 'LIGHT') return party(1, 1, 2, null);
  if (composition === 'FULL') return party(2, 2, 4, null);
  if (composition === 'ALLIANCE') return (['A', 'B', 'C'] as const).flatMap((group) => party(1, 2, 5, group));
  return [];
}
