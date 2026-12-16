import { isLotteryPrizeImageUrl, type LotteryInput, type LotteryView } from '@artzoo/domain';
import type { PreviewAccess } from '../profile/preview-access';
import { stickers } from '../../../components/stickers/sticker-codec';

const sampleArt: Record<string, string> = { coins: '05', fox: '11', seaside: '12', garden: '06' };

export function displayPrizeImage(value: unknown, example: boolean): value is string {
  return (
    isLotteryPrizeImageUrl(value) ||
    (example && stickers.some((sticker) => sticker.url === value)) ||
    (example &&
      typeof value === 'string' &&
      /^data:image\/(?:png|jpeg|gif|webp|avif|bmp|tiff);base64,[a-zA-Z0-9+/=]+$/.test(value))
  );
}

export function publishedSample(input: LotteryInput): LotteryView {
  const { idempotencyKey: id, ...settings } = input;
  const now = new Date().toISOString();
  const monthly = settings.kind === 'MONTHLY';
  return {
    ...settings,
    id,
    createdAt: now,
    serverNow: now,
    state: 'OPEN',
    result: null,
    isCreator: true,
    creator: { id: 'demo', displayName: '你' },
    mine: {
      gameNickname: '你',
      membership: 'MEMBER',
      eligible: !monthly,
      reason: monthly ? '签到天数尚未达标' : null,
      count: monthly ? 0 : null,
      prize: null,
      state: 'NONE',
      source: null,
      joinedAt: null
    }
  };
}

// The guest preview uses a fixed calendar. Its tickets never go to a participation endpoint.
function sample(
  id: string,
  title: string,
  name: string,
  quantity: number,
  day: string,
  creator: string,
  extras: LotteryView['prizes'] = []
): LotteryView {
  const monthly = id === 'coins';
  return {
    id,
    title,
    kind: monthly ? 'MONTHLY' : 'ORDINARY',
    mode: monthly ? 'AUTO' : 'MANUAL',
    audience: ['potion', 'coins', 'gifts', 'seaside'].includes(id) ? 'MEMBER_FRIEND' : 'MEMBER',
    month: monthly ? '2026-12' : null,
    minDays: monthly ? 15 : null,
    prizes: [{ name, quantity, imageUrl: stickers.find((s) => s.id === sampleArt[id])?.url }, ...extras],
    drawAt: '2026-' + day + ':00+08:00',
    createdAt: '2026-11-01T08:00:00+08:00',
    creator: { id: creator, displayName: creator },
    state: 'OPEN',
    result: null,
    isCreator: false,
    serverNow: '2026-12-12T12:00:00+08:00',
    mine: {
      gameNickname: '你',
      membership: 'MEMBER',
      eligible: !monthly,
      reason: monthly ? '签到未满 15 天' : null,
      count: monthly ? 12 : null,
      prize: null,
      state: 'NONE',
      source: null,
      joinedAt: null
    }
  };
}

export function ticketForViewer(row: LotteryView, access: PreviewAccess): LotteryView {
  const membership = access.membership ?? '';
  if (access.canEnterLottery(row.audience)) return { ...row, mine: { ...row.mine, membership } };
  return {
    ...row,
    isCreator: access.signed && row.isCreator,
    result: row.result && {
      ...row.result,
      winners: row.result.winners.map((winner) =>
        winner.gameNickname === '你' ? { ...winner, gameNickname: '白桃乌龙' } : winner
      )
    },
    mine: {
      membership,
      gameNickname: '',
      eligible: false,
      reason: access.signed ? '仅正式成员' : '请登录',
      count: null,
      prize: null,
      state: 'NONE',
      source: null,
      joinedAt: null
    }
  };
}

