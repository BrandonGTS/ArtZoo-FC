import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { before, after, test } from 'node:test';
import { member, request, dataOf } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';

let isolated, db, first, second;
const page = (viewer) => ({ 'x-astra-viewer': viewer });
const changed = async (response) => {
  assert.equal(response.headers.has('set-cookie'), false);
  const error = await dataOf(response, 409);
  assert.equal(error.code, 'SESSION_CHANGED');
};

before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  first = await member(db, { role: 'SUPER_ADMIN' });
  second = await member(db, { role: 'SUPER_ADMIN' });
});
after(async () => isolated?.close());

test('同权限换号不能从旧页面读新账号的消息、管理任务或公共页中的私有信息', async () => {
  const cookie = second.cookie;
  for (const path of ['inbox', 'management/tasks', 'daily', 'session']) {
    await changed(await request(path, { cookie, headers: page(first.account.id) }));
    await changed(await request(path, { cookie, headers: page('anonymous') }));
    await dataOf(await request(path, { cookie, headers: page(second.account.id) }));
  }
  const current = await dataOf(await request('session', { cookie }));
  assert.equal(current.user.id, second.account.id);
  await dataOf(await request('daily', { headers: page('anonymous') }));
  await changed(await request('daily', { headers: page(first.account.id) }));
  await dataOf(await request('management/tasks', { headers: page(first.account.id) }), 401);
});

test('旧标签页的文字发布和退出在计费、回执与业务写入前被拦下', async () => {
  const cookie = second.cookie;
  const headers = page(first.account.id);
  const beforeRate = await db.rateSample.count();
  const requestId = randomUUID();
  const body = { body: '保留在原编辑器', mentions: [], images: [], requestId };
  await changed(await request('daily/publish', { cookie, headers, body }));
  await changed(await request('daily/publish', { cookie, headers, body: { requestId: 'invalid' } }));
  await changed(await request('auth/logout', { cookie, headers, body: {} }));
  assert.equal(await db.rateSample.count(), beforeRate);
  assert.equal(await db.requestReceipt.count({ where: { requestId } }), 0);
  assert.equal(await db.notification.count(), 0);
  assert.equal(await db.dailyPost.count(), 0);
  assert.equal((await dataOf(await request('session', { cookie }))).user.id, second.account.id);
});

test('回执重放也必须同时符合当前页面、查询参数和原始草稿的账号', async () => {
  const cookie = second.cookie;
  const current = second.account.id;
  const previous = first.account.id;
  const body = { body: '当前账号重新编辑', requestId: randomUUID(), expectedViewer: current };
  const submit = (headers, extra = {}) => request('daily/publish', { cookie, body, headers, ...extra });
  const published = await dataOf(await submit(page(current)));
  await changed(await submit(page(previous)));
  await changed(await submit(page(current), { query: { expectedViewer: previous } }));
  await changed(await submit(page(current), { body: { ...body, expectedViewer: previous } }));
  await changed(await submit(page(current + ', ' + previous)));
  const repeated = await dataOf(await submit(page(current)));
  assert.deepEqual(repeated, published);
  assert.deepEqual(await db.dailyPost.findMany({ select: { id: true, authorId: true } }), [
    { id: published.id, authorId: current }
  ]);
  assert.equal(await db.requestReceipt.count({ where: { requestId: body.requestId } }), 1);
});

test('仅有旧草稿提示也会拦截，不允许触发准备、发送或写回调', async () => {
  const calls = [];
  const registry = {
    guarded: {
      access: 'user',
      write: true,
      async prepare() {
        calls.push('prepare');
      },
      async run() {
        calls.push('run');
      },
      async afterCommit() {
        calls.push('after');
      }
    }
  };
  const current = second.account.id;
  for (const expectedViewer of [first.account.id, 'anonymous', null, [current]]) {
    await changed(
      await request('guarded', {
        registry,
        cookie: second.cookie,
        body: { expectedViewer }
      })
    );
  }
  assert.deepEqual(calls, []);
});
