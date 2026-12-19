import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getPreviewPage,
  getStandalonePage,
  managementPath,
  previewPages
} from '../../apps/web/app/preview/preview-pages.ts';
import { previewAccess } from '../../apps/web/app/preview/profile/preview-access.ts';
import { memberRoster, searchMembers, updateMember } from '../../apps/web/app/preview/management/members.ts';
import {
  announcementError,
  createInviteDesk,
  initialAnnouncements,
  initialInvites,
  invitationStatus,
  invitationUrl,
  makeInvite,
  publish,
  setCurrent
} from '../../apps/web/app/preview/management/desk.ts';

const now = Date.parse('2026-12-18T07:00:00Z');
const admin = previewAccess('guest', '其他亲友', 'ADMIN');
const superAdmin = previewAccess('owner', '正式成员', 'SUPER_ADMIN');
const member = previewAccess('guest', '正式成员', 'NONE');
const visitor = previewAccess('anonymous', '正式成员', 'SUPER_ADMIN');
const actor = {
  id: 'owner',
  name: '白桃乌龙',
  role: 'SUPER_ADMIN',
  membership: '正式成员',
  location: ['陆行鸟', '红玉海'],
  disabled: false
};
const target = { ...actor, id: 'guest', name: '月下团子', role: 'NONE' };
const changes = { membership: '其他亲友', role: 'ADMIN', disabled: true };

test('management stays out of the main navigation and never grants an unsigned viewer privileges', () => {
  assert.equal(getStandalonePage(managementPath).label, '管理中心');
  assert.equal(getStandalonePage(managementPath + '-extra'), undefined);
  assert.equal(getPreviewPage(managementPath), undefined);
  assert.equal(previewPages.length, 6);
  assert.deepEqual(
    [superAdmin, admin, member, visitor].map((a) => [a.admin, a.superAdmin]),
    [
      [true, true],
      [true, false],
      [false, false],
      [false, false]
    ]
  );
});

test('only the super administrator has a member management list and same-name accounts stay separate', () => {
  const people = [actor, target, { ...target, id: 'invited', name: target.name, phone: 'not-a-real-number' }];
  const updates = { invited: changes };
  const roster = memberRoster(people, superAdmin.superAdmin, actor.id, updates);
  assert.equal(roster.find((p) => p.id === 'guest').role, 'NONE');
  const other = roster.find((p) => p.id === 'invited');
  assert.equal(other.role, 'ADMIN');
  assert.equal(other.membership, '其他亲友');
  assert.equal(other.disabled, true);
  assert.equal('phone' in other, false);
  for (const denied of [admin, member, visitor])
    assert.deepEqual(memberRoster(people, denied.superAdmin, actor.id, updates), []);
  assert.deepEqual(memberRoster(people, true, actor.id, { owner: changes }), []);
});

test('an active super administrator can change all three settings, but cannot change self or delegate super rights', () => {
  const before = {};
  const updated = updateMember(before, actor, target, changes);
  assert.deepEqual(updated, { guest: changes });
  assert.deepEqual(before, {});
  const restored = updateMember(updated, actor, { ...target, ...changes }, { ...changes, disabled: false });
  assert.deepEqual(restored.guest, { ...changes, disabled: false });
  for (const forbidden of [
    { ...actor, role: 'ADMIN' },
    { ...actor, role: 'NONE' },
    { ...actor, disabled: true }
  ])
    assert.equal(updateMember(before, forbidden, target, changes), before);
  for (const forbidden of [actor, { ...actor, id: 'another' }])
    assert.equal(updateMember(before, actor, forbidden, changes), before);
  for (const invalid of [{ role: 'SUPER_ADMIN' }, { membership: '访客' }, { disabled: 'true' }])
    assert.equal(updateMember(before, actor, target, { ...changes, ...invalid }), before);
});

test('member search combines nickname, server, membership, role and status without changing the directory', () => {
  const profiles = [actor, { ...target, ...changes }];
  assert.deepEqual(searchMembers(profiles, ' 月下  红玉海　管理员  已停用'), [profiles[1]]);
  assert.deepEqual(searchMembers(profiles, '其他亲友 超级管理员'), []);
  assert.deepEqual(searchMembers(profiles, '  '), profiles);
});

