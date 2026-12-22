import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, test } from 'node:test';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { restore } from '../fixtures/astra-lifecycle.mjs';
import {
  base,
  day,
  minute,
  drawDetail,
  mine,
  moderate,
  getAt,
  writeAt
} from '../fixtures/astra-lotteries.mjs';
import {
  accountId,
  draw,
  deliver,
  current,
  tickets,
  summary,
  deliveries,
  notices,
  openDraw,
  disable
} from '../fixtures/astra-draw.mjs';

let isolated, db, creator, owner;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  creator = await member(db);
  owner = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());
const due = base + day,
  now = due + 1;
const claim = '领取时请联系本场发起者';
const prize = '合影纪念奖';
const page = (actor, category, query = {}, at = now, status = 200) =>
  getAt(actor, 'lotteries/page', { category, ...query }, at, status);
const privateRows = (actor, query = {}, at = now, status = 200) =>
  getAt(actor, 'lotteries/mine', query, at, status);
const pending = (actor, at = now) => privateRows(actor, {}, at).then((data) => data.pending);
const notice = (actor, id, at, status = 200) => getAt(actor, 'inbox/notice', { id }, at, status);
const rowIds = (rows) => rows.map((item) => item.id);
function keys(row, allowed) {
  assert.deepEqual(Object.keys(row).sort(), allowed.split(' ').sort());
}
function noValues(data, values) {
  const raw = JSON.stringify(data);
  assert.ok(
    values.every((value) => !raw.includes(value)),
    '响应中出现了不应公开的内容'
  );
}
function unrevealed(row) {
  keys(row, 'id entryVersion isCreator canModerate mine');
  keys(row.mine, 'gameNickname membership eligible reason count prize state source joinedAt');
  assert.equal(row.mine.prize, null);
  assert.equal(row.mine.state, 'ACTIVE');
  assert.equal(row.mine.eligible, true);
  noValues(row, [claim, prize]);
}

test('公开结果只展示人数、奖品和场内匿名编号，详情与历史页一致。普通成员、发起人和超管都不能看到对照表', async () => {
  const roster = [await member(db), await member(db), await member(db, { membership: 'FRIEND' })];
  const title = '匿名编号展示';
  const event = await openDraw(creator, roster, due, {
    title,
    claim,
    prizes: [{ name: prize, quantity: 2 }]
  });
  await draw(db, event, now);
  const rows = await tickets(db, event);
  const withheld = [
    claim,
    ...rows.map((x) => x.id),
    ...roster.flatMap((actor) => [accountId(actor), actor.account.name])
  ];
  const expected = {
    drawnAt: new Date(due).toISOString(),
    processedAt: new Date(now).toISOString(),
    participants: 3,
    unassigned: 0,
    winners: rows
      .filter((row) => row.prizeId !== null)
      .map((item) => ({ gameNickname: '本场 ' + String(item.number).padStart(3, '0') + ' 号', prize }))
  };
  assert.equal(expected.winners.length, 2);
  for (const actor of [null, creator, owner, ...roster]) {
    const view = await drawDetail(actor, event, now);
    assert.equal(view.state, 'DRAWN');
    assert.deepEqual(view.result, expected);
    keys(
      view,
      'id title kind mode audience month minDays revision drawAt serverNow state createdAt prizes creator result'
    );
    noValues(view, withheld);
    const history = await page(actor, 'completed', { q: title });
    assert.deepEqual(history.items, [view]);
    noValues(history, withheld);
    for (const category of ['ongoing', 'home'])
      assert.deepEqual((await page(actor, category, { q: title })).items, []);
  }
  assert.equal(await pending(owner), 0);
  assert.equal(await pending(creator), 0);
  await privateRows(null, { ids: event.id }, now, 401);
  for (const actor of roster) {
    const own = await mine(actor, event, now);
    unrevealed(own);
    assert.equal(own.mine.gameNickname, actor.account.name);
    assert.equal(await pending(actor), 1);
    const hidden = await privateRows(actor, { ids: event.id, number: rows[0].number });
    assert.deepEqual(hidden.items, [own]);
    noValues(
      hidden,
      rows.map((x) => x.id)
    );
    await privateRows(actor, { ids: event.id, accountId: accountId(owner) }, now, 400);
  }
});

test('中奖与未中者收到相同待揭晓提醒，铃铛和详情无奖品或领取信息，标记已读和删除通知不会消耗待揭晓券', async () => {
  const people = [await member(db), await member(db)];
  const event = await openDraw(creator, people, due, { claim, prizes: [{ name: prize, quantity: 1 }] });
  await draw(db, event, now);
  await deliver(db, event, now + 1);
  const rows = await tickets(db, event);
  assert.equal(rows.filter((row) => row.prizeId).length, 1);
  const delivered = await notices(db, event);
  assert.equal(delivered.length, 2);
  const texts = new Set();
  for (const actor of people) {
    const item = delivered.find((row) => row.recipientId === accountId(actor));
    assert.equal(item.type, '抽奖');
    assert.equal(item.actorId, null);
    const view = await notice(actor, item.id, now + 2);
    assert.equal(view.target, 'lottery');
    assert.equal(view.subjectId, event.id);
    assert.match(view.text, /待揭晓/);
    assert.doesNotMatch(view.text, /中奖|未中|领取|本场 \d+ 号/);
    texts.add(view.text);
    const inbox = await getAt(actor, 'inbox', { category: '抽奖', page: 1 }, now + 2);
    const bell = inbox.bell.find((x) => x.id === item.id);
    assert.equal(bell.text, view.text);
    noValues([view, bell], [claim, prize, ...rowIds(rows)]);
    unrevealed(await mine(actor, event, now + 2));
    await notice(owner, item.id, now + 2, 404);
    for (const status of ['read', 'deleted']) {
      await writeAt(actor, 'inbox/mark', { id: item.id, status }, now + 2);
      assert.equal(await pending(actor, now + 2), 1);
    }
  }
  assert.equal(texts.size, 1);
});

