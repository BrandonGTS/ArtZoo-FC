import { dutyPresetSeats, type DutyGroupKey, type DutyType, type SeatRequirement } from '@artzoo/domain';

type PreviewActivityDetails = {
  id: string;
  title: string;
  location: string;
  artwork?: string;
  registeredCount: number;
  startsAt: string;
  durationMinutes: number;
  agenda: readonly { minutesAfterStart: number; description: string }[];
  requirements: string;
  owned?: boolean;
  creatorId?: string;
  canceled?: boolean;
  registrationPreviewTime?: string;
};

type PreviewActivityPeriod = { seriesId: string; number: number; total: number };

export type PreviewActivitySeat = {
  groupKey?: DutyGroupKey | null;
  requirement: SeatRequirement;
  occupied: boolean;
  member?: { name: string; job?: string };
};
type PreviewGameRegistration = { scene: 'GAME'; seatNumber: number; job?: string };
type PreviewOfflineRegistration = { scene: 'OFFLINE' };
export type PreviewRegistration = PreviewGameRegistration | PreviewOfflineRegistration;
export type PreviewAttendanceResult = 'PRESENT' | 'ABSENT';
export type PreviewAttendanceRecord = {
  status: PreviewAttendanceResult;
};

export type PreviewActivity = PreviewActivityDetails &
  (
    | {
        scene: 'GAME';
        mode: 'SINGLE';
        dutyType?: DutyType;
        capacity: number;
        registrationClosesAt: string;
        initialRegistration?: PreviewGameRegistration;
        initiallyWithdrawn?: true;
        registrationSeats?: readonly PreviewActivitySeat[];
        continued?: boolean;
        attendance?: Readonly<Partial<Record<number, PreviewAttendanceRecord>>>;
      }
    | {
        scene: 'GAME';
        mode: 'SERIES';
        dutyType?: DutyType;
        capacity: number;
        period: PreviewActivityPeriod;
        confirmed?: boolean;
        seriesCanceled?: boolean;
        registrationClosesAt?: string;
        registrationSeats?: readonly PreviewActivitySeat[];
      }
    | {
        scene: 'OFFLINE';
        mode: 'SINGLE';
        capacity: number | null;
        registrationClosesAt: string;
        initialRegistration?: PreviewOfflineRegistration;
        meetingInstructions?: string;
      }
  );

export type PreviewGameActivity = Extract<PreviewActivity, { scene: 'GAME' }>;
export type PreviewSingleGameActivity = Extract<PreviewGameActivity, { mode: 'SINGLE' }>;

export function previewActivitySeats(activity: PreviewGameActivity): readonly PreviewActivitySeat[] {
  return (
    activity.registrationSeats ??
    Array.from({ length: activity.capacity }, (_, index) => ({
      requirement: { kind: 'ANY' },
      occupied: index < activity.registeredCount
    }))
  );
}

export const previewToday = '2026-11-21T18:00:00+08:00';
export const previewWeekdays = ['一', '二', '三', '四', '五', '六', '日'];

export const ownsActivity = (item: PreviewActivity, viewer: string | null) =>
  item.creatorId ? item.creatorId === viewer : viewer === 'owner' && !!item.owned;

export function selectNextPreviewActivity(activities: readonly PreviewActivity[]) {
  const chronological = [...activities].sort(
    (left, right) => Date.parse(left.startsAt) - Date.parse(right.startsAt)
  );
  const today = Date.parse(previewToday);
  const upcoming = chronological.find(({ startsAt }) => Date.parse(startsAt) >= today);
  return { activity: upcoming ?? chronological.at(-1), isExample: !upcoming };
}

const seriesStarts = ['2026-11-24T21:00:00+08:00', '2026-12-01T21:00:00+08:00', '2026-12-08T21:00:00+08:00'];
const occupiedRaidSeats = new Set([1, 3, 5, 6, 7]);
const raidSeats = dutyPresetSeats('FULL').map(({ requirement }, index): PreviewActivitySeat => ({
  requirement,
  occupied: occupiedRaidSeats.has(index + 1)
}));

