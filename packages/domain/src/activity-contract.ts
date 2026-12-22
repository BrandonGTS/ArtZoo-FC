export type ActivityRole = 'TANK' | 'HEALER' | 'DAMAGE';
export const ACTIVITY_JOBS = [
  { name: '骑士', role: 'TANK' },
  { name: '战士', role: 'TANK' },
  { name: '暗黑骑士', role: 'TANK' },
  { name: '绝枪战士', role: 'TANK' },
  { name: '白魔法师', role: 'HEALER' },
  { name: '学者', role: 'HEALER' },
  { name: '占星术士', role: 'HEALER' },
  { name: '贤者', role: 'HEALER' },
  { name: '武僧', role: 'DAMAGE' },
  { name: '龙骑士', role: 'DAMAGE' },
  { name: '忍者', role: 'DAMAGE' },
  { name: '武士', role: 'DAMAGE' },
  { name: '钐镰客', role: 'DAMAGE' },
  { name: '蝰蛇剑士', role: 'DAMAGE' },
  { name: '吟游诗人', role: 'DAMAGE' },
  { name: '机工士', role: 'DAMAGE' },
  { name: '舞者', role: 'DAMAGE' },
  { name: '黑魔法师', role: 'DAMAGE' },
  { name: '召唤师', role: 'DAMAGE' },
  { name: '赤魔法师', role: 'DAMAGE' },
  { name: '绘灵法师', role: 'DAMAGE' }
] as const;
export type SeatRequirement =
  { kind: 'ANY' } | { kind: 'ROLE'; role: ActivityRole } | { kind: 'JOB'; job: string };
// Transport/resource bounds, not FF14 party composition rules.
export const ACTIVITY_LIMITS = { title: 100, description: 2000, seats: 200 } as const;
export type ActivityStatus =
  'OPEN' | 'FULL' | 'REGISTRATION_CLOSED' | 'IN_PROGRESS' | 'TIME_ENDED' | 'CANCELLED';
export function jobMeetsSeat(requirement: SeatRequirement, job: string): boolean {
  const found = ACTIVITY_JOBS.find((item) => item.name === job);
  return (
    !!found &&
    (requirement.kind === 'ANY' ||
      (requirement.kind === 'ROLE' ? found.role === requirement.role : found.name === requirement.job))
  );
}
export function activityStatus(
  startsAt: Date,
  endsAt: Date,
  now: Date,
  full: boolean,
  registrationClosesAt = new Date(startsAt.getTime() - 30 * 60000)
): ActivityStatus {
  if (now >= endsAt) return 'TIME_ENDED';
  if (now >= startsAt) return 'IN_PROGRESS';
  if (now >= registrationClosesAt) return 'REGISTRATION_CLOSED';
  return full ? 'FULL' : 'OPEN';
}
