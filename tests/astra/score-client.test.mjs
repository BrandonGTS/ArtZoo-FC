import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import {
  scorePath,
  readStanding,
  readReviews,
  readRecords,
  readReview,
  scoreCommand,
  scoreWriter
} from '../../apps/web/app/preview/activity-penalties/score-client.ts';
import { earlierRound, reviewOutcome } from '../../apps/web/app/preview/activity-penalties/reviews.ts';
import { validExplanation, withinDeadline } from '../../apps/web/app/preview/activity-penalties/penalties.ts';

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
const ok = (data) => Response.json({ ok: true, data });
const uuid = () => crypto.randomUUID();
const signal = () => new AbortController().signal;
const invalid = (e) => errorDetail(e).code === 'SERVICE_UNAVAILABLE';
const conflict = (e) => errorDetail(e).code === 'CONFLICT';
const member = uuid(),
  staff = uuid();
const now = Date.parse('2026-08-01T00:00:00Z');
const createdAt = new Date(now).toISOString();
const deadline = new Date(now + 7 * 86400000).toISOString();
const activity = { id: uuid(), title: '练习', startsAt: createdAt };
const item = {
  id: uuid(),
  kind: 'CANCEL',
  version: 8,
  activity,
  points: 2,
  revoked: false,
  canAppeal: true,
  createdAt,
  deadline
};
const appeal = { status: 'PENDING', reason: '改期', createdAt, decidedAt: null, decisionReason: null };
const review = {
  id: uuid(),
  member,
  memberName: '申请人',
  version: 2,
  points: 3,
  next: 3,
  canDecide: true,
  appeal,
  record: { ...item, canAppeal: false, appeal }
};
const submission = { item, reason: ' 临时情况 ' };
const decision = { review, approved: true, reason: ' 复核通过 ' };

test('scores bind reads to the account, accept only real totals and preserve the server restriction', async () => {
  assert.equal(scorePath(null, 'scores'), null);
  assert.equal(scorePath('guest', 'scores'), null);
  const path = scorePath(member, 'scores');
  assert.equal(path, 'scores?expectedViewer=' + member);
  const info = {
    points: 2,
    restricted: true,
    total: 8,
    completed: 6,
    revoked: 1,
    adjustment: 1,
    releaseAt: deadline
  };
  globalThis.fetch = async () => ok(info);
  assert.deepEqual(await readStanding(path, signal()), info);
  for (const bad of [
    { restricted: undefined },
    { points: -1 },
    { releaseAt: 'unknown' },
    { adjustment: null }
  ]) {
    globalThis.fetch = async () => ok({ ...info, ...bad });
    await assert.rejects(readStanding(path, signal()), invalid);
  }
});

test('records keep the server order across 50-row cursors and discard interrupted, incomplete and repeated pages', async () => {
  const path = scorePath(member, 'scores/records');
  const records = Array.from({ length: 101 }, () => ({ ...item, id: uuid() }));
  let calls = [];
  globalThis.fetch = async (url) => {
    calls.push(url);
    const start = 50 * (calls.length - 1);
    const items = records.slice(start, start + 50);
    return ok({ items, next: items.length === 50 ? items.at(-1).id : undefined });
  };
  assert.deepEqual(await readRecords(path, signal()), records);
  const base = '/api/astra/' + path;
  assert.deepEqual(calls, [base, base + '&cursor=' + records[49].id, base + '&cursor=' + records[99].id]);
  for (const bad of [
    { items: [item], next: item.id },
    { items: [item], next: uuid() },
    { items: records },
    { items: [{ ...item, deadline: null }] }
  ]) {
    globalThis.fetch = async () => ok(bad);
    await assert.rejects(readRecords(path, signal()), invalid);
  }
  const controller = new AbortController();
  globalThis.fetch = async () => {
    controller.abort();
    return ok({ items: [item] });
  };
  await assert.rejects(readRecords(path, controller.signal));
});

test('mine and admin are separate queues, result links require the exact receipt and recognize attendance records', async () => {
  const mine = scorePath(member, 'scores/reviews?scope=mine');
  assert.equal(mine, 'scores/reviews?scope=mine&expectedViewer=' + member);
  const attendance = {
    ...review,
    id: uuid(),
    record: { activity, id: uuid(), seat: 3, from: 'ABSENT', requested: 'PRESENT' }
  };
  const entries = [review, attendance];
  globalThis.fetch = async () => ok({ items: entries });
  assert.deepEqual(await readReviews(mine, signal()), entries);
  await assert.rejects(readReviews(scorePath(staff, 'scores/reviews?scope=mine'), signal()), invalid);
  assert.deepEqual(await readReviews(scorePath(staff, 'scores/reviews?scope=admin'), signal()), entries);
  const detail = scorePath(member, 'scores/review?id=' + attendance.id);
  globalThis.fetch = async () => ok({ ...attendance, appeal: { ...appeal, status: 'APPROVED' } });
  await assert.rejects(readReview(detail, signal()), invalid);
  globalThis.fetch = async () => ok(review);
  await assert.rejects(readReview(detail, signal()), invalid);
  globalThis.fetch = async () => ok(attendance);
  assert.deepEqual(await readReview(detail, signal()), attendance);
  globalThis.fetch = async () => ok({ ...attendance, record: { ...attendance.record, from: 'PRESENT' } });
  await assert.rejects(readReview(detail, signal()), invalid);
});

