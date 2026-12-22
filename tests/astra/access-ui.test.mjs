import assert from 'node:assert/strict';
import test from 'node:test';
import { previewAccess, previewRestriction } from '../../apps/web/app/preview/profile/preview-access.ts';
import {
  getStandalonePage,
  getPreviewPage,
  managementPath,
  previewPages
} from '../../apps/web/app/preview/preview-pages.ts';
import { activityTarget } from '../../apps/web/app/preview/activities/activity-session.ts';
import { ownsActivity } from '../../apps/web/app/preview/activities/activities-preview-data.ts';
import { announcementError } from '../../apps/web/app/preview/management/desk.ts';
import { publicDraw } from '../../apps/web/app/preview/lotteries/draw-ui.ts';
import { readTickets } from '../../apps/web/app/preview/lotteries/lottery-client.ts';

const owner = crypto.randomUUID();
const other = crypto.randomUUID();
const guest = previewAccess('anonymous', '正式成员', 'SUPER_ADMIN', owner);

test('退出后旧资料的成员和超管标记不会恢复权限，中断提示先于普通入口', () => {
  assert.equal(guest.accountId, 'anonymous');
  assert.equal(guest.membership, null);
  for (const field of ['signed', 'admin', 'superAdmin', 'canHost', 'canPublishWish', 'canCreateLottery'])
    assert.equal(guest[field], false, field);
  assert.equal(guest.canEnterLottery('MEMBER'), false);
  assert.equal(guest.canEnterLottery('MEMBER_FRIEND'), false);
  for (const path of [...previewPages.map((page) => page.href), '/profile/' + other, managementPath]) {
    for (const reason of ['expired', 'disabled'])
      assert.equal(previewRestriction(path, guest, reason), reason);
  }
  assert.equal(previewRestriction('/profile/' + other, guest), 'login');
});

test('管理中心独立于普通栏目，亲友即使带有旧管理标记也不能管理或发起抽奖', () => {
  assert.equal(getStandalonePage(managementPath).label, '管理中心');
  assert.equal(getStandalonePage(managementPath + '-extra'), undefined);
  assert.equal(getPreviewPage(managementPath), undefined);
  for (const role of ['NONE', 'ADMIN', 'SUPER_ADMIN']) {
    for (const membership of ['其他亲友', '正式成员']) {
      const access = previewAccess(owner, membership, role);
      const member = membership === '正式成员';
      const admin = member && role !== 'NONE';
      assert.equal(access.admin, admin);
      assert.equal(access.superAdmin, member && role === 'SUPER_ADMIN');
      assert.equal(access.canHost, member);
      assert.equal(access.canPublishWish, member);
      assert.equal(access.canCreateLottery, member);
      assert.equal(access.canEnterLottery('MEMBER'), member);
      assert.equal(access.canEnterLottery('MEMBER_FRIEND'), true);
      assert.equal(previewRestriction(managementPath, access), admin ? undefined : 'management');
      assert.equal(previewRestriction('/lotteries/new', access), member ? undefined : 'lottery');
      assert.equal(previewRestriction('/wishes/new', guest), 'login');
      assert.equal(previewRestriction('/wishes/new', access), member ? undefined : 'wish');
      for (const path of ['/activities/new', '/activities/' + other + '/edit']) {
        assert.equal(previewRestriction(path, guest), 'login');
        assert.equal(previewRestriction(path, access), member ? undefined : 'activity');
      }
    }
  }
});

test('降为亲友后可进入有效心愿编辑链接交由详情校验作者，游客仍需登录', () => {
  const access = previewAccess(owner, '其他亲友', 'NONE');
  const edit = '/wishes/' + other + '/edit';
  assert.equal(previewRestriction(edit, guest), 'login');
  assert.equal(previewRestriction(edit, access), undefined);
  assert.equal(previewRestriction('/wishes/draft/edit', access), 'wish');
});

test('更换登录者后，旧活动的报名和拥有标记不能赋予新账号组织者权限', () => {
  const activity = {
    id: crypto.randomUUID(),
    creatorId: owner,
    owned: true,
    mode: 'SINGLE',
    startsAt: '2030-01-02T00:00:00+08:00',
    registration: { scene: 'GAME', seatNumber: 1 }
  };
  const path = '/activities/' + activity.id + '/edit';
  const target = (viewer) => activityTarget(path, [activity], viewer, Date.parse(activity.startsAt) - 1).kind;
  assert.equal(ownsActivity(activity, owner), true);
  assert.equal(target(owner), 'edit');
  for (const viewer of [other, null]) {
    assert.equal(ownsActivity(activity, viewer), false);
    assert.equal(target(viewer), 'missing');
  }
});

test('公开券可读开奖信息，服务意外附带的个人中奖、报名与领取信息不能继承', async () => {
  const id = crypto.randomUUID();
  const drawAt = '2030-01-02T00:00:00+08:00';
  const path = 'lotteries/detail?id=' + id;
  const processedAt = '2030-01-02T00:00:01+08:00';
  const result = {
    drawnAt: drawAt,
    processedAt,
    participants: 1,
    unassigned: 0,
    winners: [{ gameNickname: '本场 001 号', prize: '花' }]
  };
  const page = await readTickets(guest.accountId, path, new AbortController().signal, async (request) => {
    assert.equal(request, path);
    return {
      id,
      drawAt,
      state: 'DRAWN',
      serverNow: processedAt,
      result,
      revision: 1,
      prizes: [{ name: '花', quantity: 1 }],
      creator: { id: owner },
      claim: '领取说明',
      prizeId: crypto.randomUUID(),
      seen: Date.parse(processedAt),
      mine: {
        state: 'ACTIVE',
        eligible: true,
        count: 1,
        source: 'AUTO',
        joinedAt: drawAt,
        prize: '花',
        gameNickname: '帐号名'
      }
    };
  });
  const [row] = page.items;
  assert.deepEqual(publicDraw(row).winners, [{ label: '本场 001 号', prize: '花' }]);
  assert.equal(row.prizeId, undefined);
  assert.equal(row.claim, undefined);
  assert.equal(row.seen, undefined);
  assert.equal(row.mine.eligible, false);
  assert.equal(row.mine.state, 'NONE');
  assert.equal(row.mine.gameNickname, '');
  for (const key of ['joinedAt', 'count', 'prize', 'source']) assert.equal(row.mine[key], null);
});

test('公告按 Unicode 字符数计，拒绝空白、超长和隐藏方向控制符', () => {
  assert.equal(announcementError(' \n' + '🌱'.repeat(2000) + '\n'), undefined);
  for (const text of ['  ', '\r\n', '🌱'.repeat(2001), 'a\u0000', 'a\u202e', 'a\u2066'])
    assert.ok(announcementError(text));
});
