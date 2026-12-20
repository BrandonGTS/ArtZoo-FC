import test from 'node:test';
import assert from 'node:assert/strict';
import { previewAccess } from '../../apps/web/app/preview/profile/preview-access.ts';
import {
  lotteryPath,
  readTickets,
  lotteryCommand,
  lotteryWriter,
  mayKeepReason,
  moderationError
} from '../../apps/web/app/preview/lotteries/lottery-client.ts';
import { displayPrizeImage } from '../../apps/web/app/preview/lotteries/ticket-state.ts';
import { deckRow, turnDeck, startDeck } from '../../apps/web/app/preview/lotteries/lottery-deck.ts';

const uid = () => crypto.randomUUID();
const me = uid(),
  id = uid();
const member = previewAccess('member', '正式成员', 'NONE', me);
const friend = previewAccess('friend', '其他亲友', 'ADMIN', me);
const owner = previewAccess('member', '正式成员', 'SUPER_ADMIN', me);
const guest = previewAccess('anonymous', '其他亲友', 'NONE');
const serverNow = '2028-02-28T15:59:59.999Z',
  drawAt = '2028-02-28T16:00:00Z';
const card = {
  id,
  revision: 2,
  title: '月光',
  creator: { id: uid(), displayName: '发起者' },
  prizes: [{ name: '礼盒', quantity: 1 }],
  state: 'OPEN',
  kind: 'ORDINARY',
  mode: 'MANUAL',
  audience: 'MEMBER',
  serverNow,
  drawAt
};
const own = {
  id,
  entryVersion: 4,
  mine: { state: 'NONE', membership: 'MEMBER', eligible: true, prize: null },
  canModerate: false,
  isCreator: false
};
const ticket = { ...card, ...own };
const active = { ...ticket, mine: { ...own.mine, state: 'ACTIVE' } };
const auto = { ...active, mode: 'AUTO', kind: 'MONTHLY' };
const page = { items: [card], now: Date.parse(serverNow), page: 1, pageSize: 5, total: 1, totalPages: 1 };
const path = lotteryPath({ category: 'ongoing' }, me);
const signal = new AbortController().signal;

test('a temporary read failure retains only the unsent reason for this moderator, id and revision', () => {
  const draft = { owner: me, id, revision: 2, reason: '需核对' };
  const row = { ...ticket, canModerate: true };
  assert.equal(mayKeepReason(draft, owner, id, row), true);
  for (const code of ['NETWORK_ERROR', 'SERVICE_UNAVAILABLE', 'RATE_LIMITED'])
    assert.equal(mayKeepReason(draft, owner, id, undefined, code), true);
  for (const code of ['NOT_FOUND', 'FORBIDDEN', 'SESSION_CHANGED', 'UNAUTHENTICATED', 'CONFLICT', undefined])
    assert.equal(mayKeepReason(draft, owner, id, undefined, code), false);
  for (const account of [member, guest, { ...owner, accountId: uid() }])
    assert.equal(mayKeepReason(draft, account, id, undefined, 'NETWORK_ERROR'), false);
  assert.equal(mayKeepReason(draft, owner, uid(), row), false);
  for (const patch of [{ revision: 3 }, { id: uid() }, { canModerate: false }, { isCreator: true }])
    assert.equal(mayKeepReason(draft, owner, id, { ...row, ...patch }), false);
});

const homeData = (page, total = 151) => ({
  page,
  total,
  pageSize: 50,
  items: Array.from({ length: Math.min(50, total - (page - 1) * 50) }, (_, i) => ({
    id: String((page - 1) * 50 + i + 1)
  }))
});

test('home deck reaches the last draw and wraps in either direction without hydrating the whole catalog', () => {
  for (const total of [2, 49, 50, 51, 52, 100, 101, 151, 302]) {
    for (const step of [1, -1]) {
      let state = startDeck;
      for (let n = 0; n < total + 2; n++) {
        const current = homeData(state.page, total);
        const buffer = state.standby ? homeData(state.standby, total) : undefined;
        assert.equal(
          deckRow(state, 0, current, buffer).id,
          String(((((n * step) % total) + total) % total) + 1)
        );
        const requested = turnDeck(state, current, step, buffer);
        if (requested.waiting) {
          assert.equal(deckRow(requested, 0, current), deckRow(state, 0, current));
          state = turnDeck(requested, current, step, homeData(requested.standby, total));
        } else state = requested;
        assert.equal(state.waiting, undefined);
        assert.equal(state.turns, (n + 1) * step);
      }
    }
  }
});

test('an incomplete adjacent page cannot replace the front card or steer an action to a removed draw', () => {
  const current = homeData(1);
  const requested = turnDeck(startDeck, current, -1);
  assert.equal(requested.standby, 4);
  for (const other of [homeData(4, 152), homeData(2), { ...homeData(4), items: [] }]) {
    const state = turnDeck(requested, current, -1, other);
    assert.equal(state.waiting, -1);
    assert.equal(deckRow(state, 0, current, other).id, '1');
  }
  const last = turnDeck(requested, current, -1, homeData(4));
  assert.equal(deckRow(last, 0, homeData(4)).id, '151');
  assert.equal(deckRow(last, 1, homeData(4), current).id, '1');
  assert.equal(deckRow({ ...last, index: 49 }, 0, homeData(2, 53)).id, '53');
});

