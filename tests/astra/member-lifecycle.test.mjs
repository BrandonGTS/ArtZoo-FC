import assert from 'node:assert/strict';
import test from 'node:test';
import { AccountApiError, errorDetail } from '../../apps/web/components/account/api.ts';
import {
  canAdjust,
  canChangeStatus,
  memberChanges,
  memberUpdate
} from '../../apps/web/app/preview/management/members.ts';
import {
  impactPath,
  impactPage,
  validImpact,
  validPreview,
  nextImpactChange,
  memberStatusWriter
} from '../../apps/web/app/preview/management/member-lifecycle.ts';

const uid = () => crypto.randomUUID();
const owner = { superAdmin: true, accountId: uid() };
const target = {
  id: uid(),
  version: 7,
  disabled: false,
  role: 'ADMIN',
  membership: '正式成员',
  name: '小青',
  location: ['陆行鸟', '红玉海']
};
const now = Date.parse('2029-01-01T02:00:00Z');
const date = (delta) => new Date(now + delta).toISOString();
const person = () => ({ id: uid(), name: '小青' });
const one = person(),
  two = person();
const activity = (patch = {}) => ({
  id: uid(),
  title: '团本',
  scene: 'GAME',
  startsAt: date(100),
  endsAt: date(200),
  started: false,
  formed: false,
  people: [one],
  reversed: 0,
  ...patch
});
const preview = {
  id: target.id,
  version: target.version,
  disabled: false,
  fingerprint: uid(),
  sessions: 2,
  hosted: [activity({ people: [one, two] })],
  joined: [activity({ formed: true, periodNumber: 3, seatNumber: 8 }), activity({ scene: 'OFFLINE' })],
  affected: 2
};
const receipt = { id: target.id, version: target.version + 1, disabled: true };
const restore = { ...target, ...receipt };
const empty = { ...receipt, sessions: 0, hosted: [], joined: [], affected: 0, fingerprint: uid() };
const reason = '已向本人核实';
const code = (value) => (error) => errorDetail(error).code === value;
const conflict = code('CONFLICT');
const unavailable = code('SERVICE_UNAVAILABLE');

test('only other non-owner accounts can be previewed and restoration stays separate from role adjustment', () => {
  for (const member of [target, restore]) {
    assert.equal(canChangeStatus(owner, member), true);
    assert.equal(
      impactPath(owner, member),
      'management/members/impact?id=' + member.id + '&expectedViewer=' + owner.accountId
    );
    assert.equal(impactPath({ ...owner, superAdmin: false }, member), null);
    for (const patch of [
      { role: 'SUPER_ADMIN' },
      { id: owner.accountId },
      { version: -1 },
      { disabled: undefined },
      { id: '../staff' }
    ])
      assert.equal(impactPath(owner, { ...member, ...patch }), null);
  }
  assert.equal(canAdjust(owner, restore), false);
  assert.equal(memberUpdate(owner, restore, { ...target, role: 'NONE' }, reason), undefined);
  assert.equal(memberUpdate(owner, target, restore, reason), undefined);
  assert.deepEqual(memberChanges(target, restore), [['账号状态', '正常', '已停用']]);
  assert.deepEqual(memberChanges(restore, target), [['账号状态', '已停用', '正常']]);
});

test('live preview and private historical snapshot agree on target, phase, people and reversible marks', () => {
  const { fingerprint, ...audit } = preview;
  assert.equal(validPreview(target, preview), true);
  assert.equal(validPreview(target, audit), false);
  assert.equal(validImpact(target, audit), true);
  assert.equal(validImpact(restore, audit), false);
  assert.equal(validImpact(restore, empty), true);
  assert.equal(validPreview(restore, { ...empty, sessions: 1 }), false);
  assert.equal(validPreview(restore, { ...empty, joined: preview.joined }), false);
  for (const patch of [
    { fingerprint: ' ' },
    { id: uid() },
    { version: 6 },
    { disabled: true },
    { sessions: -1 },
    { affected: 1 },
    { affected: 4 },
    { hosted: null },
    { joined: undefined },
    { joined: [activity({ people: [], seatNumber: 1 })] },
    { joined: [activity({ people: [one, two], seatNumber: 1 })] },
    { joined: [activity()] },
    { joined: [activity({ scene: 'OFFLINE', seatNumber: 1 })] },
    { hosted: [...preview.hosted, ...preview.joined] },
    ...[
      { people: [one, one, two] },
      { people: [target, one, two] },
      { people: [one, { id: two.id, name: ' ' }] },
      { startsAt: 'invalid' },
      { endsAt: date(100) },
      { seatNumber: 0 },
      { seatNumber: 1 },
      { reversed: -1 },
      { reversed: 1.25 },
      { formed: 1 },
      { started: undefined },
      { scene: 'OTHER' }
    ].map((fields) => ({ hosted: [{ ...preview.hosted[0], ...fields }] }))
  ])
    assert.equal(validPreview(target, { ...preview, ...patch }), false);
});

