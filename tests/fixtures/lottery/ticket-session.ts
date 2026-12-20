import {
  beijingDateKey,
  beijingMonthKey,
  eligibility,
  monthBounds,
  prizeCount,
  selectWinners,
  toBeijingParts,
  type Identity,
  type LotteryView
} from '@artzoo/domain';
import type { Delivery } from '../../../apps/web/app/preview/messages/inbox';
import { monthlyGiftTitle } from '../../../apps/web/app/preview/preview-format';
import type { PreviewAccess } from '../../../apps/web/app/preview/profile/preview-access';
import type { LotteryAction } from '../../../apps/web/app/preview/lotteries/ticket-state';

type Mine = LotteryView['mine'];
type Player = {
  days: number[];
  entries: Record<string, Mine>;
  seen: Map<string, number>;
};
type Session = {
  now: number;
  rows: LotteryView[];
  players: Record<string, Player>;
  receipts: Delivery[];
};
const empty: Player = { days: [], entries: {}, seen: new Map() };
const examples = ['owner', 'guest', 'friend'];
const day = 86400000;

export function stamps(days: number[], month: string) {
  return days.filter((time) => beijingMonthKey(time) === month);
}

function initialSession(samples: LotteryView[], now: number): Session {
  const { day: date } = toBeijingParts(now);
  const current = beijingMonthKey(now);
  const { start, end } = monthBounds(current);
  const count = Math.min(14, date - 1);
  const days = Array.from({ length: count }, (_, i) => start.getTime() + (i + 0.5) * day);
  const rows = samples.map((row) =>
    row.id !== 'coins'
      ? row
      : {
          ...row,
          month: current,
          title: monthlyGiftTitle(now),
          createdAt: start.toISOString(),
          drawAt: end.toISOString(),
          serverNow: new Date(now).toISOString()
        }
  );
  return {
    now,
    rows,
    players: Object.fromEntries(examples.map((id) => [id, { ...empty, days }])),
    receipts: []
  };
}

function withoutEntry(mine: Mine): Mine {
  return { ...mine, state: 'NONE', source: null, joinedAt: null, prize: null };
}

// Automatic entry is derived from the same Beijing calendar for every ticket.
// A withdrawal or a completed draw is a stored decision and always takes precedence.
function entry(player: Player, person: Identity, row: LotteryView): Mine {
  const mine = player.entries[row.id] ?? (examples.includes(person.id) ? row.mine : withoutEntry(row.mine));
  if (row.state !== 'OPEN') return mine;
  const dates = row.month ? stamps(player.days, row.month).filter((t) => t < Date.parse(row.drawAt)) : [];
  const count = row.month ? dates.length : null;
  const reason = eligibility(row, person, count);
  const details = { ...mine, count, reason, eligible: !reason };
  if (reason || !row.minDays || mine.state === 'WITHDRAWN') return details;
  const at = Math.max(dates[row.minDays - 1]!, Date.parse(row.createdAt));
  return { ...details, state: 'ACTIVE', source: 'AUTO', joinedAt: new Date(at).toISOString() };
}

export function playerTickets(state: Session, person: Identity) {
  const player = state.players[person.id] ?? empty;
  return {
    days: player.days,
    seen: player.seen,
    rows: state.rows.map((row) => ({
      ...row,
      mine: entry(player, person, row),
      isCreator: row.creator.id === person.id
    }))
  };
}

function receipt(row: LotteryView, to: string, at: number, revealed?: Mine): Delivery {
  return {
    id: 'draw-' + row.id + '-' + to,
    target: 'lottery',
    type: '抽奖',
    to,
    subjectId: row.id,
    createdAt: at,
    name: row.title,
    text: revealed ? (revealed.prize ? '恭喜中奖' : '谢谢参与') : '已开奖',
    summary: revealed
      ? revealed.prize
        ? revealed.prize + ' × 1'
        : '本场未中奖，下次好运！'
      : '刮开副券，揭晓你的抽奖结果。'
  };
}

function withEntry(player: Player, id: string, mine: Mine) {
  return { ...player, entries: { ...player.entries, [id]: mine } };
}

