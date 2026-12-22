import test from 'node:test';
import assert from 'node:assert/strict';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import { sessionInvalid } from '../../apps/web/app/preview/client.ts';
import {
  changedAction,
  effectMatches,
  nextEffectRefresh,
  registrationBody,
  registrationWriter
} from '../../apps/web/app/preview/activities/activity-registration.ts';
import {
  activityTarget,
  previewManagementAvailability
} from '../../apps/web/app/preview/activities/activity-session.ts';
import {
  canMovePreviewRegistration,
  previewActivityStatus,
  previewRegistrationStatus,
  previewWithdrawal
} from '../../apps/web/app/preview/activities/registration-rules.ts';

const uid = () => crypto.randomUUID(),
  viewer = uid();
const start = Date.now() + 8 * 3_600_000;
const close = start - 1_800_000;
const iso = (ms) => new Date(ms).toISOString();
const game = {
  id: uid(),
  creatorId: viewer,
  owned: true,
  mode: 'SINGLE',
  scene: 'GAME',
  scheduleVersion: 4,
  rosterVersion: 7,
  startsAt: iso(start),
  registrationClosesAt: iso(close),
  capacity: 3,
  registeredCount: 0,
  registrationSeats: ['TANK', 'HEALER', 'ANY'].map((role) => ({
    id: uid(),
    occupied: false,
    requirement: role === 'ANY' ? { kind: 'ANY' } : { kind: 'ROLE', role }
  }))
};
const duty = { ...game, dutyType: 'SAVAGE' };
const offline = { ...game, scene: 'OFFLINE', registrationSeats: undefined, capacity: null };
const base = { id: game.id, scheduleVersion: 4, expectedViewer: viewer };
const choice = (seatNumber, job) => ({ scene: 'GAME', seatNumber, job });
const booking = { id: uid(), version: 9, ...choice(1, '战士') };
const joined = {
  ...duty,
  registration: booking,
  registeredCount: 1,
  registrationSeats: duty.registrationSeats.map((s, i) =>
    i === 0 ? { ...s, occupied: true, member: { name: '本人', job: '战士' } } : s
  )
};
const effect = { id: game.id, scheduleVersion: 4, rosterVersion: 7, points: 0 };
const ownEffect = { ...effect, registrationId: booking.id, version: 9 };
const receipt = { id: game.id, scheduleVersion: 4, rosterVersion: 8 };
const conflict = (error) => errorDetail(error).code === 'CONFLICT';
const unavailable = (error) => errorDetail(error).code === 'SERVICE_UNAVAILABLE';
const body = (...args) => registrationBody(viewer, ...args);
const no = (...args) => assert.throws(() => body(...args), conflict);

test('offline, social and duty entries send only their own required choices, including self-enrollment', () => {
  assert.deepEqual(body(offline, 'register', { scene: 'OFFLINE' }), base);
  assert.deepEqual(body(game, 'register', choice(1)), { ...base, seatId: game.registrationSeats[0].id });
  assert.deepEqual(body(duty, 'register', choice(2, '白魔法师')), {
    ...base,
    seatId: game.registrationSeats[1].id,
    job: '白魔法师'
  });
  no(duty, 'register', choice(2));
  no(duty, 'register', choice(2, '骑士'));
  no(game, 'register', choice(1, '战士'));
  no(offline, 'register', choice(1));
  no(game, 'register', { scene: 'OFFLINE' });
  assert.throws(() => registrationBody('anonymous', game, 'register', choice(1)), conflict);
});

test('a seat needs a real server id, an opening and a valid job, even when listed as unrestricted', () => {
  const state = { ...game, registrationSeats: undefined };
  no(state, 'register', choice(2));
  no({ ...game, canceled: true }, 'register', choice(2));
  no({ ...game, registeredCount: 3 }, 'register', choice(2));
  no({ ...game, registrationSeats: joined.registrationSeats }, 'register', choice(1));
  no(duty, 'register', choice(3, '无此职业'));
  no(duty, 'register', choice(4, '白魔法师'));
  no(joined, 'register', choice(2, '白魔法师'));
  no({ ...duty, mode: 'SERIES' }, 'register', choice(3, '战士'));
  no({ ...game, scheduleVersion: undefined }, 'register', choice(1));
  assert.equal(previewRegistrationStatus(joined, joined.registration, close), 'registered');
});