test('catalog paths encode only requested criteria, guest and inactive pages issue no private request', async () => {
  assert.equal(lotteryPath(undefined, me), null);
  assert.equal(lotteryPath({ id: 'bad' }, me), null);
  assert.equal(lotteryPath({ category: 'pending' }, 'anonymous'), null);
  assert.equal(lotteryPath({ id }, 'anonymous'), 'lotteries/detail?id=' + id);
  const lookup = { category: 'pending', q: '  月 & 花  ', target: id, page: 3, pinned: [id, 'bad', me] };
  const query = new URLSearchParams(lotteryPath(lookup, me).split('?')[1]);
  assert.deepEqual(Object.fromEntries(query), {
    category: 'pending',
    q: '月 & 花',
    target: id,
    expectedViewer: me,
    page: '3',
    pinned: id + ',' + me
  });
  const visits = [];
  const result = await readTickets('anonymous', path, signal, async (url) => {
    visits.push(url);
    return { ...page, items: [{ ...ticket, isCreator: true, canModerate: true, claim: '不可见', seen: 3 }] };
  });
  assert.deepEqual(visits, [path]);
  const row = result.items[0];
  assert.equal(row.creator.id, '');
  assert.equal(row.mine.count, null);
  assert.equal(row.canModerate, false);
  assert.equal(row.isCreator, false);
  assert.equal(row.claim, undefined);
  assert.equal(row.seen, undefined);
  assert.equal(result.pending, 0);
});

test('home joins fifty reordered private records by id and ignores hidden claims', async () => {
  const items = Array.from({ length: 50 }, () => ({ ...card, id: uid() }));
  const visits = [];
  const home = lotteryPath({ category: 'home' }, me);
  const result = await readTickets(me, home, signal, async (url, received) => {
    assert.equal(received, signal);
    visits.push(url);
    if (url === home) return { ...page, total: 60, pageSize: 50, totalPages: 2, items };
    return {
      pending: 7,
      items: items.map((card, i) => ({ ...own, id: card.id, entryVersion: i, claim: '不可见' })).reverse()
    };
  });
  assert.equal(visits.length, 2);
  const query = new URLSearchParams(visits[1].split('?')[1]);
  assert.equal(query.get('expectedViewer'), me);
  assert.deepEqual(
    query.get('ids').split(','),
    items.map((row) => row.id)
  );
  assert.equal(result.pending, 7);
  assert.deepEqual(
    result.items.map((row) => row.entryVersion),
    items.map((_, i) => i)
  );
  assert.ok(result.items.every((row) => !row.claim));
});

test('deep links only read one draw and its own record, missing public or private results are distinct from an empty page', async () => {
  const detail = lotteryPath({ id }, me);
  const visits = [];
  const result = await readTickets(me, detail, signal, async (url) => {
    visits.push(url);
    return url === detail ? card : { pending: 0, items: [own] };
  });
  assert.equal(visits.length, 2);
  assert.equal(result.items[0].id, id);
  assert.equal(result.items[0].entryVersion, 4);
  assert.equal(result.now, Date.parse(serverNow));
  await assert.rejects(
    readTickets(me, detail, signal, async () => ({ ...card, id: uid() })),
    /无法核对/
  );
  await assert.rejects(
    readTickets(me, detail, signal, async (url) => (url === detail ? card : { pending: 0, items: [] })),
    /抽奖信息有变化/
  );
  await assert.rejects(
    readTickets(me, path, signal, async (url) => (url === path ? page : { pending: 0, items: [own, own] })),
    /无法核对/
  );
  const empty = await readTickets(me, path, signal, async (url) =>
    url === path ? { ...page, items: [], total: 0, totalPages: 0 } : { pending: 3, items: [] }
  );
  assert.equal(empty.pending, 3);
  assert.deepEqual(empty.items, []);
});

test('account switch aborts the second read, failed identity lookups do not create a guest entry', async () => {
  const controller = new AbortController();
  let count = 0;
  await assert.rejects(
    readTickets(me, path, controller.signal, async () => {
      count++;
      controller.abort();
      return page;
    }),
    { name: 'AbortError' }
  );
  assert.equal(count, 1);
  await assert.rejects(
    readTickets(me, path, signal, async (url) => {
      if (url === path) return page;
      throw new Error('disconnected');
    }),
    /disconnected/
  );
});

