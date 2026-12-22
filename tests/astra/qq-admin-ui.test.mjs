import test from 'node:test';
import assert from 'node:assert/strict';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import { qqConflict } from '../../apps/web/app/preview/account/qq-client.ts';
import {
  adminPath,
  readAdmin,
  registrationErrors,
  reasonError,
  adminWriter
} from '../../apps/web/app/preview/management/qq-admin.ts';

const uid = () => crypto.randomUUID();
const owner = { accountId: uid(), signed: true, superAdmin: true };
const group = { id: uid(), name: '活动群', version: 2, generation: 1, enabled: true, notify: false };
const template = {
  id: 'preview',
  name: '开始提醒',
  hint: '提前通知',
  pattern: '{名称} 即将开始',
  example: '聚会 即将开始'
};
const now = Date.parse('2030-01-01T00:00:00Z');
const delivery = {
  id: uid(),
  groupId: group.id,
  kind: '开始提醒',
  summary: '聚会提醒',
  startedAt: now - 60000,
  fence: 3
};
const board = { mode: 'mock', now, groups: [group], templates: [template], unknown: [delivery] };
const toggle = { action: 'toggle', id: group.id, version: group.version, enabled: false, confirmed: true };
const notify = { action: 'notify', id: group.id, version: group.version, enabled: true };
const resolve = {
  action: 'resolve',
  id: delivery.id,
  fence: delivery.fence,
  reason: '  已查看群消息  ',
  outcome: 'SENT',
  confirmed: true
};
const create = () => ({ action: 'create', name: '  新群  ', groupOpenId: uid() });
const signal = new AbortController().signal;
const failed = (code) => (error) => errorDetail(error).code === code;
const conflict = failed('CONFLICT');
const unavailable = failed('SERVICE_UNAVAILABLE');

test('only a signed-in super administrator can read or submit for this session', async () => {
  let count = 0;
  const save = adminWriter(owner.accountId, async () => {
    count += 1;
  });
  for (const patch of [{ signed: false }, { superAdmin: false }, { accountId: 'anonymous' }]) {
    const access = { ...owner, ...patch };
    assert.equal(adminPath(access), null);
    await assert.rejects(save(access, board, notify), conflict);
  }
  assert.equal(adminPath(owner), 'management/groups?expectedViewer=' + owner.accountId);
  await assert.rejects(save({ ...owner, accountId: uid() }, board, notify), conflict);
  assert.equal(count, 0);
});

test('the visible board includes only server previews, local identifiers and public summaries', async () => {
  const shown = await readAdmin(adminPath(owner), signal, async () => ({
    ...board,
    groups: [{ ...group, groupOpenId: uid() }],
    templates: [{ ...template, phone: uid() }],
    unknown: [{ ...delivery, messageId: uid(), memberOpenId: uid() }]
  }));
  assert.ok(!('groupOpenId' in shown.groups[0]));
  assert.ok(!('phone' in shown.templates[0]));
  assert.ok(!('memberOpenId' in shown.unknown[0]) && !('messageId' in shown.unknown[0]));
  assert.deepEqual(shown, board);
  const off = { mode: 'off', now, groups: [], templates: [], unknown: [] };
  assert.deepEqual(await readAdmin(adminPath(owner), signal, async () => off), off);
  const abort = new AbortController();
  await assert.rejects(
    readAdmin(adminPath(owner), abort.signal, async () => {
      abort.abort();
      return board;
    }),
    { name: 'AbortError' }
  );
});

test('broken previews and inconsistent switch states do not masquerade as a usable board', async () => {
  for (const patch of [
    { mode: 'x' },
    { now: -1 },
    { groups: [group, group] },
    { groups: [{ ...group, version: -1 }] },
    { groups: [{ ...group, enabled: false, notify: true }] },
    { unknown: null },
    { templates: [{ ...template, example: '' }] },
    { templates: [template, template] },
    { unknown: [{ ...delivery, fence: -2 }] },
    { unknown: [{ ...delivery, groupId: '?' }] },
    { unknown: [{ ...delivery, startedAt: Number.MAX_SAFE_INTEGER }] }
  ]) {
    await assert.rejects(
      readAdmin(adminPath(owner), signal, async () => ({ ...board, ...patch })),
      unavailable
    );
  }
});