test('move uses the old registration version, a new seat id, and never asks to change jobs in place', () => {
  assert.deepEqual(body(joined, 'move', choice(2, '学者')), {
    ...base,
    seatId: game.registrationSeats[1].id,
    job: '学者',
    registrationId: booking.id,
    version: 9
  });
  no(joined, 'move', choice(1, '骑士'));
  no({ ...joined, registrationSeats: game.registrationSeats }, 'move', choice(1, '骑士'));
  no({ ...joined, registration: undefined }, 'move', choice(2, '学者'));
  no({ ...joined, registration: { ...booking, id: uid(), version: undefined } }, 'move', choice(2, '学者'));
  no(joined, 'move', choice(3, '战士'), undefined, close);
  assert.equal(joined.registration.seatNumber, 1);
});

test('a changed schedule or booking invalidates an open operation; roster-only changes matter for confirmation', () => {
  assert.equal(changedAction(joined, structuredClone(joined), 'withdraw'), false);
  for (const action of ['register', 'move', 'cancel', 'withdraw', 'continue']) {
    assert.equal(changedAction(joined, { ...joined, canceled: true }, action), true);
    assert.equal(changedAction(joined, { ...joined, scheduleVersion: 5 }, action), true);
    assert.equal(
      changedAction(joined, { ...joined, rosterVersion: 8 }, action),
      !['register', 'move'].includes(action)
    );
  }
  for (const registration of [{ ...booking, id: uid() }, { ...booking, version: 10 }, undefined])
    assert.equal(changedAction(joined, { ...joined, registration }, 'move'), true);
  assert.equal(changedAction(joined, { ...joined, owned: false }, 'cancel'), true);
});

test('effect previews bind to the same record and versions; a neutral estimate must be an explicit zero', () => {
  assert.deepEqual(body(joined, 'withdraw', undefined, ownEffect), {
    ...base,
    registrationId: booking.id,
    version: 9,
    expectedPoints: 0
  });
  for (const patch of [
    { id: uid() },
    { scheduleVersion: 5 },
    { rosterVersion: 8 },
    { registrationId: uid() },
    { version: 10 },
    { points: undefined },
    { points: null },
    { points: 2 },
    { points: -1 },
    { points: 1.5 }
  ]) {
    assert.equal(effectMatches(joined, 'withdraw', { ...ownEffect, ...patch }), false);
    no(joined, 'withdraw', undefined, { ...ownEffect, ...patch });
  }
  no(joined, 'withdraw');
  no(joined, 'withdraw', undefined, effect);
  no(game, 'cancel');
  no(game, 'cancel', undefined, { ...effect, rosterVersion: 9 });
  for (const points of [0, 1])
    assert.equal(body(joined, 'withdraw', undefined, { ...ownEffect, points }).expectedPoints, points);
  for (const points of [0, 2])
    assert.equal(body(game, 'cancel', undefined, { ...effect, points }).expectedPoints, points);
  for (const points of [1, 3, null]) no(game, 'cancel', undefined, { ...effect, points });
  no(offline, 'cancel', undefined, { ...effect, points: 2 });
  no(formed, 'cancel', undefined, { ...effect, id: formed.id, points: 2 }, start - 1, true);
});

test('game withdrawal ends at opening; offline withdrawal and all new bookings end at the cutoff', () => {
  const signed = { ...offline, registration: { id: booking.id, version: 9, scene: 'OFFLINE' } };
  assert.equal(previewWithdrawal(signed, close - 1).allowed, true);
  assert.equal(previewWithdrawal(signed, close).allowed, false);
  no(signed, 'withdraw', undefined, ownEffect, close);
  assert.equal(previewWithdrawal(joined, close).allowed, true);
  assert.equal(previewWithdrawal(joined, start - 1).allowed, true);
  no(joined, 'withdraw', undefined, ownEffect, start);
  assert.equal(body(offline, 'register', { scene: 'OFFLINE' }, undefined, close - 1).id, game.id);
  no(offline, 'register', { scene: 'OFFLINE' }, undefined, close);
  no(game, 'register', choice(1), undefined, close);
});

test('cancel and continue require the current host, an open event and the right roster version', () => {
  assert.deepEqual(body(game, 'cancel', undefined, effect), {
    ...base,
    rosterVersion: 7,
    expectedPoints: 0
  });
  assert.deepEqual(body(game, 'continue', undefined, undefined, close), { ...base, rosterVersion: 7 });
  for (const patch of [{ creatorId: uid() }, { owned: false }, { canceled: true }]) {
    no({ ...game, ...patch }, 'cancel', undefined, effect);
    no({ ...game, ...patch }, 'continue', undefined, undefined, close);
  }
  for (const state of [offline, { ...game, continued: true }, { ...game, registeredCount: 3 }])
    no(state, 'continue', undefined, undefined, close);
  no(game, 'continue', undefined, undefined, close - 1);
  no(game, 'continue', undefined, undefined, start);
  no(game, 'cancel', undefined, effect, start);
  const limit = start - 4 * 3_600_000;
  assert.equal(previewManagementAvailability(joined, 1, limit).reschedule, true);
  assert.equal(previewManagementAvailability(joined, 1, limit + 1).reschedule, false);
  assert.equal(previewManagementAvailability(game, 0, limit + 1).reschedule, true);
});

