import assert from 'node:assert/strict';
import test from 'node:test';
import {
  canAdjust,
  memberChanges,
  memberReasonError,
  memberUpdate,
  searchMembers
} from '../../apps/web/app/preview/management/members.ts';
import { previewAccess } from '../../apps/web/app/preview/profile/preview-access.ts';

const owner = previewAccess('owner', '正式成员', 'SUPER_ADMIN');
const target = {
  id: 'first',
  name: 'Go',
  location: ['陆行鸟', '红玉海'],
  avatar: '/icon.svg',
  membership: '正式成员',
  role: 'NONE',
  version: 7,
  disabled: false
};
const promotion = { ...target, role: 'ADMIN' };
const friend = { ...target, membership: '其他亲友' };
const reason = '成员申请并已核对';

test('only a super administrator can adjust another active non-owner account', () => {
  assert.equal(canAdjust(owner, target), true);
  for (const access of [
    previewAccess('anonymous', '正式成员', 'SUPER_ADMIN'),
    previewAccess('staff', '正式成员', 'ADMIN'),
    previewAccess('member', '正式成员', 'NONE')
  ]) {
    assert.equal(canAdjust(access, target), false);
    assert.equal(memberUpdate(access, target, promotion, reason), undefined);
  }
  for (const patch of [
    { id: owner.accountId },
    { disabled: true },
    { role: 'SUPER_ADMIN' },
    { version: undefined }
  ]) {
    assert.equal(canAdjust(owner, { ...target, ...patch }), false);
    assert.equal(memberUpdate(owner, { ...target, ...patch }, promotion, reason), undefined);
  }
});

test('write body contains the original id and version with no profile or status fields from the draft', () => {
  const draft = { ...promotion, id: 'other', name: 'other', version: 99, location: [], avatar: 'not-used' };
  assert.deepEqual(memberUpdate(owner, target, draft, '  ' + reason + '  '), {
    id: target.id,
    version: target.version,
    role: 'ADMIN',
    membership: '正式成员',
    disabled: false,
    reason
  });
  assert.equal(memberUpdate(owner, target, target, reason), undefined);
  for (const patch of [
    { role: 'SUPER_ADMIN' },
    { role: 'owner' },
    { disabled: true },
    { membership: '管理员' }
  ])
    assert.equal(memberUpdate(owner, target, { ...promotion, ...patch }, reason), undefined);
});

test('saving membership and assigning duties require separate decisions in both directions', () => {
  const invalid = { ...friend, role: 'ADMIN' };
  assert.deepEqual(memberChanges(target, promotion), [['管理职责', '无', '管理员']]);
  assert.deepEqual(memberChanges(friend, target), [['参与身份', '其他亲友', '正式成员']]);
  assert.deepEqual(memberChanges(invalid, target), [
    ['参与身份', '其他亲友', '正式成员'],
    ['管理职责', '管理员', '无']
  ]);
  assert.equal(memberUpdate(owner, friend, target, reason).membership, '正式成员');
  assert.equal(memberUpdate(owner, promotion, target, reason).role, 'NONE');
  assert.equal(memberUpdate(owner, target, friend, reason).membership, '其他亲友');
  for (const [before, after] of [
    [friend, invalid],
    [target, invalid],
    [promotion, invalid],
    [friend, promotion],
    [promotion, friend],
    [invalid, promotion]
  ])
    assert.equal(memberUpdate(owner, before, after, reason), undefined);
});

test('adjustment reasons count Unicode code points and reject hidden controls or invitation links', () => {
  for (const invalid of [
    '',
    '   ',
    '词'.repeat(1001),
    '🐾'.repeat(1001),
    'a\u0000b',
    'a\u200bb',
    'a\u202eb',
    'https://astra.invalid/invite/hidden'
  ]) {
    assert.ok(memberReasonError(invalid));
    assert.equal(memberUpdate(owner, target, promotion, invalid), undefined);
  }
  for (const valid of ['词', '🐾'.repeat(1000), ' 第一行\n第二行 ', ' ' + '词'.repeat(1000) + ' '])
    assert.equal(memberUpdate(owner, target, promotion, valid).reason, valid.trim());
});

test('same-name members can be filtered by region, server, membership, duty and status', () => {
  const records = [
    friend,
    { ...promotion, id: 'second', location: ['莫古力', '神拳痕'], membership: '正式成员' },
    { ...target, id: 'third', disabled: true }
  ];
  const ids = (q) => searchMembers(records, q).map(({ id }) => id);
  assert.deepEqual(ids(' ｇＯ  '), ['first', 'second', 'third']);
  assert.deepEqual(ids('红玉海 正常 其他亲友'), ['first']);
  assert.deepEqual(ids('正式成员 莫古力 管理员'), ['second']);
  assert.deepEqual(ids('GO 已停用'), ['third']);
  assert.deepEqual(ids('红玉海 管理员'), []);
});