test('registration validates Unicode names and platform identifier limits without returning the input', async () => {
  const value = create();
  const sample = uid().replaceAll('-', '_').slice(0, 32);
  for (const id of [sample.slice(0, 5), sample.repeat(4)]) {
    const errors = registrationErrors('🍊'.repeat(40), id);
    assert.equal(errors.name, undefined);
    assert.equal(errors.groupOpenId, undefined);
  }
  for (const name of [' ', '🍊'.repeat(41), '@首页', '群＠成员', '名\u200b称', '群\n名'])
    assert.ok(registrationErrors(name, value.groupOpenId).name);
  for (const id of [' ', sample.slice(0, 4), sample.repeat(5), sample + '!', sample + '字']) {
    const error = registrationErrors(value.name, id).groupOpenId;
    assert.ok(error && (!id.trim() || !error.includes(id)));
  }
  let calls = 0;
  const save = adminWriter(owner.accountId, async (path, body, key) => {
    calls++;
    assert.equal(path, 'management/groups/create');
    assert.ok(body.groupOpenId === value.groupOpenId);
    assert.deepEqual(Object.keys(body).sort(), ['expectedViewer', 'groupOpenId', 'name']);
    assert.equal(body.name, '新群');
    assert.equal(body.expectedViewer, owner.accountId);
    assert.ok(key);
    return { id: uid(), version: 0 };
  });
  await assert.rejects(save(owner, board, { ...value, name: '@' }), conflict);
  await assert.rejects(save(owner, { ...board, mode: 'off' }, value), conflict);
  await save(owner, board, { ...value, enabled: true, notify: true });
  assert.equal(calls, 1);
});

test('switches require current versions and total changes require explicit confirmation', async () => {
  let count = 0;
  const save = adminWriter(owner.accountId, async (path, body) => {
    count++;
    assert.equal(path, 'management/groups/' + (count === 1 ? 'toggle' : 'notify'));
    assert.deepEqual(body, {
      id: group.id,
      enabled: count === 2,
      version: group.version,
      expectedViewer: owner.accountId
    });
    return { id: group.id, version: group.version + 1 };
  });
  for (const op of [
    { ...toggle, confirmed: false },
    { ...toggle, version: 1 },
    { ...toggle, enabled: true },
    { ...notify, enabled: false },
    { ...notify, id: uid() }
  ])
    await assert.rejects(save(owner, board, op), conflict);
  await assert.rejects(save(owner, { ...board, mode: 'off' }, toggle), conflict);
  await assert.rejects(save(owner, { ...board, groups: [{ ...group, enabled: false }] }, notify), conflict);
  await save(owner, board, toggle);
  await save(owner, board, notify);
  assert.equal(count, 2);
});

test('unknown results only resolve the current delivery after verification and never invoke send', async () => {
  assert.equal(reasonError('🍊'.repeat(1000)), undefined);
  assert.ok(reasonError('🍊'.repeat(1001)));
  let calls = 0;
  const save = adminWriter(owner.accountId, async (path, body) => {
    calls++;
    const outcome = calls === 1 ? 'SENT' : 'CLOSED';
    assert.equal(path, 'management/groups/resolve');
    assert.deepEqual(body, {
      id: delivery.id,
      fence: delivery.fence,
      reason: resolve.reason.trim(),
      confirmed: true,
      outcome,
      expectedViewer: owner.accountId
    });
    return { id: delivery.id, outcome };
  });
  for (const patch of [
    { id: uid() },
    { outcome: 'RETRY' },
    { fence: 2 },
    { confirmed: false },
    { reason: ' ' },
    { reason: '字'.repeat(1001) }
  ])
    await assert.rejects(save(owner, board, { ...resolve, ...patch }), conflict);
  await assert.rejects(save(owner, { ...board, unknown: [] }, resolve), conflict);
  await save(owner, board, { ...resolve, send: true });
  await save(owner, board, { ...resolve, outcome: 'CLOSED' });
  assert.equal(calls, 2);
});

test('concurrent clicks are blocked, retry keeps its id, edits and conflicts start new requests', async () => {
  const keys = [];
  const token = Promise.withResolvers();
  const save = adminWriter(owner.accountId, async (_path, _body, id) => {
    keys.push(id);
    if (keys.length === 1) return token.promise;
    if (keys.length === 2) throw new TypeError();
    if (keys.length === 3) qqConflict();
    return { id: uid(), version: 1 };
  });
  const input = create();
  const first = save(owner, board, input);
  await assert.rejects(save(owner, board, input), conflict);
  token.reject(new TypeError());
  await assert.rejects(first, TypeError);
  await assert.rejects(save(owner, board, input), TypeError);
  const other = { ...input, groupOpenId: uid() };
  await assert.rejects(save(owner, board, other), conflict);
  await save(owner, board, other);
  assert.equal(keys.length, 4);
  assert.ok(keys[0] === keys[1] && keys[1] !== keys[2] && keys[2] !== keys[3]);
});

test('missing receipts, stale versions and contradictory outcomes cannot close a sheet as successful', async () => {
  for (const [request, response] of [
    [toggle, null],
    [create(), { id: uid() }],
    [notify, { id: group.id, version: group.version }],
    [toggle, { id: uid(), version: group.version + 1 }],
    [resolve, { id: resolve.id, outcome: 'CLOSED' }],
    [resolve, { id: uid(), outcome: 'SENT' }]
  ]) {
    const save = adminWriter(owner.accountId, async () => response);
    await assert.rejects(save(owner, board, request), unavailable);
  }
});
