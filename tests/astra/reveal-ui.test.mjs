import assert from 'node:assert/strict';
import test from 'node:test';
import { AccountApiError } from '../../apps/web/components/account/api.ts';
import { personalDraw, noticeView } from '../../apps/web/app/preview/lotteries/draw-ui.ts';
import { lotteryPath, readTickets } from '../../apps/web/app/preview/lotteries/lottery-client.ts';
import {
  verifiedTicket,
  prizeFor,
  canViewDraw,
  revealTicket,
  ticketPins,
  scratchEnough
} from '../../apps/web/app/preview/lotteries/reveal-client.ts';

const id = crypto.randomUUID(),
  owner = crypto.randomUUID(),
  prizeId = crypto.randomUUID();
const now = Date.parse('2028-04-01T01:00:00Z'),
  seen = now + 500;
const iso = (ms) => new Date(ms).toISOString();
const prize = '同名奖品';
const image = () => '/api/astra/media/' + crypto.randomUUID() + '/preview';
const prizes = [
  { id: crypto.randomUUID(), name: prize, quantity: 2, imageUrl: image() },
  { id: prizeId, name: prize, quantity: 1, imageUrl: image() }
];
const publicDraw = {
  id,
  revision: 2,
  drawAt: iso(now - 5000),
  serverNow: iso(now),
  state: 'DRAWN',
  creator: { id: crypto.randomUUID(), displayName: '发起人' },
  prizes,
  result: {
    drawnAt: iso(now - 5000),
    processedAt: iso(now - 1000),
    participants: 1,
    unassigned: 2,
    winners: [{ gameNickname: '本场 001 号', prize }]
  }
};
const mine = { state: 'ACTIVE', source: 'MANUAL', prize: null, eligible: true };
const ownerFields = { id, entryVersion: 2, isCreator: false, canModerate: false, mine };
const row = { ...publicDraw, ...ownerFields };
const win = { id, reviewable: true, seen, prize, prizeId, claim: '站外联系' };
const miss = { id, reviewable: true, seen };
const fresh = () => new AbortController().signal;
const send = (receipt) => revealTicket(row, owner, fresh(), async () => receipt);
const failed = (code) => new AccountApiError({ code, message: code });
const week = 7 * 86400000;
const detail = lotteryPath({ id }, owner);

test('scratching requires seven tenths of the foil, independent of its RGB pattern', () => {
  const pixels = new Uint8ClampedArray(320 * 240 * 4).fill(255);
  pixels.fill(0, 0, pixels.length * 0.7 - 16);
  assert.equal(scratchEnough(pixels), false);
  pixels[pixels.length * 0.7 - 16 + 3] = 0;
  assert.equal(scratchEnough(pixels), true);
  assert.equal(scratchEnough(new Uint8ClampedArray()), false);
  pixels.fill(0);
  assert.equal(scratchEnough(pixels), true);
});

test('a reveal posts only the scoped draw and uses its receipt to select the matching image despite duplicate names', async () => {
  const calls = [];
  const won = await revealTicket(row, owner, fresh(), async (...args) => {
    calls.push(args);
    return win;
  });
  assert.deepEqual(calls, [['lotteries/reveal', { id, expectedViewer: owner }]]);
  assert.equal(row.mine.prize, null);
  assert.equal(won.seen, seen);
  assert.deepEqual(prizeFor(won, true), prizes[1]);
  assert.equal(prizeFor(won, false), undefined);
  assert.equal(won.claim, win.claim);
  assert.equal(personalDraw(won, true).status, '已中奖');
  assert.equal(canViewDraw({ ...won, serverNow: iso(seen + 100 * week) }, true), true);
  assert.equal(canViewDraw(won, false), false);
  const noInstructions = await send({ ...win, claim: '' });
  assert.equal(noInstructions.claim, '');
});

test('only an unexpired missed ticket can be reopened, after expiry the message opens the historical result', async () => {
  const opened = await send(miss);
  assert.equal(opened.claim, undefined);
  assert.equal(opened.prizeId, undefined);
  assert.equal(prizeFor(opened, true), undefined);
  for (const elapsed of [0, week - 1, week, week + 1]) {
    const held = { ...opened, serverNow: iso(seen + elapsed) };
    assert.equal(canViewDraw(held, true), elapsed < week);
    assert.equal(personalDraw(held, true).status, '未中奖');
    assert.equal(noticeView(held, true), 'detail');
    await assert.rejects(
      revealTicket(held, owner, fresh(), () => assert.fail('already opened')),
      /状态/
    );
  }
  assert.equal(await send({ ...miss, reviewable: false }), undefined);
});

test('a lost POST response reconciles with the current private ticket without making another write', async () => {
  let writes = 0,
    reads = 0;
  const signal = fresh();
  const recovered = await revealTicket(
    row,
    owner,
    signal,
    async () => {
      writes++;
      throw failed('NETWORK_ERROR');
    },
    async (path, received) => {
      reads++;
      assert.equal(received, signal);
      assert.equal(path, 'lotteries/ticket?id=' + id + '&expectedViewer=' + owner);
      return win;
    }
  );
  assert.equal(writes, 1);
  assert.equal(reads, 1);
  assert.equal(recovered.seen, seen);
  assert.equal(recovered.prizeId, prizeId);
  assert.equal(recovered.claim, win.claim);
});

