import { checkins } from './checkins';
import { lotteryPublication } from './publish';
import { lotteryEntries } from './entry';
import { lotteryPersonal } from './personal';
import { lotteryReads } from './read';
import { lotteryControls } from './moderate';
export const lotteries = {
  ...checkins,
  ...lotteryPublication,
  ...lotteryEntries,
  ...lotteryPersonal,
  ...lotteryReads,
  ...lotteryControls
};
