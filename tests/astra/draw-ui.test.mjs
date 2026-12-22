import test from 'node:test';
import assert from 'node:assert/strict';
import {
  matchingWinners,
  noticeView,
  openPendingList,
  personalDraw,
  publicDraw
} from '../../apps/web/app/preview/lotteries/draw-ui.ts';
import { lotteryPath, readTickets } from '../../apps/web/app/preview/lotteries/lottery-client.ts';

const id = crypto.randomUUID();
const viewer = crypto.randomUUID();
const drawAt = '2028-12-31T15:59:00Z';
const processedAt = '2028-12-31T16:04:00Z';
const serverNow = '2028-12-31T16:05:00Z';
const first = { gameNickname: '本场 001 号', prize: '礼盒' };
const last = { gameNickname: '本场 1000 号', prize: 'VIP 票' };
const result = { drawnAt: drawAt, processedAt, participants: 1000, unassigned: 0, winners: [last, first] };
const draw = {
  id,
  state: 'DRAWN',
  revision: 2,
  creator: { id: crypto.randomUUID(), displayName: '发起者' },
  prizes: [
    { name: '礼盒', quantity: 1 },
    { name: 'VIP 票', quantity: 1 }
  ],
  drawAt,
  serverNow,
  result
};
const mine = { state: 'ACTIVE', source: 'MANUAL', eligible: true, prize: null };
const record = { ...draw, mine };
const seen = Date.parse(processedAt) + 1;

test('the public list projects random draw-local labels and prizes only, keeping the scheduled and processed times', () => {
  const exposed = publicDraw({
    ...record,
    claim: '私人说明',
    seen,
    result: { ...result, winners: [{ ...last, accountId: viewer, name: '不公开' }, first] }
  });
  const winners = [
    { label: '本场 1000 号', prize: 'VIP 票' },
    { label: '本场 001 号', prize: '礼盒' }
  ];
  assert.deepEqual(exposed, { drawnAt: drawAt, processedAt, participants: 1000, unassigned: 0, winners });
  assert.deepEqual(matchingWinners(exposed.winners, ' 001 '), [winners[1]]);
  assert.deepEqual(matchingWinners(exposed.winners, ' vip '), [winners[0]]);
  assert.deepEqual(matchingWinners(exposed.winners, '  '), winners);
  for (const term of [viewer, '私人说明', '不公开'])
    assert.deepEqual(matchingWinners(exposed.winners, term), []);
});

test('discard a contradictory public list rather than expose names, unlisted prizes or ambiguous ticket numbers', () => {
  const invalid = [
    ...[
      '真实昵称',
      '本场 1 号',
      '本场 000 号',
      '本场 1001 号',
      '本场 0002 号',
      '本场 003 号\n',
      '本场 004 号 · 姓名'
    ].map((gameNickname) => ({ winners: [first, { ...last, gameNickname }] })),
    { winners: [first, { ...last, gameNickname: first.gameNickname }] },
    { winners: [last, { ...first, prize: '私人说明' }] },
    { winners: [last, { ...first, prize: last.prize }] },
    { winners: [first] },
    { unassigned: 1 },
    { participants: -1 },
    { processedAt: drawAt }
  ];
  for (const patch of invalid)
    assert.equal(publicDraw({ ...draw, result: { ...result, ...patch } }), undefined);
  for (const state of ['CANCELLED', 'OPEN']) assert.equal(publicDraw({ ...draw, state }), undefined);
});

test('zero people or surplus prizes are final public counts, never a personal outcome', () => {
  for (const participants of [0, 1]) {
    const values = {
      ...result,
      participants,
      unassigned: 2 - participants,
      winners: participants ? [first] : []
    };
    const published = publicDraw({ ...draw, result: values });
    assert.equal(published.participants, participants);
    assert.equal(published.winners.length, participants);
    assert.equal(published.unassigned, 2 - participants);
  }
  const one = { ...record, result: { ...result, participants: 1, unassigned: 1, winners: [first] } };
  assert.deepEqual(personalDraw(one, true), { status: '待揭晓', sealed: true });
});