export const previewActivities: [PreviewActivity, ...PreviewActivity[]] = [
  {
    id: 'group-photo',
    scene: 'GAME',
    mode: 'SINGLE',
    title: '部队合照',
    location: '海雾村 · 部队小屋集合',
    artwork: '/artzoo/preview/activities/guild-courtyard.webp',
    registeredCount: 6,
    capacity: 8,
    startsAt: '2026-11-21T20:00:00+08:00',
    durationMinutes: 60,
    registrationClosesAt: '2026-11-21T19:30:00+08:00',
    registrationPreviewTime: '2026-11-21T18:00:00+08:00',
    agenda: [
      { minutesAfterStart: 0, description: '在部队小屋门口集合，确认合照站位' },
      { minutesAfterStart: 15, description: '拍摄庭院和室内合照，自由补拍' }
    ],
    requirements: '请带一套想穿的幻化，提前到部队小屋集合。'
  },
  {
    id: 'treasure-maps',
    owned: true,
    scene: 'GAME',
    mode: 'SINGLE',
    title: '周末寻宝',
    location: '摩杜纳 · 丧灵钟集合',
    artwork: '/artzoo/preview/activities/treasure-maps.webp',
    registeredCount: 3,
    capacity: 8,
    startsAt: '2026-11-21T21:30:00+08:00',
    durationMinutes: 45,
    registrationClosesAt: '2026-11-21T21:00:00+08:00',
    registrationPreviewTime: '2026-11-21T15:00:00+08:00',
    agenda: [
      { minutesAfterStart: 0, description: '在丧灵钟组队，确认藏宝图和路线' },
      { minutesAfterStart: 10, description: '按路线出发，轮流开图' }
    ],
    requirements: '有藏宝图可以带一张，提前整理背包。'
  },
  {
    id: 'raid-workshop',
    scene: 'GAME',
    mode: 'SINGLE',
    title: '周末零式教学团：万魔殿天狱篇从机制讲解到全队实战，欢迎新人和回归成员',
    location: '万魔殿 · 天狱篇',
    dutyType: 'SAVAGE',
    artwork: '/artzoo/preview/activities/moonlit-raid.webp',
    registeredCount: occupiedRaidSeats.size,
    capacity: raidSeats.length,
    registrationSeats: raidSeats,
    startsAt: '2026-11-21T22:45:00+08:00',
    durationMinutes: 90,
    registrationClosesAt: '2026-11-21T22:15:00+08:00',
    registrationPreviewTime: '2026-11-21T21:45:00+08:00',
    agenda: [
      { minutesAfterStart: 0, description: '组队集合，说明分工和站位' },
      { minutesAfterStart: 15, description: '讲解重点机制，分段练习' },
      { minutesAfterStart: 45, description: '全队连打，结束后简短复盘' }
    ],
    requirements: '请提前解锁天狱篇零式，进队后告知自己的练习进度。'
  },
  {
    id: 'stargazing',
    scene: 'GAME',
    mode: 'SINGLE',
    title: '观星小队',
    location: '观星台',
    artwork: '/artzoo/preview/activities/stargazing.webp',
    registeredCount: 8,
    capacity: 8,
    startsAt: '2026-11-22T21:00:00+08:00',
    durationMinutes: 45,
    registrationClosesAt: '2026-11-22T20:30:00+08:00',
    agenda: [
      { minutesAfterStart: 0, description: '在观星台集合，选好观景位置' },
      { minutesAfterStart: 10, description: '自由观景和截图' }
    ],
    requirements: '请提前确认观星台的传送点已解锁。'
  },
  {
    id: 'fishing',
    scene: 'GAME',
    mode: 'SINGLE',
    title: '海钓之夜',
    location: '利姆萨·罗敏萨',
    artwork: '/artzoo/preview/activities/night-fishing.webp',
    registeredCount: 4,
    capacity: 8,
    startsAt: '2026-11-28T20:30:00+08:00',
    durationMinutes: 60,
    registrationClosesAt: '2026-11-28T20:00:00+08:00',
    registrationPreviewTime: '2026-11-28T20:10:00+08:00',
    initialRegistration: { scene: 'GAME', seatNumber: 5 },
    agenda: [
      { minutesAfterStart: 0, description: '在渡轮码头集合，检查鱼饵' },
      { minutesAfterStart: 10, description: '一起出发，分享各自的渔获' }
    ],
    requirements: '请提前解锁海钓，并准备常用鱼饵。'
  },
  {
    id: 'board-game-meetup',
    scene: 'OFFLINE',
    mode: 'SINGLE',
    title: '周末桌游聚会',
    location: '上海 · 静安寺附近桌游店',
    meetingInstructions: '在店内前台集合，报「ArtZoo」即可入座。',
    registeredCount: 5,
    capacity: null,
    startsAt: '2026-11-29T14:00:00+08:00',
    durationMinutes: 150,
    registrationClosesAt: '2026-11-29T12:00:00+08:00',
    agenda: [
      { minutesAfterStart: 0, description: '集合，按人数分桌' },
      { minutesAfterStart: 15, description: '先玩一轮轻量桌游，再自由组队' }
    ],
    requirements: '新手可以参加，现场会讲解规则。'
  },
  {
    id: 'afternoon-tea-meetup',
    scene: 'OFFLINE',
    mode: 'SINGLE',
    title: '同城午后茶会',
    location: '上海 · 徐家汇附近茶室',
    registeredCount: 4,
    capacity: 10,
    startsAt: '2026-11-29T15:30:00+08:00',
    durationMinutes: 90,
    registrationClosesAt: '2026-11-29T14:30:00+08:00',
    registrationPreviewTime: '2026-11-29T14:30:00+08:00',
    initialRegistration: { scene: 'OFFLINE' },
    agenda: [{ minutesAfterStart: 0, description: '到店集合，交流近期的游戏见闻' }],
    requirements: '到店后在前台报「ArtZoo」。'
  },
  {
    id: 'house-decor',
    scene: 'GAME',
    mode: 'SINGLE',
    title: '小屋布置',
    location: '海雾村 · 部队小屋',
    artwork: '/artzoo/preview/activities/guild-interior.webp',
    registeredCount: 2,
    capacity: 6,
    startsAt: '2026-12-06T21:00:00+08:00',
    durationMinutes: 75,
    registrationClosesAt: '2026-12-06T20:30:00+08:00',
    registrationPreviewTime: '2026-12-06T21:00:00+08:00',
    initialRegistration: { scene: 'GAME', seatNumber: 3 },
    agenda: [
      { minutesAfterStart: 0, description: '在部队小屋看现有布置，选定要调整的区域' },
      { minutesAfterStart: 15, description: '试摆家具，确认最终布局' }
    ],
    requirements: '有想尝试的家具或布置参考，可以在集合时一起看。'
  },
  ...seriesStarts.map<PreviewActivity>((startsAt, index) => ({
    id: `weekly-raid-${index + 1}`,
    owned: true,
    scene: 'GAME',
    mode: 'SERIES',
    title: '每周零式练习团',
    location: '万魔殿 · 天狱篇',
    dutyType: 'SAVAGE',
    artwork: '/artzoo/preview/activities/moonlit-raid.webp',
    registeredCount: index === 0 ? 7 : 0,
    capacity: 8,
    registrationSeats: raidSeats.map((seat, position) => ({
      ...seat,
      occupied: index === 0 && position < 7
    })),
    startsAt,
    durationMinutes: 90,
    registrationClosesAt: index === 0 ? '2026-11-24T20:30:00+08:00' : undefined,
    period: { seriesId: 'weekly-raid', number: index + 1, total: seriesStarts.length },
    agenda: [
      { minutesAfterStart: 0, description: '组队集合，确认本期练习目标' },
      { minutesAfterStart: 15, description: '分段练习，结束前做一次完整演练' }
    ],
    requirements: '请提前解锁天狱篇零式，并留出三期的练习时间。'
  }))
];

