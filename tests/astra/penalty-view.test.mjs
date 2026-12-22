import assert from 'node:assert/strict';
import test from 'node:test';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import {
  getPreviewPage,
  getStandalonePage,
  penaltiesPath,
  previewPages
} from '../../apps/web/app/preview/preview-pages.ts';
import {
  categories,
  filterRecords,
  reasonError
} from '../../apps/web/app/preview/activity-penalties/penalties.ts';
import {
  attendanceLabels,
  earlierRound,
  reviewOutcome
} from '../../apps/web/app/preview/activity-penalties/reviews.ts';
import {
  readAdminReviews,
  scoreCommand,
  scorePath
} from '../../apps/web/app/preview/activity-penalties/score-client.ts';
import { queuePath } from '../../apps/web/app/preview/management/queue.ts';

test('处罚与申诉是独立个人入口，不扩大六个主栏目或接受相似路径', () => {
  assert.equal(getStandalonePage(penaltiesPath).label, '处罚与申诉');
  assert.equal(getStandalonePage(penaltiesPath + '-other'), undefined);
  assert.equal(getPreviewPage(penaltiesPath), undefined);
  assert.equal(previewPages.length, 6);
});

test('已申诉与可申诉独立筛选，驳回后仍有机会的项目能在两栏找到', () => {
  const fresh = { canAppeal: true };
  const rejected = { canAppeal: true, appeal: { status: 'REJECTED' } };
  const pending = { canAppeal: false, appeal: { status: 'PENDING' } };
  const approved = { canAppeal: false, revoked: true, appeal: { status: 'APPROVED' } };
  const expired = { canAppeal: false };
  const records = Object.freeze([pending, rejected, expired, fresh, approved]);
  assert.deepEqual(
    categories.map(({ key }) => key),
    ['全部', '可申诉', '已申诉']
  );
  assert.deepEqual(filterRecords(records, '全部'), records);
  assert.deepEqual(filterRecords(records, '可申诉'), [rejected, fresh]);
  assert.deepEqual(filterRecords(records, '已申诉'), [pending, rejected, approved]);
  assert.deepEqual(filterRecords([expired], '已申诉'), []);
});

test('到场更正与处罚申诉给出各自的操作提示，重试必须补充理由', () => {
  const record = { kind: 'WITHDRAW', canAppeal: true, appeal: { status: 'REJECTED', reason: ' 原因 ' } };
  assert.match(
    reasonError({ ...record, kind: 'ABSENT', canAppeal: false }, '需要核对'),
    /原活动.*到场.*更正/
  );
  assert.match(reasonError({ ...record, revoked: true }, '需要核对'), /无法申诉/);
  assert.match(reasonError(record, '\n原因  '), /不同/);
  assert.match(reasonError(record, ' \n '), /申诉理由/);
  assert.equal(reasonError(record, '补充时间\r\n与沟通记录'), undefined);
});

test('管理队列保留原席位与更正方向，需回避的审核者只能查看，非法席位不能显示', async (t) => {
  const staff = crypto.randomUUID();
  const path = scorePath(staff, queuePath('scores/reviews?scope=admin', false, 1));
  const createdAt = '2030-06-03T03:00:00Z';
  const record = {
    id: crypto.randomUUID(),
    activity: { id: crypto.randomUUID(), startsAt: '2030-06-01T02:00:00Z' },
    seat: 7,
    from: 'ABSENT',
    requested: 'PRESENT'
  };
  const review = {
    id: crypto.randomUUID(),
    member: crypto.randomUUID(),
    memberName: '申请人',
    version: 2,
    canDecide: false,
    points: 3,
    next: 1,
    record,
    appeal: { status: 'PENDING', createdAt, reason: '请核对', decidedAt: null, decisionReason: null }
  };
  const payload = { page: 1, waiting: 1, handled: 0, items: [review] };
  const request = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true, data: payload }));
  const read = () => readAdminReviews(path, new AbortController().signal);
  const {
    items: [row]
  } = await read();
  assert.equal(
    request.mock.calls[0].arguments[0],
    '/api/astra/scores/reviews?scope=admin&page=1&status=pending&expectedViewer=' + staff
  );
  assert.equal(row.record.seat, 7);
  assert.equal(attendanceLabels[row.record.from], '未到场');
  assert.equal(attendanceLabels[row.record.requested], '已到场');
  assert.equal(row.member, review.member);
  assert.equal(row.canDecide, false);
  assert.throws(
    () => scoreCommand(staff, { review: row, approved: true, reason: '已核对' }),
    (error) => errorDetail(error).code === 'CONFLICT'
  );
  record.seat = 0;
  await assert.rejects(read(), (error) => errorDetail(error).code === 'SERVICE_UNAVAILABLE');
});

test('相同成员与记录编号也不能混用到场申诉和处罚申诉，批准后的说明不同', () => {
  const appeal = { status: 'APPROVED' };
  const shared = { member: crypto.randomUUID(), appeal };
  const id = crypto.randomUUID();
  const corrected = { ...shared, id: crypto.randomUUID(), record: { id, seat: 2 } };
  const reversed = { ...shared, id: crypto.randomUUID(), record: { id, kind: 'CANCEL' } };
  const previous = { ...corrected, id: crypto.randomUUID(), appeal: { status: 'REJECTED' } };
  assert.equal(reviewOutcome(corrected), '已更正');
  assert.equal(reviewOutcome(reversed), '已撤销');
  assert.equal(earlierRound([corrected, reversed, previous], corrected), previous);
  assert.equal(earlierRound([corrected, reversed, previous], reversed), undefined);
});