test('history, details and notices share an unopened state without reading the hidden prize or instructions', () => {
  for (const source of ['AUTO', 'MANUAL']) {
    for (const timestamp of [undefined, null, 0, NaN, '1', seen - 2, Date.parse(serverNow) + 1]) {
      const row = {
        ...record,
        seen: timestamp,
        mine: {
          ...mine,
          source,
          get prize() {
            assert.fail('looked at unopened prize');
          }
        },
        get claim() {
          assert.fail('looked at unopened instructions');
        }
      };
      assert.deepEqual(personalDraw(row, true), { status: '待揭晓', sealed: true });
      assert.equal(noticeView(row, true), 'ticket');
    }
  }
  for (const prize of [null, '礼盒', '未公开奖品']) {
    const row = { ...record, mine: { ...mine, prize } };
    assert.deepEqual(personalDraw(row, true), { status: '待揭晓', sealed: true });
    assert.equal(noticeView(row, true), 'ticket');
  }
});

test('a missing ticket, canceled draw or changed viewer cannot produce a private result or a fake loss', () => {
  const stale = { ...record, seen, mine: { ...mine, prize: '礼盒' } };
  assert.deepEqual(personalDraw(stale, false), { status: '已开奖' });
  assert.equal(noticeView(stale, false), undefined);
  for (const change of [{ state: 'WITHDRAWN' }, { state: 'NONE' }, { eligible: false }]) {
    const row = { ...stale, mine: { ...stale.mine, ...change } };
    assert.deepEqual(personalDraw(row, true), { status: '未参与' });
    assert.equal(noticeView(row, true), undefined);
  }
  assert.equal(noticeView({ ...stale, result: null }, true), undefined);
  assert.equal(noticeView({ ...stale, state: 'OPEN' }, true), undefined);
  const canceled = { ...stale, state: 'CANCELLED', result: null };
  assert.equal(noticeView(canceled, true), 'detail');
  assert.deepEqual(personalDraw(canceled, true), { status: '已取消' });
});

test('only a valid private reveal timestamp allows a later result, independent of the selected tab', () => {
  assert.deepEqual(personalDraw({ ...record, seen }, true), { status: '未中奖', revealed: true });
  const row = { ...record, seen, mine: { ...mine, prize: '礼盒' } };
  assert.deepEqual(personalDraw(row, true), { status: '已中奖', revealed: true, prize: '礼盒' });
  assert.equal(noticeView(row, true), 'detail');
  assert.equal(personalDraw({ ...row, mine: { ...mine, prize: '其他信息' } }, true).sealed, true);
});

test('opening a pending ticket leaves history mode and targets the right page for the current viewer', () => {
  const history = {
    state: { astraList: 'entry', astraDetail: 'modal', ticket: 'private' },
    replaceState(state, _, url) {
      this.state = state;
      this.url = url;
    }
  };
  openPendingList({ history });
  assert.deepEqual(history.state, { astraList: 'entry' });
  assert.equal(history.url, '/lotteries');
  const lookup = { category: 'pending', page: 1, target: id };
  const params = new URLSearchParams(lotteryPath(lookup, viewer).split('?')[1]);
  assert.equal(params.get('target'), id);
  assert.equal(params.get('expectedViewer'), viewer);
  assert.equal(lotteryPath(lookup, 'anonymous'), null);
});

test('a detail notification re-reads the current private ticket, discarding stale public hints and removed targets', async () => {
  const source = { ...draw, seen, claim: 'private', mine: { ...mine, prize: '礼盒' } };
  const path = lotteryPath({ id }, viewer);
  const signal = new AbortController().signal;
  const guest = await readTickets('anonymous', path, signal, async () => source);
  assert.equal(noticeView(guest.items[0], false), undefined);
  const privateRead = (items) =>
    readTickets(viewer, path, signal, async (url) => {
      if (url === path) return source;
      const params = new URLSearchParams(url.split('?')[1]);
      assert.equal(params.get('ids'), id);
      assert.equal(params.get('expectedViewer'), viewer);
      return { pending: items.length, items };
    });
  const page = await privateRead([{ id, entryVersion: 2, mine, isCreator: false, canModerate: false }]);
  assert.equal(noticeView(page.items[0], true), 'ticket');
  assert.equal(page.items[0].claim, undefined);
  assert.equal(page.items[0].seen, undefined);
  await assert.rejects(privateRead([]), /抽奖信息有变化/);
});
