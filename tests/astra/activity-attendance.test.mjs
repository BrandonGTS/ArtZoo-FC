import test from 'node:test';
import assert from 'node:assert/strict';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import {
  attendanceCurrent,
  attendanceRows,
  attendanceWriter,
  attendanceReasonError
} from '../../apps/web/app/preview/activities/activity-attendance.ts';
import {
  nextActivityRefresh,
  blockNewGame
} from '../../apps/web/app/preview/activities/registration-rules.ts';

const uid = () => crypto.randomUUID();
const host = uid(),
  member = uid(),
  other = uid(),
  registrationId = uid();
const start = Date.parse('2028-02-29T15:30:00Z');
const end = start + 3_600_000;
const deadline = end + 7 * 86400_000;
const iso = (n) => new Date(n).toISOString();
const empty = { registrationId, version: 0, canMark: true, canAppeal: false, pending: false };
const second = { ...empty, registrationId: uid() };
const game = {
  id: uid(),
  creatorId: host,
  owned: true,
  scene: 'GAME',
  mode: 'SINGLE',
  startsAt: iso(start),
  durationMinutes: 60,
  registrationClosesAt: iso(start - 30 * 60000),
  scheduleVersion: 9,
  capacity: 2,
  registeredCount: 2,
  registrationSeats: ['小青', '小红'].map((name) => ({ occupied: true, member: { name } })),
  attendanceSlots: { 1: empty, 2: second }
};
const memberView = {
  ...game,
  owned: false,
  registration: { scene: 'GAME', seatNumber: 1, id: registrationId, version: 7 }
};
const mark = {
  ...empty,
  canMark: false,
  canAppeal: true,
  deadline: iso(deadline),
  version: 3,
  status: 'ABSENT',
  source: 'AUTO',
  recordedAt: iso(end)
};
const ended = { ...memberView, attendanceSlots: { 1: mark, 2: second } };
const target = (activity = game, viewer = host, time = start, status = 'PRESENT', appeal = false) => ({
  id: activity.id,
  scheduleVersion: activity.scheduleVersion,
  row: attendanceRows(activity, viewer, time)[0],
  status,
  appeal
});
const appeal = target(ended, member, end, 'PRESENT', true);
const conflict = (error) => errorDetail(error).code === 'CONFLICT';
const unavailable = (error) => errorDetail(error).code === 'SERVICE_UNAVAILABLE';
const validReceipt = { id: game.id, registrationId, version: 1, status: 'PRESENT' };

test('host may mark occupied seats during the half-open interval, even if continued under capacity', () => {
  assert.deepEqual(attendanceRows(game, host, start - 1), []);
  assert.deepEqual(
    attendanceRows(game, host, start).map((r) => r.name),
    ['小青', '小红']
  );
  assert.equal(attendanceRows(game, host, end - 1)[0].canMark, true);
  assert.equal(attendanceRows(game, host, end)[0].canMark, false);
  const partial = {
    ...game,
    registeredCount: 1,
    registrationSeats: [game.registrationSeats[0], { occupied: false }]
  };
  assert.deepEqual(attendanceRows({ ...partial, attendanceSlots: undefined }, host, start), []);
  assert.equal(attendanceRows(partial, host, start).length, 1);
  assert.equal(
    attendanceRows({ ...game, attendanceSlots: { 1: { ...empty, settled: true } } }, host, start)[0].canMark,
    false
  );
  assert.equal(attendanceRows({ ...partial, continued: true }, host, start).length, 1);
  for (const patch of [
    { scene: 'OFFLINE' },
    { mode: 'SERIES' },
    { canceled: true },
    { attendanceSlots: undefined },
    { owned: false }
  ])
    assert.deepEqual(attendanceRows({ ...game, ...patch }, host, start), []);
});

test('non-host rows require the current registration id and seat, with no invented automatic absence', () => {
  for (const viewer of ['guest', other, member]) assert.deepEqual(attendanceRows(game, viewer, start), []);
  const [row, ...others] = attendanceRows(memberView, member, end);
  assert.equal(row.mine, true);
  assert.equal(row.name, '你');
  assert.equal(row.canMark, false);
  assert.equal(row.canAppeal, false);
  assert.equal(row.slot.status, undefined);
  assert.equal(others.length, 0);
  for (const patch of [{ id: uid() }, { seatNumber: 2 }, { scene: 'OFFLINE' }])
    assert.deepEqual(
      attendanceRows(
        { ...memberView, registration: { ...memberView.registration, ...patch } },
        member,
        start
      ),
      []
    );
});

test('appeals require a result and permission, are opposite only, and cannot start before end or at deadline', () => {
  const can = (time, patch = {}) =>
    attendanceRows({ ...ended, attendanceSlots: { 1: { ...mark, ...patch } } }, member, time)[0].canAppeal;
  assert.equal(can(end - 1), false);
  assert.equal(can(end), true);
  assert.equal(can(deadline - 1), true);
  assert.equal(can(deadline), false);
  for (const patch of [{ pending: true }, { status: undefined, version: 0 }, { canAppeal: false }])
    assert.equal(can(end, patch), false);
  assert.equal(attendanceCurrent(appeal, ended, member, end), true);
  assert.equal(attendanceCurrent({ ...appeal, status: 'ABSENT' }, ended, member, end), false);
  const late = deadline + 180000;
  assert.equal(can(late - 1, { deadline: iso(late) }), true);
  assert.equal(can(late, { deadline: iso(late) }), false);
});