test('a failed move does not touch the old seat; the retry reuses the original write id', async () => {
  const calls = [],
    before = structuredClone(joined);
  const move = registrationWriter(viewer, async (path, payload, id) => {
    calls.push({ path, payload, id });
    if (calls.length === 1) throw new Error('lost response');
    return { ...receipt, registration: { ...booking, ...choice(2, '贤者'), version: 10 } };
  });
  const submit = () => move(viewer, joined, 'move', choice(2, '贤者'));
  await assert.rejects(submit(), /lost response/);
  assert.deepEqual(joined, before);
  const result = await submit();
  assert.equal(result.registration.seatNumber, 2);
  assert.deepEqual(calls[0], calls[1]);
  assert.equal(calls[0].path, 'activities/move');
  assert.deepEqual(joined, before);
});

test('a wrong receipt, stale version or changed actor cannot be accepted as success', async () => {
  const requests = [];
  const save = registrationWriter(viewer, async (path, payload, id) => {
    requests.push({ path, payload, id });
    return { ...receipt, registration: { ...booking, version: 9, seatNumber: 3 } };
  });
  await assert.rejects(save(uid(), joined, 'move', choice(3, '战士')), conflict);
  assert.equal(requests.length, 0);
  await assert.rejects(save(viewer, joined, 'move', choice(3, '战士')), unavailable);
  await assert.rejects(save(viewer, joined, 'move', choice(2, '学者')), unavailable);
  assert.notEqual(requests[0].id, requests[1].id);
  await assert.rejects(save(viewer, joined, 'withdraw', undefined, ownEffect), unavailable);
  await assert.rejects(save(viewer, game, 'cancel', undefined, effect), unavailable);
});

test('the same-origin client reports an account switch and sends a viewer expectation, never an actor override', async (t) => {
  const oldWindow = globalThis.window,
    oldFetch = globalThis.fetch;
  t.after(() => {
    if (oldWindow === undefined) delete globalThis.window;
    else globalThis.window = oldWindow;
    globalThis.fetch = oldFetch;
  });
  globalThis.window = new EventTarget();
  let refreshed = 0;
  window.addEventListener(sessionInvalid, () => refreshed++);
  const requests = [];
  globalThis.fetch = async (path, init) => {
    requests.push({ path, options: init, body: JSON.parse(init.body) });
    return Response.json(
      { ok: false, error: { code: 'SESSION_CHANGED', message: '账号已切换' } },
      { status: 409 }
    );
  };
  const send = registrationWriter(viewer);
  await assert.rejects(
    send(viewer, game, 'register', choice(2)),
    (e) => errorDetail(e).code === 'SESSION_CHANGED'
  );
  assert.equal(refreshed, 1);
  assert.equal(requests[0].path, '/api/astra/activities/register');
  assert.equal(requests[0].options.credentials, 'same-origin');
  assert.deepEqual(Object.keys(requests[0].body).sort(), [
    'expectedViewer',
    'id',
    'requestId',
    'scheduleVersion',
    'seatId'
  ]);
  assert.equal(requests[0].body.expectedViewer, viewer);
});

const series = {
  ...duty,
  mode: 'SERIES',
  durationMinutes: 60,
  period: { seriesId: uid(), number: 1, total: 10 },
  confirmed: false,
  seriesCanceled: false
};
const first = {
  ...series,
  registration: booking,
  registeredCount: 1,
  registrationSeats: joined.registrationSeats
};
const full = {
  ...first,
  registeredCount: 3,
  registrationSeats: first.registrationSeats.map((seat) => ({ ...seat, occupied: true }))
};
const later = {
  ...series,
  id: uid(),
  registrationClosesAt: undefined,
  period: { ...series.period, number: 2 }
};
const formed = {
  ...full,
  id: later.id,
  period: later.period,
  registrationClosesAt: undefined,
  confirmed: true
};

