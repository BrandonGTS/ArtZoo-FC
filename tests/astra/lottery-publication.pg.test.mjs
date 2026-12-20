import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { beijingMonthKey, toBeijingParts } from '@artzoo/domain';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  base,
  minute,
  hour,
  day,
  beijing,
  lotteryDraft,
  monthlyDraft,
  createLottery,
  drawDetail,
  mine,
  getAt,
  writeAt
} from '../fixtures/astra-lotteries.mjs';

let isolated, db;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
});
after(async () => isolated?.close());
const create = 'lotteries/create';
const receipt = (viewer, requestId, status = 200) =>
  getAt(viewer, 'lotteries/publication', { requestId }, base + 1, status);
const published = (actor) => db.lottery.count({ where: { creatorId: actor.account.id } });
const jan = beijingMonthKey(base);
const feb = base + 31 * day;
const name = '同名纪念奖';
const secret = '领奖请联系发起人，仅中奖本人可见';

test('发起资格按身份与职责组合判断，游客、普通亲友和切号的旧页面不能发布或读取他人的回执', async () => {
  const draft = lotteryDraft(base + day);
  const friend = await member(db, { membership: 'FRIEND' });
  await createLottery(null, draft, base, { status: 401 });
  await createLottery(friend, draft, base, { status: 403 });
  await receipt(null, randomUUID(), 401);
  for (const role of ['NONE', 'ADMIN', 'SUPER_ADMIN']) {
    for (const membership of ['MEMBER', 'FRIEND']) {
      if (role === 'NONE' && membership === 'FRIEND') continue;
      const creator = await member(db, { role, membership });
      const requestId = randomUUID();
      await writeAt(creator, create, { draft, expectedViewer: friend.account.id }, base, 409);
      const result = await createLottery(creator, draft, base, { requestId });
      assert.deepEqual(await receipt(creator, requestId), result);
      await receipt(friend, requestId, 404);
      await receipt(creator, randomUUID(), 404);
      const row = await mine(creator, result, base + 1);
      assert.equal(row.isCreator, true);
      assert.equal(row.canModerate, false);
      assert.equal((await drawDetail(creator, result, base + 1)).creator.id, creator.account.id);
      assert.equal(await published(creator), 1);
    }
  }
  assert.equal(await published(friend), 0);
});

test('同号并发发布只建一场，同名奖项仍各有独立编号和位置，原请求不能借换标题或身份重复使用', async () => {
  const creator = await member(db),
    other = await member(db);
  const requestId = randomUUID();
  const prizes = Array.from({ length: 20 }, () => ({ name, quantity: 50 }));
  const draft = lotteryDraft(base + hour, { title: '彩'.repeat(80), prizes, claim: '领'.repeat(500) });
  const publish = () => createLottery(creator, draft, base, { requestId });
  const [first, second] = await Promise.all([publish(), publish()]);
  assert.deepEqual(second, first);
  assert.deepEqual(Object.keys(first).sort(), ['id', 'revision']);
  assert.equal(first.revision, 1);
  const row = await db.lottery.findUniqueOrThrow({
    where: { id: first.id },
    include: { prizes: { orderBy: { position: 'asc' } } }
  });
  assert.equal(row.createdAt.getTime(), base);
  assert.equal(row.drawAt.getTime(), base + hour);
  assert.equal(row.claim, draft.claim);
  assert.equal(row.publicationId, requestId);
  assert.equal(row.prizes.length, 20);
  assert.deepEqual(
    row.prizes.map((p) => p.position),
    Array.from({ length: 20 }, (_, i) => i + 1)
  );
  assert.equal(new Set(row.prizes.map((p) => p.id)).size, 20);
  const publicRow = await drawDetail(null, first, base + 1);
  assert.deepEqual(
    publicRow.prizes,
    row.prizes.map(({ id, name, quantity }) => ({ id, name, quantity }))
  );
  assert.equal(publicRow.creator.id, '');
  assert.equal(publicRow.serverNow, new Date(base + 1).toISOString());
  assert.equal(publicRow.createdAt, new Date(base).toISOString());
  assert.equal(publicRow.drawAt, new Date(base + hour).toISOString());
  assert.equal(publicRow.result, null);
  assert.equal(publicRow.state, 'OPEN');
  assert.ok(!JSON.stringify(publicRow).includes(draft.claim));
  assert.deepEqual(await receipt(creator, requestId), first);
  await createLottery(creator, { ...draft, title: '更名' }, base + 1, { requestId, status: 409 });
  await createLottery(other, draft, base + 1, { requestId, status: 409 });
  assert.equal(await published(creator), 1);
  assert.equal(await published(other), 0);
});