test('polling may invalidate a confirmation but cannot redirect it to a changed registration or version', async () => {
  const action = target();
  const send = attendanceWriter(host, () => assert.fail());
  for (const patch of [
    { id: uid() },
    { scheduleVersion: 10 },
    { owned: false },
    { creatorId: other },
    ...[{ version: 1 }, { status: 'PRESENT' }, { registrationId: uid() }, { canMark: false }].map(
      (extra) => ({ attendanceSlots: { 1: { ...empty, ...extra } } })
    )
  ]) {
    await assert.rejects(send(host, { ...game, ...patch }, action, '', start), conflict);
  }
  await assert.rejects(send(member, game, action, '', start), conflict);
  await assert.rejects(send(host, game, action, '', end), conflict);
});

test('recording presence requires the matching receipt and retry preserves request id', async () => {
  const pending = [{ id: uid() }, { registrationId: uid() }, { version: 0 }, { status: 'ABSENT' }];
  const calls = [];
  const send = attendanceWriter(host, async (path, body, key) => {
    calls.push({ path, body, key });
    if (calls.length === 1) throw new Error('lost response');
    return { ...validReceipt, ...pending.shift() };
  });
  const submit = () => send(host, game, target(), 'ignored', start);
  await assert.rejects(submit(), /lost response/);
  while (pending.length) await assert.rejects(submit(), unavailable);
  assert.deepEqual(await submit(), validReceipt);
  assert.equal(calls[0].path, 'activities/attendance');
  assert.deepEqual(calls[0].body, {
    id: game.id,
    registrationId,
    status: 'PRESENT',
    expectedViewer: host,
    scheduleVersion: 9,
    version: 0
  });
  for (const call of calls) assert.deepEqual(call, calls[0]);
});

test('host can correct either direction by version and double clicks send only one request', async () => {
  const calls = [];
  const saved = attendanceWriter(host, async (path, body) => {
    calls.push(body);
    return { ...validReceipt, status: body.status, version: body.version + 1 };
  });
  for (const status of ['ABSENT', 'PRESENT']) {
    const old = status === 'ABSENT' ? 'PRESENT' : 'ABSENT';
    const activity = { ...game, attendanceSlots: { 1: { ...empty, version: 2, status: old } } };
    const send = () => saved(host, activity, target(activity, host, start, status), '', start);
    const one = send();
    await assert.rejects(send(), conflict);
    assert.equal((await one).status, status);
  }
  assert.equal(calls.length, 2);
  assert.deepEqual(
    calls.map((c) => c.version),
    [2, 2]
  );
});

test('the appeal carries the registration id and attendance version, rejects blank or long reasons, and preserves retries', async () => {
  const calls = [];
  const send = attendanceWriter(member, async (path, body, key) => {
    calls.push({ path, body, key });
    return { id: uid(), version: calls.length < 3 ? 0 : 1 };
  });
  const submit = (reason) => send(member, ended, appeal, reason, end);
  for (const reason of ['  ', '🌙'.repeat(1001)]) {
    assert.ok(attendanceReasonError(reason));
    await assert.rejects(submit(reason), (e) => errorDetail(e).code === 'VALIDATION_ERROR');
  }
  const text = '🌙'.repeat(1000);
  assert.equal(attendanceReasonError(' ' + text), undefined);
  await assert.rejects(submit(' ' + text), unavailable);
  await assert.rejects(submit(text), unavailable);
  await submit(' 更正材料 ');
  assert.equal(calls.length, 3);
  assert.deepEqual(calls[0], calls[1]);
  assert.notEqual(calls[2].key, calls[0].key);
  assert.equal(calls[2].path, 'scores/appeal');
  assert.deepEqual(calls[2].body, {
    kind: 'ATTENDANCE',
    id: registrationId,
    version: 3,
    expectedViewer: member,
    requested: 'PRESENT',
    reason: '更正材料'
  });
});

test('the next refresh follows the first registration cutoff, opening, ending or appeal deadline', () => {
  const close = Date.parse(game.registrationClosesAt);
  assert.equal(nextActivityRefresh([game], close - 1), close);
  assert.equal(nextActivityRefresh([game], close), start);
  assert.equal(nextActivityRefresh([game], start), end);
  assert.equal(nextActivityRefresh([game, ended], end), deadline);
  assert.equal(nextActivityRefresh([ended], deadline), undefined);
  assert.equal(nextActivityRefresh([{ ...game, canceled: true }], close - 1), undefined);
});

test('restriction and unavailable standing affect only new game hosting and registration', () => {
  for (const [restricted, missing] of [
    [true, false],
    [false, true],
    [false, false]
  ]) {
    assert.equal(blockNewGame('GAME', false, restricted, missing), restricted || missing);
    assert.equal(blockNewGame('GAME', true, restricted, missing), false);
    for (const existing of [true, false])
      assert.equal(blockNewGame('OFFLINE', existing, restricted, missing), false);
  }
});
