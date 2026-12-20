import { activeCount, type Activity, type QqGroup, type Tx } from '@artzoo/db/astra';
import { AccountError, ACTIVITY_JOBS, dutyPresetSeats } from '@artzoo/domain';
import { prepareBooking } from '../activities/booking';
import { fingerprint } from '../service';
import type { Reply } from './commands';

const rejected: Reply = { code: 'BOOK_REJECTED', reply: '报名未完成，请回网站核对活动、席位与群绑定。' };
export const messageHash = (groupId: string, id: string) => fingerprint('qq-receipt:' + groupId + ':' + id);
const aliases = new Map([
  ['白魔', '白魔法师'],
  ['黑魔', '黑魔法师'],
  ['赤魔', '赤魔法师'],
  ['占星', '占星术士'],
  ['绝枪', '绝枪战士'],
  ['暗骑', '暗黑骑士'],
  ['黑骑', '暗黑骑士'],
  ['龙骑', '龙骑士'],
  ['诗人', '吟游诗人'],
  ['机工', '机工士'],
  ['召唤', '召唤师'],
  ['镰刀', '钐镰客'],
  ['蝰蛇', '蝰蛇剑士'],
  ['绘灵', '绘灵法师']
]);

function seatNumber(layout: string, team: string | null, label: string) {
  if (layout !== 'LIGHT' && layout !== 'FULL' && layout !== 'ALLIANCE') return;
  const positions = { TANK: 0, HEALER: 0, DAMAGE: 0 };
  const slots = dutyPresetSeats(layout);
  for (const [index, slot] of slots.entries()) {
    if ((slot.groupKey ?? null) !== team || slot.requirement.kind !== 'ROLE') continue;
    const role = slot.requirement.role,
      n = ++positions[role];
    const name =
      role === 'TANK'
        ? layout === 'FULL'
          ? n === 1
            ? 'MT'
            : 'ST'
          : 'T'
        : role === 'HEALER'
          ? layout === 'LIGHT'
            ? 'H'
            : 'H' + n
          : 'D' + n;
    if (name === label) return index + 1;
  }
}

async function seatInput(tx: Tx, row: Activity, args: string[]) {
  if (row.kind === 'offline') return args.length ? null : {};
  const layout = row.composition;
  if (row.kind !== 'duty' || !layout) return null;
  const team = layout === 'ALLIANCE' ? /^([ABC])队$/.exec(args.shift()?.toUpperCase() ?? '')?.[1] : null;
  if (args.length !== 2 || team === undefined) return null;
  const number = seatNumber(layout, team, args[0]!.toUpperCase());
  const job = aliases.get(args[1]!) ?? args[1]!;
  if (!number || !ACTIVITY_JOBS.some((item) => item.name === job)) return null;
  const seat = await tx.seat.findFirst({
    where: { activityId: row.id, number, active: true, groupKey: team },
    select: { id: true }
  });
  return seat ? { seatId: seat.id, job } : null;
}

export async function signUp(
  tx: Tx,
  group: QqGroup,
  memberHash: string,
  accountId: string | undefined,
  text: string,
  replyTo: string | undefined,
  now: Date
): Promise<Reply> {
  if (!accountId) return rejected;
  const groupId = group.id;
  const binding = await tx.qqBinding.findFirst({
    where: { groupId, accountId, memberHash, revokedAt: null, account: { disabledAt: null } },
    select: { id: true }
  });
  if (!binding) return rejected;
  const args = text.split(' ').slice(1);
  const code = /^\d{8}$/.test(args[0] ?? '') ? args.shift() : undefined;
  if (!code && !replyTo) return rejected;
  // A quoted message and an explicit code must identify the same confirmed delivery.
  const delivery = await tx.qqDelivery.findFirst({
    where: {
      groupId,
      generation: group.generation,
      state: 'SENT',
      kind: { not: 'CANCELED' },
      ...(replyTo ? { messageHash: messageHash(groupId, replyTo) } : {}),
      ...(code ? { listing: { code } } : {})
    },
    select: { activityId: true, scheduleVersion: true }
  });
  if (!delivery) return rejected;
  const row = await tx.activity.findUnique({
    where: { id: delivery.activityId, scheduleVersion: delivery.scheduleVersion, canceledAt: null },
    include: { ...activeCount, series: true }
  });
  if (!row) return rejected;
  const body = await seatInput(tx, row, args);
  if (!body) return rejected;
  let commit;
  try {
    commit = await prepareBooking(tx, row, accountId, { now, body });
  } catch (error) {
    if (error instanceof AccountError && [400, 403, 404, 409, 429].includes(error.status)) return rejected;
    throw error;
  }
  await commit();
  return { code: 'BOOKED', reply: '报名成功。请到网站的「我的活动」查看详情。' };
}
