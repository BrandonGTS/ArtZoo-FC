import test from 'node:test';
import assert from 'node:assert/strict';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import { sessionInvalid } from '../../apps/web/app/preview/client.ts';
import {
  changedAction,
  effectMatches,
  registrationBody,
  registrationWriter
} from '../../apps/web/app/preview/activities/activity-registration.ts';
import { previewManagementAvailability } from '../../apps/web/app/preview/activities/activity-session.ts';
import {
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
const effect = { id: game.id, scheduleVersion: 4, rosterVersion: 7, points: null };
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

test('effect previews bind to the same record and versions; a neutral estimate remains null', () => {
  assert.deepEqual(body(joined, 'withdraw', undefined, ownEffect), {
    ...base,
    registrationId: booking.id,
    version: 9,
    expectedPoints: null
  });
  for (const patch of [
    { id: uid() },
    { scheduleVersion: 5 },
    { rosterVersion: 8 },
    { registrationId: uid() },
    { version: 10 },
    { points: undefined },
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
  for (const points of [0, 1, 2])
    assert.equal(body(joined, 'withdraw', undefined, { ...ownEffect, points }).expectedPoints, points);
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
    expectedPoints: null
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
