import { prizeCount, type LotteryView } from '@artzoo/domain';

export type DrawRow = Omit<LotteryView, 'prizes'> & {
  prizes: (LotteryView['prizes'][number] & { id?: string })[];
  seen?: number;
  prizeId?: string;
  claim?: string;
};

// A null prize alone never distinguishes an unopened ticket from a miss.
// The server's reveal timestamp must belong to this draw and its current viewer.
export function personalDraw(row: DrawRow, signed: boolean) {
  if (row.state === 'CANCELLED') return { status: '已取消' } as const;
  if (!signed || row.state !== 'DRAWN' || !row.result) return { status: '已开奖' } as const;
  if (row.mine.state !== 'ACTIVE' || !row.mine.eligible) return { status: '未参与' } as const;
  const { seen, result } = row;
  if (
    !seen ||
    !Number.isSafeInteger(seen) ||
    !(seen >= Date.parse(result.processedAt) && seen <= Date.parse(row.serverNow))
  )
    return { status: '待揭晓', sealed: true } as const;

  const prize = row.mine.prize;
  if (prize === null) return { status: '未中奖', revealed: true } as const;
  if (!prize || !row.prizes.some((p) => p.name === prize)) return { status: '待揭晓', sealed: true } as const;
  return { status: '已中奖', revealed: true, prize } as const;
}

type Winner = { label: string; prize: string };

// The wire key is retained for compatibility. Reject a real nickname or a
// malformed list as a whole instead of exposing it through text or search.
export function publicDraw(row: LotteryView) {
  const { result, prizes } = row;
  if (row.state !== 'DRAWN' || !result) return;
  const { participants, winners, unassigned, drawnAt, processedAt } = result;
  const units = prizeCount(prizes);
  if (
    !Number.isSafeInteger(participants) ||
    participants < 0 ||
    !Array.isArray(winners) ||
    winners.length !== Math.min(participants, units) ||
    unassigned !== units - winners.length ||
    Date.parse(drawnAt) !== Date.parse(row.drawAt) ||
    !(Date.parse(processedAt) > Date.parse(drawnAt))
  )
    return;
  const labels = new Set<string>();
  const stock = new Map<string, number>();
  for (const item of prizes) stock.set(item.name, (stock.get(item.name) ?? 0) + item.quantity);
  const entries: Winner[] = [];
  for (const winner of winners) {
    const match = typeof winner?.gameNickname === 'string' && /^本场 (\d{3,}) 号$/.exec(winner.gameNickname);
    if (!match) return;
    const number = Number(match[1]);
    const label = '本场 ' + String(number).padStart(3, '0') + ' 号';
    const remaining = stock.get(winner.prize);
    if (
      !remaining ||
      number < 1 ||
      number > participants ||
      label !== winner.gameNickname ||
      labels.has(label)
    )
      return;
    stock.set(winner.prize, remaining - 1);
    labels.add(label);
    entries.push({ label, prize: winner.prize });
  }
  return { participants, unassigned, drawnAt, processedAt, winners: entries };
}

export function matchingWinners(winners: Winner[], query: string) {
  const term = query.trim().toLowerCase();
  return winners.filter((entry) => entry.label.includes(term) || entry.prize.toLowerCase().includes(term));
}

export function noticeView(row: DrawRow, signed: boolean) {
  if (!signed) return;
  if (row.state === 'CANCELLED') return 'detail';
  const draw = personalDraw(row, signed);
  if (draw.sealed) return 'ticket';
  if (draw.revealed) return 'detail';
}

// Navigating to a specific ticket is different from closing the dialog.
// Going back would restore the completed tab, and a direct link has no parent.
export function openPendingList(browser: Pick<Window, 'history'> = window) {
  const { history } = browser;
  history.replaceState({ astraList: history.state?.astraList }, '', '/lotteries');
}
