import assert from 'node:assert/strict';
import test from 'node:test';
import { closeNotice } from '../../apps/web/app/preview/messages/inbox.ts';
import { readNotice } from '../../apps/web/app/preview/messages/inbox-client.ts';
import { readContactQueue } from '../../apps/web/app/preview/contact/contact-client.ts';
import { errorDetail } from '../../apps/web/components/account/api.ts';

test('上一个弹窗收到过期的关闭请求时，不会连带退出当前通知或跳过底层页面', () => {
  const id = crypto.randomUUID();
  const location = new URL('https://astra.invalid/daily?notice=' + id);
  let steps = 0;
  const history = { state: { astraNotice: id }, back: () => steps++, replaceState: assert.fail };
  closeNotice(crypto.randomUUID(), { location, history });
  assert.equal(steps, 0);
  closeNotice(id, { location, history });
  assert.equal(steps, 1);
});

test('直达通知关闭时只移除通知参数，保留目标成员、相册标签、锚点和列表位置', () => {
  const id = crypto.randomUUID();
  const profile = 'https://astra.invalid/profile/' + crypto.randomUUID() + '?tab=photos';
  const location = new URL(profile + '&notice=' + id + '#focus');
  const astraList = crypto.randomUUID();
  const history = {
    state: { astraList },
    back: assert.fail,
    replaceState(next, _, url) {
      this.state = next;
      location.href = url.href;
    }
  };
  closeNotice(id, { location, history });
  assert.equal(location.href, profile + '#focus');
  assert.deepEqual(history.state, { astraList });
  closeNotice(id, { location, history: { ...history, replaceState: assert.fail } });
});

test('从心愿消息进入成员主页时，内层仍打开就不能消费消息返回记录', () => {
  const id = crypto.randomUUID();
  const location = new URL('https://astra.invalid/messages?notice=' + id);
  for (const astraNotice of [undefined, id]) {
    const history = {
      state: { astraNotice, astraAuthors: [crypto.randomUUID()] },
      back: assert.fail,
      replaceState: assert.fail
    };
    closeNotice(id, { location, history });
    assert.equal(location.searchParams.get('notice'), id);
  }
});

test('管理员的访客来信通知和来信原件使用不同编号，队列不得转交 QQ 或混淆回执', async (t) => {
  const id = crypto.randomUUID();
  const noticeId = crypto.randomUUID();
  const createdAt = Date.parse('2030-01-03T02:00:00Z');
  const notice = {
    id: noticeId,
    type: '系统',
    target: 'contact',
    subjectId: id,
    name: '访客留言',
    text: '',
    fresh: true,
    day: 0,
    time: '刚刚',
    createdAt
  };
  const entry = { id, noticeId, version: 1, createdAt, message: '联系内容', qq: '12345' };
  const path = 'management/contacts?page=1&status=pending';
  const queue = { items: [entry], page: 1, waiting: 1, handled: 0 };
  t.mock.method(globalThis, 'fetch', async (url) =>
    Response.json({ ok: true, data: url === '/api/astra/' + path ? queue : notice })
  );
  const signal = new AbortController().signal;
  const selected = await readNotice('inbox/notice?id=' + noticeId, signal);
  const {
    items: [row]
  } = await readContactQueue(path, signal);
  assert.equal(row.id, selected.subjectId);
  assert.equal(row.noticeId, selected.id);
  assert.equal('qq' in row, false);
  const unavailable = (error) => errorDetail(error).code === 'SERVICE_UNAVAILABLE';
  await assert.rejects(readNotice('inbox/notice?id=' + id, signal), unavailable);
  entry.noticeId = id;
  await assert.rejects(readContactQueue(path, signal), unavailable);
});