test('series signup and moves use real seat ids and close at the first deadline, including for the creator', () => {
  const choice2 = choice(2, '学者');
  const seatId = series.registrationSeats[1].id;
  assert.deepEqual(body(series, 'register', choice2, undefined, close - 1), { ...base, seatId, job: '学者' });
  assert.deepEqual(body({ ...series, dutyType: undefined }, 'register', choice(2)), { ...base, seatId });
  assert.deepEqual(body(first, 'move', choice2, undefined, close - 1), {
    ...base,
    seatId,
    job: '学者',
    registrationId: booking.id,
    version: 9
  });
  assert.deepEqual(body(first, 'withdraw', undefined, ownEffect, close - 1), {
    ...base,
    registrationId: booking.id,
    version: 9,
    expectedPoints: 0
  });
  for (const time of [close, start - 1, start]) {
    assert.equal(previewRegistrationStatus(series, undefined, time), 'closed');
    assert.equal(previewWithdrawal(first, time).allowed, false);
    assert.equal(canMovePreviewRegistration(first, time), false);
    no(series, 'register', choice2, undefined, time);
    no(first, 'move', choice2, undefined, time);
    no(first, 'withdraw', undefined, ownEffect, time);
  }
  no(series, 'register', choice(2, '战士'));
  no(first, 'move', choice(1, '战士'));
});

test('later periods, formed teams and cancelled series cannot be booked, moved or withdrawn', () => {
  for (const event of [
    { ...series, period: later.period },
    later,
    { ...series, confirmed: true },
    { ...series, seriesCanceled: true },
    { ...series, canceled: true }
  ]) {
    assert.equal(previewRegistrationStatus(event, undefined, close - 1), 'closed');
    assert.equal(canMovePreviewRegistration(event, close - 1), false);
    assert.equal(previewWithdrawal(event, close - 1).allowed, false);
    no(event, 'register', choice(2, '学者'));
    const occupied = { ...event, registration: booking };
    no(occupied, 'move', choice(2, '学者'));
    no(occupied, 'withdraw', undefined, { ...ownEffect, id: event.id });
  }
  assert.equal(previewRegistrationStatus(formed, formed.registration, start - 1), 'registered');
  for (const patch of [
    { number: 0 },
    { number: 11 },
    { number: 1.5 },
    { total: 1 },
    { total: 11 },
    { seriesId: 'invalid' }
  ])
    no({ ...series, period: { ...series.period, ...patch } }, 'register', choice(2, '学者'));
  no({ ...series, scene: 'OFFLINE' }, 'register', { scene: 'OFFLINE' });
});

test('the first deadline and opening wait for the server cancellation, never invent an active or cancelled period', () => {
  const status = (event, time) => previewActivityStatus(event, event.registeredCount, time);
  assert.equal(status(series, close - 1), 'OPEN');
  assert.equal(status(later, close - 1), 'SERIES_WAITING');
  assert.equal(status(series, close), 'SERIES_PENDING');
  assert.equal(status(full, close), 'SERIES_READY');
  assert.equal(status(full, start - 1), 'SERIES_READY');
  assert.equal(status(full, start), 'SERIES_PENDING');
  assert.equal(status({ ...full, seriesCanceled: true, canceled: true }, start), 'SERIES_CANCELED');
  assert.equal(status(formed, start - 1), 'SERIES_FORMED');
  assert.equal(status(formed, start), 'IN_PROGRESS');
  assert.equal(status({ ...formed, canceled: true }, start), 'CANCELLED');
});

test('only the active creator can confirm a full first period, even after registration closes', () => {
  for (const time of [close - 1, close, start - 1])
    assert.deepEqual(body(full, 'confirm', undefined, undefined, time), { ...base, rosterVersion: 7 });
  no(full, 'confirm', undefined, undefined, start);
  no(game, 'confirm');
  no(first, 'confirm');
  for (const patch of [
    { period: later.period },
    { owned: false },
    { creatorId: uid() },
    { confirmed: true },
    { seriesCanceled: true },
    { canceled: true }
  ])
    no({ ...full, ...patch }, 'confirm');
  for (const event of [first, full, later, formed]) {
    no(event, 'continue', undefined, undefined, close);
    if (!event.confirmed) no(event, 'cancel', undefined, { ...effect, id: event.id }, close, true);
  }
  for (const patch of [
    { confirmed: true },
    { rosterVersion: 8 },
    { scheduleVersion: 5 },
    { seriesCanceled: true },
    { owned: false },
    { creatorId: uid() },
    { period: later.period }
  ])
    assert.equal(changedAction(full, { ...full, ...patch }, 'confirm'), true);
  assert.equal(changedAction(full, structuredClone(full), 'confirm'), false);
});