export function createTicketSession(samples: LotteryView[], now: number) {
  let state = initialSession(samples, now);
  const listeners = new Set<() => void>();
  const player = (id: string) => state.players[id] ?? empty;
  const live = (row: LotteryView) => row.id === 'coins' || !samples.some((s) => s.id === row.id);
  function update(values: Partial<Session>) {
    state = { ...state, ...values };
    listeners.forEach((fn) => fn());
  }
  function save(id: string, value: Player) {
    return { ...state.players, [id]: value };
  }

  function draw(row: LotteryView, people: Identity[], at: number, requesting?: string) {
    if (row.state !== 'OPEN') return false;
    const players = { ...state.players };
    const participants: Identity[] = [];
    for (const person of people) {
      const current = player(person.id);
      const mine = entry(current, person, row);
      if (mine.state !== 'ACTIVE') continue;
      // A restored account must not receive a scratch ticket for a draw it missed.
      if (mine.eligible) participants.push(person);
      else players[person.id] = withEntry(current, row.id, withoutEntry(mine));
    }
    if (requesting && !participants.some((p) => p.id === requesting)) return false;
    const awarded = selectWinners(participants, row.prizes, (max) => Math.floor(Math.random() * max));
    const processedAt = new Date(at).toISOString();
    const receipts: Delivery[] = [];
    for (const person of participants) {
      const current = player(person.id);
      const mine = entry(current, person, row);
      const prize = awarded.find((w) => w.accountId === person.id)?.prize ?? null;
      players[person.id] = withEntry(current, row.id, { ...mine, prize });
      receipts.push(receipt(row, person.id, at));
    }
    const drawn: LotteryView = {
      ...row,
      state: 'DRAWN',
      serverNow: processedAt,
      mine: withoutEntry(row.mine),
      result: {
        participants: participants.length,
        drawnAt: processedAt,
        processedAt,
        winners: awarded.map(({ gameNickname, prize }) => ({ gameNickname, prize })),
        unassigned: prizeCount(row.prizes) - awarded.length
      }
    };
    update({
      players,
      rows: [drawn, ...state.rows.filter((r) => r.id !== row.id)],
      receipts: [...receipts, ...state.receipts]
    });
    return true;
  }

  return {
    snapshot: () => state,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    next() {
      const midnight = Date.parse(beijingDateKey(state.now) + 'T00:00:00+08:00') + day;
      return Math.min(
        midnight,
        ...state.rows.filter((row) => live(row) && row.state === 'OPEN').map((row) => Date.parse(row.drawAt))
      );
    },
    tick(at: number, people: Identity[]) {
      for (const row of state.rows)
        if (live(row) && row.state === 'OPEN' && Date.parse(row.drawAt) <= at) draw(row, people, at);
      if (beijingDateKey(at) !== beijingDateKey(state.now)) update({ now: at });
    },
    checkin(person: Identity, at: number) {
      if (!person.active) return false;
      const p = player(person.id);
      if (p.days.some((t) => beijingDateKey(t) === beijingDateKey(at))) return false;
      update({ now: at, players: save(person.id, { ...p, days: [...p.days, at] }) });
      return true;
    },
    publish(row: LotteryView, access: PreviewAccess, name: string) {
      if (!access.canCreateLottery || state.rows.some((item) => item.id === row.id)) return;
      const creator = { id: access.accountId, displayName: name };
      update({ rows: [{ ...row, creator }, ...state.rows] });
    },
    remove(id: string, access: PreviewAccess) {
      if (access.superAdmin) update({ rows: state.rows.filter((r) => r.id !== id) });
    },
    change(id: string, action: LotteryAction, person: Identity, at: number) {
      const row = state.rows.find((r) => r.id === id);
      if (!person.active || !row || row.state !== 'OPEN' || (live(row) && at >= Date.parse(row.drawAt)))
        return false;
      if (action === 'cancel') {
        if (row.creator.id !== person.id) return false;
        update({ rows: state.rows.map((r) => (r === row ? { ...r, state: 'CANCELLED' } : r)) });
        return true;
      }
      const current = player(person.id);
      const mine = entry(current, person, row);
      const join = action === 'join';
      if (!mine.eligible || (join ? row.mode === 'AUTO' || mine.state === 'ACTIVE' : mine.state !== 'ACTIVE'))
        return false;
      update({
        players: save(
          person.id,
          withEntry(current, id, {
            ...mine,
            state: join ? 'ACTIVE' : 'WITHDRAWN',
            source: row.mode,
            joinedAt: join ? new Date(at).toISOString() : null
          })
        )
      });
      return true;
    },
    previewDraw(id: string, person: Identity, people: Identity[], at: number) {
      const row = state.rows.find((r) => r.id === id);
      return !!row && person.active && draw(row, people, at, person.id);
    },
    reveal(id: string, person: Identity, at: number) {
      const row = state.rows.find((r) => r.id === id);
      const current = player(person.id);
      if (!person.active || !row?.result || current.seen.has(id)) return;
      const mine = entry(current, person, row);
      if (mine.state !== 'ACTIVE' || (row.audience === 'MEMBER' && person.membership !== 'MEMBER')) return;
      const result = receipt(row, person.id, at, mine);
      const existing = state.receipts.find((r) => r.id === result.id);
      const receipts = existing
        ? state.receipts.map((r) => (r === existing ? { ...result, createdAt: r.createdAt } : r))
        : mine.prize
          ? [result, ...state.receipts]
          : state.receipts;
      update({ players: save(person.id, { ...current, seen: new Map(current.seen).set(id, at) }), receipts });
    }
  };
}