previewActivities.sort((left, right) => Date.parse(left.startsAt) - Date.parse(right.startsAt));

const lifecycleExample = {
  scene: 'GAME',
  mode: 'SINGLE',
  location: '部队小屋',
  registeredCount: 3,
  capacity: 4,
  durationMinutes: 60,
  agenda: [{ minutesAfterStart: 0, description: '在部队小屋集合' }],
  requirements: '请按时集合。'
} as const;

const allianceExample = {
  ...lifecycleExample,
  location: '水晶塔 古代人迷宫',
  dutyType: 'ALLIANCE_RAID',
  capacity: 24,
  registeredCount: 18,
  registrationSeats: dutyPresetSeats('ALLIANCE').map((seat, index) => ({
    ...seat,
    occupied: index % 8 < 6
  }))
} as const;

export const activityLifecycleExamples: readonly PreviewActivity[] = [
  {
    ...lifecycleExample,
    id: 'preview-shortage',
    title: '庭院聚会',
    startsAt: '2026-12-10T20:00:00+08:00',
    registrationClosesAt: '2026-12-10T19:30:00+08:00',
    registrationPreviewTime: '2026-12-10T19:40:00+08:00',
    owned: true
  },
  {
    ...lifecycleExample,
    id: 'preview-attendance',
    title: '晚间小队练习',
    startsAt: '2026-12-11T20:00:00+08:00',
    registrationClosesAt: '2026-12-11T19:30:00+08:00',
    registrationPreviewTime: '2026-12-11T20:20:00+08:00',
    owned: true,
    initialRegistration: { scene: 'GAME', seatNumber: 4 }
  },
  {
    ...lifecycleExample,
    id: 'preview-attendance-correction',
    title: '周末部队巡游',
    startsAt: '2026-12-12T20:00:00+08:00',
    registrationClosesAt: '2026-12-12T19:30:00+08:00',
    registrationPreviewTime: '2026-12-12T21:10:00+08:00',
    initialRegistration: { scene: 'GAME', seatNumber: 4 },
    attendance: { 1: { status: 'PRESENT' }, 2: { status: 'PRESENT' }, 3: { status: 'PRESENT' } }
  },
  {
    ...allianceExample,
    id: 'preview-alliance-registration',
    title: '水晶塔团队招募',
    startsAt: '2026-12-14T20:00:00+08:00',
    registrationClosesAt: '2026-12-14T19:30:00+08:00'
  },
  {
    ...allianceExample,
    id: 'preview-alliance-attendance',
    title: '水晶塔团队签到',
    registeredCount: 24,
    registrationSeats: allianceExample.registrationSeats.map((seat) => ({ ...seat, occupied: true })),
    startsAt: '2026-12-15T20:00:00+08:00',
    registrationClosesAt: '2026-12-15T19:30:00+08:00',
    registrationPreviewTime: '2026-12-15T20:20:00+08:00',
    owned: true
  },
  ...['2026-12-13T20:00:00+08:00', '2026-12-20T20:00:00+08:00'].map<PreviewActivity>((startsAt, index) => ({
    ...lifecycleExample,
    mode: 'SERIES',
    id: 'preview-series-canceled-' + (index + 1),
    title: '每周幻化练习',
    dutyType: 'OTHER',
    startsAt,
    canceled: true,
    seriesCanceled: true,
    period: { seriesId: 'preview-series-canceled', number: index + 1, total: 2 }
  }))
];

export function formatPreviewPeriod({ number, total }: PreviewActivityPeriod) {
  return `第 ${number} / ${total} 期`;
}

export function formatPreviewDuration(totalMinutes: number) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return [hours ? `${hours} 小时` : '', minutes ? `${minutes} 分钟` : ''].filter(Boolean).join(' ');
}
