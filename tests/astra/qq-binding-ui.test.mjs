import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import {
  qqPath,
  readGroups,
  livePending,
  visibleCommand,
  canIssue,
  qqProblem,
  qqWriter
} from '../../apps/web/app/preview/account/qq-client.ts';
import { validImpact } from '../../apps/web/app/preview/management/member-lifecycle.ts';

const uid = () => crypto.randomUUID();
const viewer = uid();
const now = Date.parse('2030-01-01T00:00:00Z');
const group = { id: uid(), version: 3, enabled: true, name: '活动群' };
const binding = { id: uid(), version: 4, boundAt: now - 5000 };
const linked = { ...group, id: uid(), name: '已停用群', binding, enabled: false };
const pending = { id: uid(), groupId: group.id, expiresAt: now + 300000 };
const snapshot = { mode: 'mock', now, groups: [group, linked], pending };
const issue = { action: 'issue', groupId: group.id, version: group.version };
const cancel = { action: 'cancel', id: pending.id };
const unlink = { action: 'unlink', id: binding.id, version: binding.version, confirmed: true };
const ephemeral = () => '绑定 ' + randomBytes(32).toString('base64url');
const signal = new AbortController().signal;
const failed = (code) => (error) => errorDetail(error).code === code;

test('only the session owner can read the status; refresh and resume return no command or external identifier', async () => {
  assert.equal(qqPath('anonymous'), null);
  const path = qqPath(viewer);
  assert.equal(path, 'qq/groups?expectedViewer=' + viewer);
  const value = await readGroups(path, signal, async () => {
    return {
      ...snapshot,
      pending: { ...pending, command: ephemeral() },
      groups: [
        { ...group, groupOpenId: uid() },
        { ...linked, binding: { ...binding, memberOpenId: uid() } }
      ]
    };
  });
  assert.ok(!('command' in value.pending));
  assert.ok(!('groupOpenId' in value.groups[0]));
  assert.ok(!('memberOpenId' in value.groups[1].binding));
  assert.deepEqual(value, snapshot);
  assert.equal(visibleCommand(undefined, livePending(value)), undefined);
  const controller = new AbortController();
  await assert.rejects(
    readGroups(path, controller.signal, async () => {
      controller.abort();
      return snapshot;
    }),
    { name: 'AbortError' }
  );
});

test('malformed and failed group reads do not turn into an empty group list', async () => {
  for (const patch of [
    { mode: 'test' },
    { now: -1 },
    { groups: null },
    { groups: [group, group] },
    { groups: [{ ...group, name: '' }] },
    { groups: [{ ...group, enabled: false }] },
    { groups: [{ ...linked, binding: { ...binding, version: -1 } }] },
    { pending: { ...pending, id: 'bad' } }
  ])
    await assert.rejects(
      readGroups(qqPath(viewer), signal, async () => ({ ...snapshot, ...patch })),
      failed('SERVICE_UNAVAILABLE')
    );
  await assert.rejects(
    readGroups(qqPath(viewer), signal, async () => {
      throw new Error('offline');
    }),
    /offline/
  );
});

test('the command is usable only for its matched original group and live pending row', () => {
  const issued = { ...pending, now, command: ephemeral() };
  assert.ok(visibleCommand(issued, livePending(snapshot)) === issued.command);
  assert.ok(livePending({ ...snapshot, now: pending.expiresAt - 1 }));
  for (const patch of [
    { now: pending.expiresAt },
    { mode: 'off' },
    { pending: undefined },
    { groups: [] },
    { groups: [{ ...group, binding }] },
    { groups: [{ ...group, enabled: false }] },
    { pending: { ...pending, id: uid() } },
    { pending: { ...pending, groupId: uid() } },
    { pending: { ...pending, expiresAt: now + 10 } }
  ])
    assert.ok(visibleCommand(issued, livePending({ ...snapshot, ...patch })) === undefined);
  assert.equal(canIssue(snapshot, group.id, 3), true);
  assert.equal(canIssue(snapshot, group.id, 4), false);
});