export function enterSample(row: LotteryView): LotteryView {
  const count = row.kind === 'MONTHLY' ? (row.mine.count ?? 0) + 1 : null;
  if (count && count < row.minDays!) return { ...row, mine: { ...row.mine, count } };
  return {
    ...row,
    mine: {
      ...row.mine,
      count,
      eligible: true,
      reason: null,
      state: 'ACTIVE',
      source: row.mode,
      joinedAt: row.serverNow
    }
  };
}

export function drawSample(row: LotteryView): LotteryView {
  const won = ['potion', 'coins', 'winter'].includes(row.id);
  const names = [
    won ? '你' : '云间月',
    '小明',
    '小红',
    '星野',
    '芝麻',
    '薄荷',
    '小麦',
    '三月',
    '晴空',
    '甜筒'
  ];
  const prizes = row.prizes.flatMap(({ name, quantity }) => Array<string>(quantity).fill(name));
  const winners = prizes.slice(0, names.length).map((prize, i) => ({ gameNickname: names[i]!, prize }));
  return {
    ...row,
    state: 'DRAWN',
    serverNow: row.drawAt,
    mine: { ...row.mine, prize: won ? winners[0]!.prize : null },
    result: {
      participants: 30,
      drawnAt: row.drawAt,
      processedAt: row.drawAt,
      unassigned: prizes.length - winners.length,
      winners
    }
  };
}

export const samples = [
  sample('potion', '星芒节快乐！', '幻想药', 3, '12-25T20:00', 'Brandon', [
    { name: '星芒节礼盒', quantity: 2 },
    { name: '驯鹿坐骑', quantity: 1 }
  ]),
  sample('coins', '十二月签到礼', '1,000 万金币', 1, '12-31T21:00', '小满'),
  enterSample(sample('fox', '森林里的小伙伴', '小狐妖宠物', 2, '12-21T19:30', '栗子')),
  sample('gifts', '暖冬交换礼物', '神秘礼盒', 3, '12-28T22:00', '橘子汽水'),
  sample('tea', '午后茶会', '红茶套装', 2, '12-20T15:00', '抹茶'),
  sample('market', '冒险者年末集市', '飞行坐骑', 1, '12-29T21:00', '云间月', [
    { name: '迷你仙人掌', quantity: 1 },
    { name: '纯白染剂', quantity: 2 },
    { name: '墨黑染剂', quantity: 2 },
    { name: '古典庭院长椅', quantity: 1 },
    { name: '管弦乐琴乐谱', quantity: 1 },
    { name: '魔法棱晶礼袋', quantity: 1 },
    { name: '巧克力蛋糕', quantity: 1 }
  ]),
  sample('cat', '猫咪领养日', '小猫宠物', 2, '12-19T20:30', '小满'),
  sample('seaside', '海钓归来', '观赏鱼缸', 1, '12-18T20:00', '团子'),
  enterSample(sample('dye', '冬日衣橱', '染剂礼盒', 4, '12-17T21:00', '薄荷')),
  sample('garden', '花房开放日', '花束', 5, '12-16T20:00', '春野'),
  sample('music', '晚安音乐会', '管弦乐琴', 1, '12-15T22:00', '星野'),
  drawSample(enterSample(sample('winter', '初冬小惊喜', '暖心礼盒', 2, '12-08T19:00', '团子'))),
  drawSample(enterSample(sample('forest', '秋日游园会', '小狐妖宠物', 1, '11-30T20:00', '栗子'))),
  ...[
    sample('bakery', '面包店开张', '手作面包篮', 3, '11-28T20:00', '小麦'),
    sample('maps', '寻宝夜的战利品', '藏宝图', 2, '11-26T21:00', 'Brandon', [
      { name: '神秘宝箱', quantity: 1 }
    ]),
    sample('library', '图书馆奇遇', '古典书架', 1, '11-24T21:00', '芝麻'),
    sample('leaves', '落叶季', '庭院枫树', 2, '11-20T20:30', '春野'),
    sample('camp', '星空露营', '露营帐篷', 1, '11-18T20:00', '云间月')
  ].map(drawSample)
];
