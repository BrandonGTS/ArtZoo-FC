import { randomUUID } from 'node:crypto';
import { lock } from '@artzoo/db/astra';
import { earliestMonthlyDrawAt, monthlyLotteryWindow, toBeijingPicker } from '@artzoo/domain';
import {
  choice,
  conflict,
  forbidden,
  id,
  integer,
  missing,
  reject,
  signed,
  text,
  type Input,
  type Registry
} from '../contract';
import { imageId, imageUrl, setImages } from '../media/references';
import { chargeIn, fingerprint } from '../service';
import { calendarMonth } from './checkins';
import { gate } from './gate';

function object(value: unknown, keys: string[], field: string): Input {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).some((k) => !keys.includes(k))
  )
    reject('VALIDATION_ERROR', '请检查抽奖信息。', 400, field);
  return value as Input;
}
function prize(item: unknown, index: number) {
  const source = object(item, ['name', 'quantity', 'imageUrl'], 'prizes');
  if ('imageUrl' in source && imageUrl(imageId(source.imageUrl)) !== source.imageUrl)
    reject('VALIDATION_ERROR', '请选择已上传的奖品图片。', 400, 'image');
  return {
    name: text(source.name, 'name', 80),
    quantity: integer(source.quantity, 'quantity', 1, 1000),
    position: index + 1,
    imageUrl: typeof source.imageUrl === 'string' ? source.imageUrl : null
  };
}
function draft(input: unknown) {
  const d = object(
    input,
    ['title', 'kind', 'mode', 'audience', 'drawAt', 'month', 'minDays', 'prizes', 'claim'],
    'draft'
  );
  const title = text(d.title, 'title', 80);
  const kind = choice(d.kind, ['ORDINARY', 'MONTHLY'] as const, 'kind');
  const mode = choice(d.mode, [kind === 'ORDINARY' ? 'MANUAL' : 'AUTO'] as const, 'mode');
  const audience = choice(d.audience, ['MEMBER', 'MEMBER_FRIEND'] as const, 'audience');
  const claim = 'claim' in d ? text(d.claim, 'claim', 500, 0) : '';
  if (typeof d.drawAt !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\+08:00$/.test(d.drawAt))
    reject('VALIDATION_ERROR', '请按北京时间选择开奖日期和分钟。', 400, 'drawAt');
  const drawAt = new Date(d.drawAt);
  if (!Number.isFinite(drawAt.getTime()) || toBeijingPicker(drawAt, 'second') + '+08:00' !== d.drawAt)
    reject('VALIDATION_ERROR', '请选择有效的开奖时间。', 400, 'drawAt');
  if (kind === 'ORDINARY' && (d.month !== null || d.minDays !== null))
    reject('VALIDATION_ERROR', '普通抽奖不设签到条件。');
  const month = kind === 'MONTHLY' ? calendarMonth(d.month) : null;
  const minDays = month ? integer(d.minDays, 'minDays', 1, 31) : null;
  if (!Array.isArray(d.prizes) || d.prizes.length < 1 || d.prizes.length > 20)
    reject('VALIDATION_ERROR', '请设置 1 到 20 个奖项。', 400, 'prizes');
  const prizes = d.prizes.map(prize);
  if (prizes.reduce((sum, item) => sum + item.quantity, 0) > 1000)
    reject('VALIDATION_ERROR', '所有奖项合计不能超过 1000 份。', 400, 'prizes');
  return { title, kind, mode, audience, month, minDays, claim, drawAt, prizes };
}
function checkTime({ drawAt, month, minDays }: ReturnType<typeof draft>, now: Date) {
  if (drawAt <= now) reject('VALIDATION_ERROR', '开奖时间须在当前时间之后。', 400, 'drawAt');
  if (month && minDays) {
    if (monthlyLotteryWindow(month, now).maxDays < minDays)
      reject('VALIDATION_ERROR', '目标月份剩余可签到日不足。', 400, 'minDays');
    if (drawAt < earliestMonthlyDrawAt(month, minDays, now))
      reject('VALIDATION_ERROR', '请给参与者留足签到时间。', 400, 'drawAt');
  }
}
const receipt = { id: true, revision: true } as const;
export const lotteryPublication: Registry = {
  'lotteries/publication': {
    access: 'user',
    async run(tx, ctx) {
      const requestId = id(ctx.query.get('requestId'), 'requestId');
      const creatorId = signed(ctx).id;
      await lock(tx, 'request:lotteries/create:' + creatorId + ':' + requestId);
      await gate(tx, ctx);
      return (
        (await tx.lottery.findUnique({
          where: { creatorId_publicationId: { creatorId, publicationId: requestId } },
          select: receipt
        })) ?? missing()
      );
    }
  },
  'lotteries/create': {
    access: 'user',
    write: true,
    async run(tx, ctx) {
      const createdAt = await gate(tx, ctx, 'write');
      const { id: creatorId, membership, role } = signed(ctx);
      if (membership !== 'MEMBER' && role === 'NONE') forbidden();
      const publicationId = ctx.requestId;
      const input = draft(ctx.body.draft);
      const signature = fingerprint('lottery:' + JSON.stringify(input));
      const prior = await tx.lottery.findFirst({
        where: { publicationId },
        select: { id: true, creatorId: true, signature: true }
      });
      if (prior) {
        if (prior.creatorId !== creatorId || prior.signature !== signature) conflict('此发布编号已被使用。');
        return { id: prior.id, revision: 1 };
      }
      checkTime(input, createdAt);
      await chargeIn(tx, [{ key: 'lottery:publish:' + creatorId, seconds: 3600, limit: 30 }]);
      const { prizes, ...fields } = input;
      const items = prizes.map((p) => ({ ...p, id: randomUUID() }));
      const row = await tx.lottery.create({
        data: {
          ...fields,
          creatorId,
          createdAt,
          publicationId,
          signature,
          prizes: { createMany: { data: items } }
        },
        select: receipt
      });
      for (const item of items)
        if (item.imageUrl)
          await setImages(
            tx,
            {
              subject: 'lottery-prize',
              targetId: item.id,
              ownerId: creatorId,
              kind: 'prize',
              audience: 'PUBLIC'
            },
            [item.imageUrl]
          );
      return row;
    }
  }
};