test('invites validate Beijing wall time and access at creation and retain copyable demo URLs in every state', () => {
  const draft = { membership: '其他亲友', mode: '单次使用', expires: '2026-12-18T15:01' };
  const info = { id: 'example', createdAt: now, author: '白桃乌龙' };
  const invite = makeInvite(draft, superAdmin.superAdmin, info);
  assert.equal(invite.expiresAt, now + 60000);
  assert.equal(invitationStatus(invite, now), '可使用');
  assert.equal(invitationStatus(invite, invite.expiresAt), '已过期');
  for (const denied of [admin, member, visitor])
    assert.equal(makeInvite(draft, denied.superAdmin, info), undefined);
  for (const expires of ['', '2026-12-18T15:00', '2025-12-18T15:01', '2027-02-29T12:30', '2027-10-10T10:00Z'])
    assert.equal(makeInvite({ ...draft, expires }, true, info), undefined);
  assert.equal(makeInvite({ ...draft, mode: '无限' }, true, info), undefined);
  assert.equal(makeInvite({ ...draft, membership: '管理员' }, true, info), undefined);
  const list = initialInvites(now);
  assert.deepEqual(
    list.map((i) => invitationStatus(i, now)),
    ['可使用', '可使用', '已使用', '已过期']
  );
  const links = createInviteDesk([...list, invite], []).snapshot();
  assert.equal(new Set(links.map((i) => i.token)).size, links.length);
  for (const i of links)
    assert.equal(
      invitationUrl(i, 'http://localhost:3100'),
      'http://localhost:3100/preview/home?invite=' + i.token
    );
});

test('only a successful registration consumes a live invitation in the issuing preview', () => {
  const list = initialInvites(now);
  const desk = createInviteDesk(list, [actor]);
  const [single, multi, used, expired] = desk.snapshot();
  const applicant = { name: '新来的朋友', location: actor.location, phoneKey: 'a'.repeat(64) };
  const second = { ...applicant, phoneKey: 'b'.repeat(64) };
  assert.equal(createInviteDesk(list, []).request(single.token, now).status, '无效');
  assert.equal(desk.request(expired.token, now, applicant).status, '已过期');
  assert.equal(desk.request(used.token, now).status, '已使用');
  assert.equal(desk.request(single.token, single.expiresAt, applicant).status, '已过期');
  assert.equal(desk.request(single.token, now, { ...applicant, location: [] }).status, '无效');
  assert.equal(desk.request(single.token, now, { ...applicant, name: actor.name }).status, '昵称重复');
  assert.deepEqual(desk.request(single.token, now), { status: '可使用', membership: '正式成员' });
  assert.equal(desk.snapshot()[0].uses, 0);
  const result = desk.request(single.token, now, applicant);
  assert.equal(result.member.membership, '正式成员');
  assert.equal(desk.snapshot()[0].usedAt, now);
  assert.equal(desk.request(single.token, now, second).status, '已使用');
  assert.equal(desk.snapshot()[0].uses, 1);
  assert.equal(desk.request(multi.token, now, applicant).status, '手机号重复');
  assert.equal(desk.request(multi.token, now, second).status, '昵称重复');
  assert.equal(desk.request(multi.token, now, { ...second, name: '新旅人' }).member.membership, '其他亲友');
  assert.equal(
    desk.request(multi.token, now, { ...second, name: '第三位', phoneKey: 'c'.repeat(64) }).status,
    '已注册'
  );
  assert.equal(desk.snapshot()[1].uses, multi.uses + 2);
  assert.equal(desk.request(multi.token, now).status, '可使用');
  assert.equal(desk.members().length, 3);
  assert.ok(desk.members().every((member) => !('phoneKey' in member) && !('role' in member)));
});

test('a single current announcement can be replaced, stopped and restored without deleting history', () => {
  const before = initialAnnouncements(now);
  const post = { id: 'latest', text: '  今晚拍照。\n欢迎参加！ ', createdAt: now, author: '月下团子' };
  const board = publish(before, admin.admin, post);
  assert.equal(board.current, post.id);
  assert.equal(board.items[0].text, post.text.trim());
  assert.deepEqual(board.items.slice(1), before.items);
  assert.equal(publish(board, true, post), board);
  const stopped = setCurrent(board, true, null);
  assert.equal(stopped.current, null);
  const restored = setCurrent(stopped, superAdmin.admin, before.current);
  assert.equal(restored.current, before.current);
  assert.deepEqual(restored.items, board.items);
  assert.equal(setCurrent(board, true, 'missing'), board);
  for (const denied of [member, visitor]) {
    assert.equal(publish(before, denied.admin, post), before);
    assert.equal(setCurrent(board, denied.admin, null), board);
  }
  for (const text of ['   ', '\r\n', '字'.repeat(2001), 'a\u0000', 'a\u202e']) {
    assert.ok(announcementError(text));
    assert.equal(publish(before, true, { ...post, text }), before);
  }
  assert.equal(announcementError('🌱'.repeat(2000)), undefined);
});