test('a formed period can be edited until opening and cancelled only with current effects and explicit agreement', () => {
  const path = '/activities/' + formed.id + '/edit';
  const route = (event, time = start - 1, host = viewer) =>
    activityTarget('/activities/' + event.id + '/edit', [event], host, time).kind;
  assert.equal(activityTarget(path, [formed], viewer, start - 1).kind, 'edit');
  assert.equal(route(formed, start), 'missing');
  assert.equal(route(formed, start - 1, uid()), 'missing');
  assert.equal(route(later), 'missing');
  assert.equal(route({ ...formed, seriesCanceled: true }), 'missing');
  assert.equal(route({ ...formed, canceled: true }), 'missing');
  assert.equal(previewManagementAvailability(formed, 3, start - 1).reschedule, true);
  const preview = { ...effect, id: formed.id };
  for (const agreement of [false, undefined, 'true', 1])
    no(formed, 'cancel', undefined, preview, start - 1, agreement);
  no(formed, 'cancel', undefined, effect, start - 1, true);
  no(formed, 'cancel', undefined, { ...preview, rosterVersion: 8 }, start - 1, true);
  no(formed, 'cancel', undefined, preview, start, true);
  assert.deepEqual(body(formed, 'cancel', undefined, preview, start - 1, true), {
    ...base,
    id: formed.id,
    rosterVersion: 7,
    expectedPoints: 0,
    agreed: true
  });
  assert.equal(Object.hasOwn(body(game, 'cancel', undefined, effect, start - 1, true), 'agreed'), false);
});

test('confirm and single-period cancel need matching receipts with both versions advanced, and reuse the request id', async () => {
  for (const action of ['confirm', 'cancel']) {
    const event = action === 'confirm' ? full : formed;
    const calls = [];
    const save = registrationWriter(viewer, async (path, payload, requestId) => {
      calls.push({ path, payload, requestId });
      if (calls.length === 1) throw new Error('response lost');
      if (calls.length === 2) return { id: event.id, scheduleVersion: 4, rosterVersion: 8 };
      if (calls.length === 3) return { id: event.id, scheduleVersion: 5, rosterVersion: 7 };
      if (calls.length === 4) return { id: uid(), scheduleVersion: 5, rosterVersion: 8 };
      return { id: event.id, scheduleVersion: 5, rosterVersion: 8 };
    });
    const preview = action === 'cancel' ? { ...effect, id: event.id } : undefined;
    const send = () => save(viewer, event, action, undefined, preview, action === 'cancel');
    if (action === 'cancel')
      await assert.rejects(save(viewer, event, action, undefined, preview, false), conflict);
    await assert.rejects(save(uid(), event, action, undefined, preview, true), conflict);
    assert.equal(calls.length, 0);
    await assert.rejects(send(), /response lost/);
    for (let i = 0; i < 3; i++) await assert.rejects(send(), unavailable);
    assert.equal((await send()).scheduleVersion, 5);
    assert.equal(calls.length, 5);
    for (const call of calls) assert.deepEqual(call, calls[0]);
    assert.equal(calls[0].path, 'activities/' + action);
    assert.deepEqual(calls[0].payload, {
      ...base,
      id: event.id,
      rosterVersion: 7,
      ...(action === 'cancel' ? { agreed: true, expectedPoints: 0 } : {})
    });
  }
});

test('refresh estimates at the first millisecond inside the penalty window and again at closing', () => {
  const cancellation = start - 4 * 3_600_000;
  const withdrawal = start - 2 * 3_600_000;
  assert.equal(nextEffectRefresh(game, 'cancel', cancellation), cancellation + 1);
  assert.equal(nextEffectRefresh(game, 'cancel', cancellation + 1), close);
  assert.equal(nextEffectRefresh(game, 'cancel', close), start);
  assert.equal(nextEffectRefresh(game, 'cancel', start), undefined);
  assert.equal(nextEffectRefresh(game, 'withdraw', withdrawal - 1), withdrawal + 1);
  assert.equal(nextEffectRefresh(game, 'withdraw', withdrawal), withdrawal + 1);
  assert.equal(nextEffectRefresh(game, 'withdraw', withdrawal + 1), start);
  for (const item of [formed, offline, { ...game, canceled: true }])
    assert.equal(nextEffectRefresh(item, 'cancel', cancellation), undefined);
  assert.equal(nextEffectRefresh(joined, 'move', cancellation), undefined);
});