test('failed issue requests are not replayed; a deliberate replacement uses a fresh key and no command parameter', async () => {
  const requests = [];
  const write = qqWriter(viewer, async (path, body, key) => {
    assert.ok(!('command' in body));
    assert.ok(!('memberOpenId' in body));
    assert.deepEqual(body, { expectedViewer: viewer, groupId: group.id, version: 3 });
    assert.equal(path, 'qq/issue');
    requests.push(key);
    if (requests.length === 1) throw new Error('response lost');
    return { ...pending, id: uid(), now, command: ephemeral() };
  });
  const send = () => write(viewer, snapshot, { ...issue, memberOpenId: uid(), command: ephemeral() });
  const first = send();
  await Promise.all([assert.rejects(first, /response lost/), assert.rejects(send(), failed('CONFLICT'))]);
  const result = await send();
  assert.equal(typeof result.command, 'string');
  assert.equal(requests.length, 2);
  assert.notEqual(requests[0], requests[1]);
  assert.ok(qqProblem('NETWORK_ERROR', true).includes('重新生成'));
  assert.ok(qqProblem('RATE_LIMITED', true).includes('15 分钟'));
});

test('malformed, expired and mismatched issue receipts are never copyable', async () => {
  for (const patch of [
    { expiresAt: now },
    { expiresAt: now + 300001 },
    { groupId: uid() },
    { id: '' },
    { now: undefined },
    { command: undefined },
    { command: ephemeral() + '!' }
  ]) {
    const issueCode = qqWriter(viewer, async () => ({ ...pending, now, command: ephemeral(), ...patch }));
    await assert.rejects(issueCode(viewer, snapshot, issue), failed('SERVICE_UNAVAILABLE'));
  }
});

test('closed groups, changed viewer and changed versions cannot issue, cancel or unlink without authority', async () => {
  const write = qqWriter(viewer, async () => assert.fail());
  for (const op of [issue, cancel, unlink])
    await assert.rejects(write(uid(), snapshot, op), failed('CONFLICT'));
  for (const data of [
    { ...snapshot, mode: 'off' },
    { ...snapshot, groups: [linked] },
    { ...snapshot, groups: [{ ...group, binding }] }
  ])
    await assert.rejects(write(viewer, data, issue), failed('CONFLICT'));
  for (const operation of [
    { ...issue, version: 5 },
    { ...cancel, id: uid() },
    { ...unlink, confirmed: false },
    { ...unlink, id: uid() },
    { ...unlink, version: 9 }
  ])
    await assert.rejects(write(viewer, snapshot, operation), failed('CONFLICT'));
  await assert.rejects(write(viewer, { ...snapshot, now: pending.expiresAt }, cancel), failed('CONFLICT'));
});

test('cancellation and confirmed unlink support idempotent retries even when unbinding a disabled group', async () => {
  for (const [op, data] of [
    [cancel, snapshot],
    [unlink, { ...snapshot, mode: 'off' }]
  ]) {
    const keys = [];
    const write = qqWriter(viewer, async (path, body, key) => {
      keys.push(key);
      assert.equal(path, 'qq/' + op.action);
      assert.deepEqual(
        body,
        op === cancel
          ? { id: pending.id, expectedViewer: viewer }
          : { id: binding.id, version: 4, confirmed: true, expectedViewer: viewer }
      );
      return { id: keys.length === 1 ? uid() : op.id };
    });
    await assert.rejects(write(viewer, data, op), failed('SERVICE_UNAVAILABLE'));
    await write(viewer, data, op);
    assert.equal(keys[0], keys[1]);
  }
});

test('disable summaries accept earlier records and require non-negative binding counts; restore recreates none', () => {
  const target = { id: viewer, version: 3, disabled: false };
  const before = { ...target, sessions: 0, affected: 0, hosted: [], joined: [] };
  assert.equal(validImpact(target, before), true);
  assert.equal(validImpact(target, { ...before, qqBindings: 3, qqCodes: 1 }), true);
  for (const patch of [{ qqBindings: -1 }, { qqCodes: 1.2 }, { qqCodes: null }])
    assert.equal(validImpact(target, { ...before, ...patch }), false);
  const after = { ...target, disabled: true };
  assert.equal(validImpact(after, { ...before, ...after, qqCodes: 0, qqBindings: 0 }), true);
  assert.equal(validImpact(after, { ...before, ...after, qqCodes: 1 }), false);
});
