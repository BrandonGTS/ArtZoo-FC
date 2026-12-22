import test from 'node:test';
import assert from 'node:assert/strict';
import {
  checkinPath,
  checkinWriter,
  nextMidnight,
  readCheckins
} from '../../apps/web/app/preview/lotteries/checkin-client.ts';

const viewer = crypto.randomUUID();
const today = '2028-02-29';
const now = Date.parse('2028-02-29T15:59:59.999Z');
const day = 86400000;
const calendar = {
  today,
  now,
  days: [now - day, now],
  earliest: '2027-11',
  month: '2028-02',
  done: true,
  joined: 5
};
const current = { ...calendar, days: [now - day], done: false, joined: 0 };
const path = checkinPath(viewer);
const signal = new AbortController().signal;
const read = (patch = {}, url = path) => readCheckins(url, signal, async () => ({ ...calendar, ...patch }));

test('Beijing midnight uses the next natural day across leap day and year boundaries', () => {
  assert.equal(nextMidnight(now), now + 1);
  assert.equal(nextMidnight(now + 1), now + 1 + day);
  assert.equal(nextMidnight(Date.parse('2028-12-31T15:59:00Z')), Date.parse('2029-01-01T00:00:00+08:00'));
});

test('check-in month stays private, distinguishes history from today and does not assume any draw exists', async () => {
  assert.equal(checkinPath('anonymous'), null);
  assert.equal(path, 'checkins?expectedViewer=' + viewer);
  assert.deepEqual(await read(), calendar);
  assert.deepEqual(await read(current), current);
  const january = { ...calendar, days: [], joined: 0, month: '2028-01' };
  assert.deepEqual(await read(january, checkinPath(viewer, '2028-01')), january);
  const previous = { ...january, days: [Date.parse('2028-01-31T23:59:59+08:00')] };
  assert.deepEqual(await read(previous, checkinPath(viewer, '2028-01')), previous);
  await assert.rejects(read(previous));
  await assert.rejects(read({ month: '2028-03', days: [] }, checkinPath(viewer, '2028-03')));
});

test('a failed read or inconsistent days cannot become an empty calendar or a sign-in button', async () => {
  for (const patch of [
    { today: '2028-02-28' },
    { done: false },
    { days: [] },
    { days: [now - day, now - day + 1, now] },
    { days: [now, now - day] },
    { days: [now + 1] },
    { days: [now - 29 * day, now] },
    { earliest: '2029-03' },
    { joined: -1 }
  ])
    await assert.rejects(read(patch), /无法核对/);
  await assert.rejects(
    readCheckins(path, signal, () => Promise.reject(new Error('offline'))),
    /offline/
  );
});

test('one button and one account can sign once, lost responses reuse the same command until midnight', async () => {
  const calls = [];
  const sign = checkinWriter(viewer, async (url, body, id) => {
    calls.push({ url, body, id });
    if (calls.length === 1) throw new Error('outage');
    return { day: body.today, at: body.today === today ? now : now + 1 };
  });
  for (const [account, record] of [
    [crypto.randomUUID(), current],
    [viewer, calendar],
    [viewer, { ...current, month: '2028-01' }]
  ])
    await assert.rejects(sign(account, record), /签到状态/);
  assert.equal(calls.length, 0);
  const first = sign(viewer, current);
  await Promise.all([assert.rejects(first, /outage/), assert.rejects(sign(viewer, current), /签到状态/)]);
  assert.deepEqual(await sign(viewer, current), { day: today, at: now });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'checkins/sign');
  assert.deepEqual(calls[0].body, { today, expectedViewer: viewer });
  assert.deepEqual(calls[0], calls[1]);
  await assert.rejects(sign(viewer, current));
  const next = { ...current, now: now + 1, today: '2028-03-01', month: '2028-03', days: [] };
  assert.deepEqual(await sign(viewer, next), { day: next.today, at: now + 1 });
  assert.notEqual(calls[2].id, calls[0].id);
});

test('a mismatched confirmation or denied account is never displayed as a successful sign-in', async () => {
  for (const receipt of [
    { day: today, at: now + 1 },
    { day: '2028-02-28', at: now },
    { day: today, at: null },
    undefined
  ]) {
    const sign = checkinWriter(viewer, async () => receipt);
    await assert.rejects(sign(viewer, current), /无法核对/);
  }
  const denied = checkinWriter('anonymous', async () => assert.fail());
  await assert.rejects(denied('anonymous', current));
});
