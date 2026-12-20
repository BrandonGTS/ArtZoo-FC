import { checkins } from './checkins';
import { lotteryPublication } from './publish';
import { lotteryEntries } from './entry';
import { lotteryPersonal } from './personal';
import { lotteryReads } from './read';
import { lotteryControls } from './moderate';
import { galleries } from './gallery';
import { lotteryReveals } from './reveal';
export const lotteries = {
  ...lotteryReveals,
  ...galleries,
  ...checkins,
  ...lotteryPublication,
  ...lotteryEntries,
  ...lotteryPersonal,
  ...lotteryReads,
  ...lotteryControls
};