test('待揭晓按本人资格和预定时间倒序分页，同一时刻用场次号排序。伪造 pinned 或 target 均不能取回别人的券', async () => {
  const actor = await member(db),
    outsider = await member(db);
  const records = [];
  for (let i = 0; i < 8; i++) {
    const when = due + Math.floor(i / 2) * minute;
    const title = (i % 2 ? '待揭晓甲' : '待揭晓乙') + i;
    const event = await openDraw(creator, [actor], when, { title, claim }, base);
    records.push({ ...event, when, title });
  }
  const foreign = await openDraw(creator, [outsider], due);
  const processed = due + 10 * minute;
  for (const event of [foreign, ...records]) await draw(db, event, processed);
  records.sort((a, b) => b.when - a.when || (a.id < b.id ? -1 : 1));
  await page(null, 'pending', {}, processed, 401);
  const query = {
    expectedViewer: accountId(actor),
    pinned: [foreign.id, randomUUID(), records[0].id].join(',')
  };
  const first = await page(actor, 'pending', query, processed);
  const second = await page(actor, 'pending', { ...query, page: 2 }, processed);
  assert.deepEqual(
    [first.total, first.totalPages, first.pageSize, first.items.length, second.items.length],
    [8, 2, 5, 5, 3]
  );
  assert.deepEqual(rowIds([...first.items, ...second.items]), rowIds(records));
  const target = await page(actor, 'pending', { target: records.at(-1).id }, processed);
  assert.equal(target.page, 2);
  assert.deepEqual(rowIds(target.items), rowIds(records.slice(-3)));
  const filtered = await page(actor, 'pending', { q: '待揭晓甲' }, processed);
  assert.deepEqual(rowIds(filtered.items), rowIds(records.filter((item) => item.title.includes('甲'))));
  assert.equal(await pending(actor, processed), 8);
  const one = await privateRows(actor, { ids: records[0].id }, processed);
  assert.equal(one.pending, 8);
  unrevealed(one.items[0]);
  const isolated = await page(
    outsider,
    'pending',
    { pinned: rowIds(records).join(','), target: records[0].id },
    processed
  );
  assert.deepEqual(rowIds(isolated.items), [foreign.id]);
  assert.equal(await pending(outsider, processed), 1);
  await page(outsider, 'pending', query, processed, 409);
});

test('开奖后停用导致通知跳过，其他人仍投递。恢复后可重读本人券但不补发历史消息', async () => {
  const actor = await member(db),
    active = await member(db);
  const event = await openDraw(creator, [actor, active], due, {
    claim,
    prizes: [{ name: prize, quantity: 1 }]
  });
  await draw(db, event, now);
  const sealed = await tickets(db, event);
  await disable(owner, actor, now + 1);
  await deliver(db, event, now + 2);
  const sent = await deliveries(db, event);
  assert.equal(sent.length, 2);
  const skipped = sent.find((item) => item.accountId === accountId(actor));
  assert.equal(skipped.sentAt, null);
  assert.equal(skipped.skippedAt.getTime(), now + 2);
  assert.deepEqual(
    (await notices(db, event)).map((item) => item.recipientId),
    [accountId(active)]
  );
  await privateRows(actor, { ids: event.id }, now + 3, 401);
  const fresh = await restore(owner, actor, now + 3);
  unrevealed(await mine(fresh, event, now + 4));
  assert.equal(await pending(fresh, now + 4), 1);
  await deliver(db, event, now + 5);
  assert.deepEqual(await deliveries(db, event), sent);
  assert.deepEqual(await tickets(db, event), sealed);
  assert.equal((await notices(db, event)).length, 1);
});

test('开奖后下架保留内部结果和资格券，停止尚未投递的通知，已投递消息失去目标和内容', async () => {
  const actor = await member(db);
  for (const sent of [false, true]) {
    const title = sent ? '已通知后下架' : '未通知前下架';
    const event = await openDraw(creator, [actor], due, {
      title,
      claim,
      prizes: [{ name: prize, quantity: 1 }]
    });
    await draw(db, event, now);
    if (sent) await deliver(db, event, now + 1);
    const before = await summary(db, event);
    const roster = await tickets(db, event);
    const messages = await notices(db, event);
    assert.equal(messages.length, sent ? 1 : 0);
    assert.equal(await pending(actor, now + 1), 1);
    if (sent) assert.equal((await notice(actor, messages[0].id, now + 1)).target, 'lottery');
    await moderate(owner, await current(db, event), now + 2);
    assert.equal(await draw(db, event, now + 3), null);
    await deliver(db, event, now + 3);
    assert.deepEqual(await summary(db, event), before);
    assert.deepEqual(await tickets(db, event), roster);
    assert.deepEqual(await notices(db, event), messages);
    for (const viewer of [null, actor, owner, creator]) await drawDetail(viewer, event, now + 3, 404);
    assert.equal(await mine(actor, event, now + 3), undefined);
    assert.equal(await pending(actor, now + 3), 0);
    for (const category of ['pending', 'completed', 'ongoing', 'home']) {
      assert.deepEqual(
        (await page(actor, category, { q: title, target: event.id, pinned: event.id }, now + 3)).items,
        []
      );
    }
    if (sent) {
      const missing = await notice(actor, messages[0].id, now + 3);
      assert.ok(!missing.target && !missing.subjectId);
      noValues(missing, [title, claim, prize, event.id]);
    }
  }
});