test('long previews retain every activity, all recipients and distinct roles across the page boundary', () => {
  const people = Array.from({ length: 200 }, person);
  const hosted = Array.from({ length: 103 }, () => activity({ people, reversed: 2 }));
  const joined = Array.from({ length: 100 }, () =>
    activity({ formed: true, periodNumber: 2, seatNumber: 1 })
  );
  const data = { ...preview, hosted, joined, affected: 201 };
  assert.equal(validPreview(target, data), true);
  const summary = impactPage(data, 1);
  assert.equal(summary.total, 203);
  assert.equal(summary.reversed, 206);
  assert.equal(summary.rows[0].activity.people.length, 200);
  const rows = Array.from({ length: summary.totalPages }, (_, i) => impactPage(data, i + 1).rows).flat();
  assert.deepEqual(
    rows.filter((r) => r.hosted).map((r) => r.activity),
    hosted
  );
  assert.deepEqual(
    rows.filter((r) => !r.hosted).map((r) => r.activity),
    joined
  );
  assert.equal(impactPage(data, 999).page, summary.totalPages);
  assert.deepEqual(impactPage(empty, 1).rows, []);
});

test('crossing a start or end requires a fresh impact even without an account version change', () => {
  assert.equal(nextImpactChange(preview, now), now + 100);
  assert.equal(nextImpactChange(preview, now + 100), now + 200);
  assert.equal(nextImpactChange(preview, now + 200), undefined);
  assert.equal(nextImpactChange(empty, now), undefined);
});

test('a refreshed preview must be explicitly rechecked, and one viewer cannot submit another viewer’s command', async () => {
  const send = memberStatusWriter(owner.accountId, target, () => assert.fail());
  for (const viewer of [
    { ...owner, accountId: uid() },
    { ...owner, superAdmin: false }
  ])
    await assert.rejects(send(viewer, preview, preview, reason), conflict);
  for (const checked of [undefined, false, true, structuredClone(preview)])
    await assert.rejects(send(owner, preview, checked, reason), conflict);
  const newer = { ...preview, fingerprint: uid() };
  await assert.rejects(send(owner, newer, preview, reason), conflict);
  for (const value of ['   ', '🌙'.repeat(1001), '\u200B隐藏', 'https://example.invalid/invite/key'])
    await assert.rejects(send(owner, preview, preview, value), code('VALIDATION_ERROR'));
});

test('one status request per confirmation, no private roster copied, unchanged retries reuse the request id', async () => {
  const attempts = [];
  const bad = [{ id: uid() }, { disabled: false }, { version: 7 }, { version: 9 }];
  const send = memberStatusWriter(owner.accountId, target, async (path, body, key) => {
    attempts.push({ path, body, key });
    if (attempts.length === 1) throw new Error('response lost');
    return { ...receipt, ...bad.shift() };
  });
  const text = '🌙'.repeat(1000);
  const submit = () => send(owner, preview, preview, ' ' + text + ' ');
  const first = submit();
  await Promise.all([assert.rejects(first, /response lost/), assert.rejects(submit(), conflict)]);
  while (bad.length) await assert.rejects(submit(), unavailable);
  assert.deepEqual(await submit(), receipt);
  assert.equal(attempts.length, 6);
  assert.equal(attempts[0].path, 'management/members/status');
  assert.deepEqual(attempts[0].body, {
    id: target.id,
    version: 7,
    disabled: true,
    confirmed: true,
    fingerprint: preview.fingerprint,
    reason: text,
    expectedViewer: owner.accountId
  });
  for (const row of attempts) assert.deepEqual(row, attempts[0]);
  await assert.rejects(submit(), conflict);
});

test('a conflict blocks the stale snapshot, and approval of a fresh one is a separate command', async () => {
  const calls = [];
  const send = memberStatusWriter(owner.accountId, target, async (path, body, key) => {
    calls.push({ path, body, key });
    if (calls.length === 1) throw new AccountApiError({ code: 'CONFLICT', message: '清单已变化' });
    return receipt;
  });
  await assert.rejects(send(owner, preview, preview, reason), conflict);
  await assert.rejects(send(owner, preview, preview, reason), conflict);
  const changed = { ...preview, sessions: 1, fingerprint: uid() };
  await assert.rejects(send(owner, changed, preview, reason), conflict);
  assert.equal(calls.length, 1);
  await send(owner, changed, changed, reason);
  assert.notEqual(calls[1].key, calls[0].key);
  assert.equal(calls[1].body.fingerprint, changed.fingerprint);
});

test('restoration needs the current disabled account preview and cannot revive old sessions or seats', async () => {
  const send = memberStatusWriter(owner.accountId, restore, async (_, body) => {
    assert.deepEqual(body, {
      id: restore.id,
      version: 8,
      disabled: false,
      confirmed: true,
      reason,
      fingerprint: empty.fingerprint,
      expectedViewer: owner.accountId
    });
    return { id: restore.id, version: 9, disabled: false };
  });
  await assert.rejects(send(owner, preview, preview, reason), conflict);
  await assert.rejects(send(owner, empty, undefined, reason), conflict);
  assert.equal((await send(owner, empty, empty, reason)).disabled, false);
});