test('manual admission follows membership without blocking withdrawal after demotion, monthly withdrawal is permanent', () => {
  const join = { id, revision: 2, expectedViewer: me, entryVersion: 4 };
  assert.deepEqual(lotteryCommand(member, ticket, 'join'), join);
  assert.deepEqual(lotteryCommand(member, { ...ticket, isCreator: true }, 'join'), join);
  assert.equal(lotteryCommand(friend, ticket, 'join'), undefined);
  assert.equal(lotteryCommand(guest, ticket, 'join'), undefined);
  assert.equal(lotteryCommand(member, active, 'join'), undefined);
  assert.deepEqual(
    lotteryCommand(
      friend,
      { ...active, mine: { ...active.mine, eligible: false, membership: 'FRIEND' } },
      'leave'
    ),
    join
  );
  assert.equal(lotteryCommand(member, ticket, 'leave'), undefined);
  for (const state of ['ACTIVE', 'NONE', 'WITHDRAWN']) {
    const record = { ...auto, mine: { ...auto.mine, state } };
    assert.equal(lotteryCommand(member, record, 'join'), undefined);
    assert.deepEqual(lotteryCommand(member, record, 'leave'), state === 'ACTIVE' ? join : undefined);
  }
  const withdrawn = { ...ticket, mine: { ...ticket.mine, state: 'WITHDRAWN' } };
  assert.deepEqual(lotteryCommand(member, withdrawn, 'join'), join);
});

test('the exact deadline blocks cancellation, participation and withdrawal but not moderation of someone else’s draw', () => {
  const confirmed = { id, revision: 2, expectedViewer: me, confirmed: true };
  assert.deepEqual(lotteryCommand(member, { ...ticket, isCreator: true }, 'cancel'), confirmed);
  assert.equal(lotteryCommand(member, ticket, 'cancel'), undefined);
  for (const [record, action] of [
    [ticket, 'join'],
    [active, 'leave'],
    [{ ...ticket, isCreator: true }, 'cancel']
  ])
    assert.equal(lotteryCommand(member, { ...record, serverNow: drawAt }, action), undefined);
  const other = { ...ticket, canModerate: true, state: 'DRAWN', serverNow: drawAt };
  assert.equal(lotteryCommand(member, other, 'moderate', '违规'), undefined);
  assert.equal(lotteryCommand(owner, { ...other, isCreator: true }, 'moderate', '违规'), undefined);
  for (const reason of [' ', '/invite/private', '月'.repeat(1001), '\u200b']) {
    assert.ok(moderationError(reason));
    assert.equal(lotteryCommand(owner, other, 'moderate', reason), undefined);
  }
  const reason = '🌙'.repeat(1000);
  assert.deepEqual(lotteryCommand(owner, other, 'moderate', ' ' + reason + ' '), { ...confirmed, reason });
});

test('failed commands retry with their original id, require the expected version, and do not double-submit', async () => {
  const calls = [];
  const write = lotteryWriter(me, async (url, body, key) => {
    calls.push({ url, body, key });
    if (calls.length === 1) throw new Error('response lost');
    if (calls.length === 2) return { id, revision: 3, entryVersion: 4, state: 'ACTIVE' };
    return {
      id,
      revision: 2,
      entryVersion: body.entryVersion + 1,
      state: url.endsWith('join') ? 'ACTIVE' : 'WITHDRAWN'
    };
  });
  const join = () => write(member, ticket, 'join');
  const first = join();
  await Promise.all([assert.rejects(first, /response lost/), assert.rejects(join(), /变化/)]);
  await assert.rejects(join(), /确认操作结果/);
  await join();
  await assert.rejects(join());
  await assert.rejects(write({ ...member, accountId: uid() }, active, 'leave'));
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[0], calls[2]);
  await write(member, { ...active, entryVersion: 5 }, 'leave');
  assert.notEqual(calls[3].key, calls[2].key);
  assert.equal(calls[3].url, 'lotteries/leave');
});

test('a changed governance reason is a fresh confirmation, not a retry of another decision', async () => {
  const calls = [];
  const write = lotteryWriter(me, async (url, body, key) => {
    calls.push({ url, body, key });
    return { id, revision: calls.length === 1 ? 2 : 3 };
  });
  const row = { ...ticket, canModerate: true };
  await assert.rejects(write(owner, row, 'moderate', '广告'));
  await write(owner, row, 'moderate', '重复广告');
  assert.notEqual(calls[0].key, calls[1].key);
  assert.deepEqual(calls[1].body, {
    id,
    revision: 2,
    expectedViewer: me,
    confirmed: true,
    reason: '重复广告'
  });
});

test('only same-origin drafts and Astra preview assets are safe in ticket style URLs', () => {
  const origin = 'https://art.invalid';
  const allowed = [
    'blob:' + origin + '/' + id,
    '/api/astra/media/' + id + '/preview',
    '/api/astra/media/' + id + '/thumbnail'
  ];
  for (const url of allowed) assert.equal(displayPrizeImage(url, origin), true);
  for (const url of [
    origin,
    'https://other.invalid/a.png',
    'blob:https://other.invalid/' + id,
    allowed[1] + '?x=1',
    allowed[0] + '")',
    '/api/astra/media/no/preview',
    '/api/lotteries/media/' + id + '/' + id,
    'data:image/png;base64,YQ==',
    null
  ])
    assert.equal(displayPrizeImage(url, origin), false);
});