test('普通场次约束标题、奖项数量和总份数，支持单项一千份，非法请求不留场次或奖品', async () => {
  const actor = await member(db);
  const prize = { name, quantity: 1 };
  const before = await db.lotteryPrize.count();
  for (const patch of [
    { title: '' },
    { title: '   ' },
    { title: '彩'.repeat(81) },
    { kind: 'other' },
    { mode: 'AUTO' },
    { audience: 'ALL' },
    { month: jan },
    { minDays: 1 },
    { prizes: [] },
    { prizes: Array.from({ length: 21 }, () => prize) },
    { prizes: [{ ...prize, name: ' ' }] },
    { prizes: [{ ...prize, name: '奖'.repeat(81) }] },
    ...[0, -1, 1.5, 1001, '1'].map((quantity) => ({ prizes: [{ name, quantity }] })),
    { prizes: [{ name, quantity: 1000 }, prize] },
    { claim: '领'.repeat(501) },
    { claim: 42 },
    { prizes: [null] },
    { prizes: 'invalid' }
  ])
    await createLottery(actor, lotteryDraft(base + day, patch), base, { status: 400 });
  assert.equal(await published(actor), 0);
  assert.equal(await db.lotteryPrize.count(), before);
  const result = await createLottery(
    actor,
    lotteryDraft(base + day, {
      title: '喜',
      prizes: [{ name: '奖'.repeat(80), quantity: 1000 }],
      claim: secret
    })
  );
  const live = await drawDetail(null, result, base);
  assert.equal(live.prizes[0].quantity, 1000);
  assert.ok(!JSON.stringify(live).includes(secret));
});

test('开奖时间必须为真实的北京时间整分钟且晚于锁内时间，拒绝月底溢出和不等价格式', async () => {
  const actor = await member(db);
  const year = toBeijingParts(base).year;
  const next = beijing(base + minute);
  for (const drawAt of [
    beijing(base - minute),
    beijing(base),
    next.slice(0, 16),
    next.replace('+08:00', 'Z'),
    next.replace('+08:00', '+09:00'),
    next.replace(':00+08:00', ':01+08:00'),
    year + '-02-30T12:00:00+08:00',
    year + '-01-01T24:00:00+08:00'
  ])
    await createLottery(actor, lotteryDraft(base + minute, { drawAt }), base, { status: 400 });
  assert.equal(await published(actor), 0);
  await createLottery(actor, lotteryDraft(base + minute), base + minute - 1);
  assert.equal(await published(actor), 1);
});

test('月签含今天按北京自然日计算。月底剩三日可设三日整点开奖，未来月按该月首日与闰年天数计算', async () => {
  const actor = await member(db);
  const late = feb - 2 * day - 1;
  const month = beijingMonthKey(feb);
  for (const draft of [
    monthlyDraft(jan, 4, feb + day),
    monthlyDraft(jan, 3, feb - minute),
    monthlyDraft(jan, 0, feb),
    monthlyDraft(jan, 1.5, feb),
    monthlyDraft(jan, 1, feb, { mode: 'MANUAL' }),
    monthlyDraft(jan, 1, feb, { month: null }),
    monthlyDraft(jan, 1, feb, { minDays: null }),
    monthlyDraft(jan.slice(0, -2) + '13', 1, feb),
    monthlyDraft(month, 1, feb + day - minute)
  ])
    await createLottery(actor, draft, late, { status: 400 });
  await createLottery(actor, monthlyDraft(jan, 3, feb), late);
  await createLottery(actor, monthlyDraft(jan, 1, feb), feb - 1);
  await createLottery(actor, monthlyDraft(jan, 1, feb + day), feb, { status: 400 });
  await createLottery(actor, monthlyDraft(month, 1, feb + day), late);
  const year = toBeijingParts(base).year;
  const leap = year + 4 - (year % 4);
  const leapEnd = Date.parse(leap + '-03-01T00:00:00+08:00');
  const leapMonth = leap + '-02';
  const opening = leapEnd - 30 * day;
  await createLottery(actor, monthlyDraft(leapMonth, 30, leapEnd + day), opening, { status: 400 });
  await createLottery(actor, monthlyDraft(leapMonth, 29, leapEnd - minute), opening, { status: 400 });
  await createLottery(actor, monthlyDraft(leapMonth, 29, leapEnd), opening);
  assert.equal(await published(actor), 4);
});

test('每人每小时三十场，最后一份回执在满额后仍能重放，超限不影响另一位发起者', async () => {
  const creator = await member(db),
    another = await member(db);
  const requestId = randomUUID();
  const draft = lotteryDraft(base + day);
  for (let index = 0; index < 29; index++) await createLottery(creator, draft);
  const last = await createLottery(creator, draft, base, { requestId });
  await createLottery(creator, draft, base + 1, { status: 429 });
  assert.deepEqual(await createLottery(creator, draft, base + 1, { requestId }), last);
  assert.deepEqual(await receipt(creator, requestId), last);
  assert.equal(await published(creator), 30);
  await createLottery(another, draft);
  assert.equal(await published(another), 1);
});