test('a still sealed or unavailable ticket stays retryable, permission failures do not trigger another read', async () => {
  const write = async () => {
    throw failed('NETWORK_ERROR');
  };
  await assert.rejects(
    revealTicket(row, owner, fresh(), write, async () => ({ id, reviewable: true })),
    /NETWORK_ERROR/
  );
  await assert.rejects(
    revealTicket(row, owner, fresh(), write, async () => {
      throw failed('NOT_FOUND');
    }),
    /NOT_FOUND/
  );
  for (const code of ['SESSION_CHANGED', 'FORBIDDEN', 'NOT_FOUND', 'RATE_LIMITED']) {
    await assert.rejects(
      revealTicket(
        row,
        owner,
        fresh(),
        async () => {
          throw failed(code);
        },
        () => assert.fail('not recoverable')
      ),
      new RegExp(code)
    );
  }
  assert.equal(personalDraw(row, true).sealed, true);
  assert.equal((await send(miss)).seen, seen);
});

test('wrong ids, time, claim or prize reject both an invalid response and an invalid reread', async () => {
  for (const bad of [
    { ...win, id: crypto.randomUUID() },
    { ...win, prizeId: crypto.randomUUID() },
    { ...win, prize: '其他' },
    { ...win, prizeId: undefined },
    { ...win, claim: undefined },
    { ...win, seen: now - 2000 },
    { ...win, reviewable: false },
    { ...miss, claim: '不可见' },
    { ...miss, prizeId }
  ]) {
    await assert.rejects(
      revealTicket(
        row,
        owner,
        fresh(),
        async () => bad,
        async () => bad
      ),
      /核对揭晓结果/
    );
  }
  for (const patch of [
    { state: 'CANCELLED' },
    { state: 'OPEN' },
    { mine: { ...mine, state: 'NONE' } },
    { mine: { ...mine, eligible: false } }
  ])
    await assert.rejects(
      revealTicket({ ...row, ...patch }, owner, fresh(), () => assert.fail('not allowed')),
      /状态/
    );
  await assert.rejects(
    revealTicket(row, 'anonymous', fresh(), () => assert.fail('guest')),
    /状态/
  );
});

test('changing account or leaving the ticket during a write or reconciliation discards its result', async () => {
  const first = new AbortController();
  first.abort();
  await assert.rejects(
    revealTicket(row, owner, first.signal, () => assert.fail('stale')),
    { name: 'AbortError' }
  );
  for (const recovery of [false, true]) {
    const current = new AbortController();
    const arrive = async () => {
      current.abort();
      return win;
    };
    await assert.rejects(
      revealTicket(
        row,
        owner,
        current.signal,
        recovery
          ? async () => {
              throw failed('NETWORK_ERROR');
            }
          : arrive,
        arrive
      ),
      { name: 'AbortError' }
    );
  }
});

test('the private snapshot supersedes public hints, including after another device reveals between reads', async () => {
  const publicHints = { ...publicDraw, seen, claim: '不得使用', prizeId };
  const read = async (item) =>
    (
      await readTickets(owner, detail, fresh(), async (path) => {
        if (path === detail) return publicHints;
        assert.equal(path, 'lotteries/mine?expectedViewer=' + owner + '&ids=' + id);
        return { items: [item], pending: item.seen ? 0 : 1, now: seen + 5 };
      })
    ).items[0];
  const sealed = await read({ ...ownerFields, claim: '隐藏', prizeId, mine: { ...mine, prize } });
  assert.equal(sealed.seen, undefined);
  assert.equal(sealed.claim, undefined);
  assert.equal(sealed.prizeId, undefined);
  assert.equal(sealed.mine.prize, null);
  assert.equal(canViewDraw(sealed, true), true);
  assert.equal(noticeView(sealed, true), 'ticket');
  const reopened = await read({ ...ownerFields, seen, prizeId, claim: win.claim, mine: { ...mine, prize } });
  assert.equal(reopened.serverNow, iso(seen + 5));
  assert.equal(prizeFor(reopened, true), reopened.prizes[1]);
  assert.equal(reopened.claim, win.claim);
  const guest = (await readTickets('anonymous', detail, fresh(), async () => publicHints)).items[0];
  assert.equal(guest.claim, undefined);
  assert.equal(guest.prizeId, undefined);
  assert.equal(guest.seen, undefined);
  assert.equal(prizeFor(guest, false), undefined);
  assert.throws(() => verifiedTicket({ ...reopened, seen: seen + 6 }), /核对/);
});

test('retain only this visit’s recent 200 draw ids for pending pagination and clear pins on filter changes', () => {
  const pins = ticketPins();
  const ids = Array.from({ length: 201 }, () => crypto.randomUUID());
  for (const id of ids) pins.pin(id);
  pins.pin('invalid');
  pins.pin(ids[1]);
  const pending = lotteryPath({ category: 'pending', q: ' & 月 ', page: 4, target: ids[2] }, owner);
  const params = new URLSearchParams(pins.path(pending).split('?')[1]);
  assert.deepEqual(params.get('pinned').split(','), [...ids.slice(2), ids[1]]);
  assert.equal(params.get('page'), '4');
  assert.equal(params.get('q'), '& 月');
  assert.equal(params.get('target'), ids[2]);
  assert.equal(params.get('expectedViewer'), owner);
  for (const path of [
    detail,
    lotteryPath({ category: 'completed' }, owner),
    lotteryPath({ category: 'ongoing' }, owner)
  ])
    assert.equal(pins.path(path), path);
  assert.equal(ticketPins().path(pending), pending);
  pins.clear();
  assert.equal(pins.path(pending), pending);
});