test('previous round survives refresh without exposing a newer round, another record or another applicant', () => {
  const prior = {
    ...review,
    id: uuid(),
    appeal: { ...appeal, status: 'REJECTED', decisionReason: '请补充' }
  };
  const rows = [
    { ...review },
    { ...prior, id: uuid(), member: staff },
    { ...prior, id: uuid(), record: { ...item, id: uuid() } },
    prior
  ];
  assert.equal(earlierRound(rows, review), prior);
  assert.equal(earlierRound(rows, { ...prior }), undefined);
  assert.equal(earlierRound(rows, { ...review, id: uuid() }), undefined);
  assert.equal(reviewOutcome(prior), '已驳回');
  assert.equal(reviewOutcome(review), '待处理');
});

test('appeal is half-open, requires fresh reasons and rejects corrected, exhausted, pending or attendance records', () => {
  const cutoff = Date.parse(deadline);
  assert.equal(withinDeadline(item, cutoff - 1), true);
  assert.equal(withinDeadline(item, cutoff), false);
  assert.throws(() => scoreCommand(member, submission, cutoff), conflict);
  const rejected = { ...appeal, status: 'REJECTED', decidedAt: createdAt, decisionReason: '请补充' };
  const submit = (overrides) =>
    scoreCommand(member, { ...submission, item: { ...item, ...overrides } }, cutoff - 1);
  assert.deepEqual(submit({ appeal: rejected }), {
    path: 'scores/appeal',
    body: { kind: 'PENALTY', id: item.id, version: item.version, expectedViewer: member, reason: '临时情况' }
  });
  for (const bad of [
    { kind: 'ABSENT' },
    { revoked: true },
    { canAppeal: false },
    { appeal },
    { appeal: { ...appeal, status: 'APPROVED' } },
    { appeal: { ...rejected, reason: '临时情况' } }
  ])
    assert.throws(() => submit(bad), conflict);
  assert.ok(validExplanation('🌊'.repeat(1000)));
  assert.ok(validExplanation('第一行\n第二行'));
  for (const reason of ['  ', 'x\u200b', '🌊'.repeat(1001)])
    assert.throws(() => scoreCommand(member, { ...submission, reason }, now), conflict);
});

test('decision uses replay totals even for zero change, rejects self or recused reviewer, and leaves a denial unchanged', () => {
  const approve = scoreCommand(staff, decision);
  assert.deepEqual(approve, {
    path: 'scores/decide',
    body: {
      id: review.id,
      version: review.version,
      approved: true,
      reason: '复核通过',
      expectedViewer: staff,
      expectedPoints: 3,
      expectedNext: 3
    }
  });
  const next = { ...review, next: 0 };
  assert.equal(scoreCommand(staff, { ...decision, review: next }).body.expectedNext, 0);
  assert.equal(scoreCommand(staff, { ...decision, review: next, approved: false }).body.expectedNext, 3);
  assert.throws(() => scoreCommand(member, decision), conflict);
  for (const bad of [
    { canDecide: false },
    { next: -1 },
    { appeal: { ...appeal, status: 'REJECTED' } },
    { appeal: { ...appeal, status: 'APPROVED' } }
  ])
    assert.throws(() => scoreCommand(staff, { ...decision, review: { ...review, ...bad } }), conflict);
});

test('writer rejects account changes and double clicks, retaining the same request id only for identical retries', async () => {
  const sent = [];
  const wait = Promise.withResolvers();
  const write = scoreWriter(staff, async (path, body, key) => {
    sent.push({ path, body, key });
    if (sent.length === 1) return wait.promise;
    if (sent.length === 2) return { id: review.id, version: review.version };
    if (sent.length === 3) return { id: uuid(), version: review.version + 1 };
    return { id: review.id, version: review.version + 1 };
  });
  await assert.rejects(write(uuid(), decision), conflict);
  const first = write(staff, decision);
  await assert.rejects(write(staff, decision), conflict);
  assert.equal(sent.length, 1);
  wait.reject(new Error('offline'));
  await assert.rejects(first, /offline/);
  await assert.rejects(write(staff, decision), invalid);
  await assert.rejects(write(staff, decision), invalid);
  assert.equal((await write(staff, decision)).version, review.version + 1);
  assert.equal(new Set(sent.map((s) => s.key)).size, 1);
  await write(staff, { ...decision, approved: false });
  assert.notEqual(sent.at(-1).key, sent[0].key);
});
