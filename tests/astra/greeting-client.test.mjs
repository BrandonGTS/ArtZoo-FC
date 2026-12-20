import assert from 'node:assert/strict';
import { afterEach, test } from 'node:test';
import { errorDetail } from '../../apps/web/components/account/api.ts';
import { initialView } from '../../apps/web/app/preview/messages/inbox.ts';
import { readInbox, readNotice, inboxPath } from '../../apps/web/app/preview/messages/inbox-client.ts';
import {
  createGreetingWriter,
  currentGreeting,
  greetingFor,
  greetingNotice,
  greetingQuery,
  greetings,
  readGreeting,
  staleGreeting,
  untilBeijingMidnight
} from '../../apps/web/app/preview/profile/greeting-client.ts';

const original = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = original;
});
const owner = crypto.randomUUID(),
  to = crypto.randomUUID(),
  id = crypto.randomUUID();
const day = '2026-12-20';
const source = {
  id: crypto.randomUUID(),
  type: '打招呼',
  name: '同名玩家',
  text: '向你挥了挥手',
  createdAt: 1,
  day: 2,
  time: '12月18日 13:37',
  fresh: true,
  subjectId: id,
  stickerLabel: '挥手',
  canRespond: true
};
const ok = (data) => Response.json({ ok: true, data });
const invalid = (error) => errorDetail(error).code === 'SERVICE_UNAVAILABLE';
const signal = () => new AbortController().signal;
const [wave, heart] = greetings;

test('no status is requested for guests, missing recipients or the signed-in member', () => {
  assert.equal(greetingQuery(owner, owner), null);
  assert.equal(greetingQuery(owner, null), null);
  assert.equal(greetingQuery(owner, 'other&to=' + to), null);
  assert.equal(greetingQuery('anonymous', to), null);
  assert.equal(greetingQuery(owner, to), 'greetings?to=' + to);
});

test('refresh is scheduled at the next Beijing date boundary regardless of the browser zone', () => {
  for (const [instant, remaining] of [
    ['2026-12-20T15:59:59.999Z', 1],
    ['2026-12-20T16:00:00.000Z', 86400000],
    ['2026-12-20T12:00:00+08:00', 43200000],
    ['2026-12-31T23:59:00+08:00', 60000],
    ['2028-02-29T23:59:59+08:00', 1000]
  ])
    assert.equal(untilBeijingMidnight(Date.parse(instant)), remaining);
});

test('status reads accept only server dates and the six known stickers, and ignore a superseded result', async () => {
  const path = greetingQuery(owner, to);
  assert.deepEqual(
    greetings.map((item) => item.label),
    ['挥手', '比心', '拥抱', '欢呼', '摸头', '送花']
  );
  for (const sent of [null, ...greetings.map((item) => item.label)]) {
    let seen;
    globalThis.fetch = async (path, init) => {
      seen = [path, init.method, init.credentials];
      return ok({ day, sent });
    };
    assert.deepEqual(await readGreeting(path, signal()), { day, sent });
    assert.deepEqual(seen, ['/api/astra/greetings?to=' + to, 'GET', 'same-origin']);
  }
  for (const value of [null, { day }, { day, sent: '陌生表情' }, { day: 'invalid', sent: '比心' }]) {
    globalThis.fetch = async () => ok(value);
    await assert.rejects(readGreeting(path, signal()), invalid);
  }
  const controller = new AbortController();
  globalThis.fetch = async () => {
    controller.abort();
    return ok({ day, sent: '欢呼' });
  };
  await assert.rejects(readGreeting(path, controller.signal), { name: 'AbortError' });
});

test('sends only a target and sticker label with the standard account request headers', async () => {
  const calls = [];
  globalThis.fetch = async (path, init) => {
    const body = JSON.parse(init.body);
    calls.push({ path, init, body });
    return ok({ id, day, sent: body.sticker });
  };
  const write = createGreetingWriter();
  for (const item of greetings) await write({ to, day }, item);
  for (const [i, { path, init, body }] of calls.entries()) {
    assert.equal(path, '/api/astra/greetings/send');
    assert.equal(init.method, 'POST');
    assert.equal(init.credentials, 'same-origin');
    assert.equal(init.headers['X-ArtZoo-Request'], '1');
    assert.deepEqual(body, { to, sticker: greetings[i].label, requestId: body.requestId });
    assert.match(body.requestId, /^[a-f0-9-]{36}$/);
  }
  assert.equal(new Set(calls.map((call) => call.body.requestId)).size, 6);
  await assert.rejects(write({ to, day }, { label: '陌生表情' }), invalid);
  assert.equal(calls.length, 6);
});

test('a pending send cannot be duplicated and a lost response retries with its original UUID', async () => {
  const write = createGreetingWriter();
  const ids = [];
  let release;
  globalThis.fetch = async (_, init) => {
    ids.push(JSON.parse(init.body).requestId);
    if (ids.length === 1) {
      await new Promise((resolve) => (release = resolve));
      throw new Error('internal detail');
    }
    return ok({ id, day, sent: wave.label });
  };
  const pending = write({ to, day }, wave);
  await assert.rejects(write({ to, day }, heart), (e) => errorDetail(e).code === 'BUSY');
  assert.equal(ids.length, 1);
  release();
  await assert.rejects(
    pending,
    (e) => errorDetail(e).code === 'NETWORK_ERROR' && !e.message.includes('internal')
  );
  await write({ to, day }, wave);
  assert.equal(ids[0], ids[1]);
  await write({ to, day: '2026-12-21' }, wave);
  await write({ to: crypto.randomUUID(), day: '2026-12-21' }, wave);
  await createGreetingWriter()({ to, day }, wave);
  assert.equal(new Set(ids).size, 4);
});

test('a response uses the original greeting id regardless of notification age, name or read status', async () => {
  const write = createGreetingWriter();
  const row = greetingNotice({ ...source, day: 2, fresh: false });
  assert.equal(row.canRespond, true);
  const calls = [];
  globalThis.fetch = async (path, init) => {
    calls.push([path, JSON.parse(init.body)]);
    if (calls.length === 1) throw new Error('offline');
    return ok({ id, answer: '比心' });
  };
  await assert.rejects(write({ id: row.subjectId }, heart), (e) => errorDetail(e).code === 'NETWORK_ERROR');
  await write({ id: row.subjectId }, heart);
  assert.deepEqual(calls[1], calls[0]);
  assert.equal(calls[0][0], '/api/astra/greetings/respond');
  assert.notEqual(calls[0][1].id, row.id);
  assert.deepEqual(calls[0][1], { id, sticker: '比心', requestId: calls[0][1].requestId });
});

test('an unverifiable send or response cannot trigger an animation or completion', async () => {
  const write = createGreetingWriter();
  for (const receipt of [
    { id, day, sent: '比心' },
    { id: 'invalid', day, sent: '挥手' },
    { id, sent: '挥手' },
    null
  ]) {
    globalThis.fetch = async () => ok(receipt);
    await assert.rejects(write({ to, day }, wave), invalid);
  }
  for (const receipt of [{ id, answer: '送花' }, { id: to, answer: '比心' }, null]) {
    globalThis.fetch = async () => ok(receipt);
    await assert.rejects(write({ id }, heart), invalid);
  }
});

test('conflict or missing account requests a fresh read while a transport failure keeps the selection', async () => {
  for (const [code, status, refresh] of [
    ['CONFLICT', 409, true],
    ['NOT_FOUND', 404, true],
    ['RATE_LIMITED', 429, false]
  ]) {
    const write = createGreetingWriter();
    globalThis.fetch = async () =>
      Response.json({ ok: false, error: { code, message: '操作失败' } }, { status });
    for (const input of [{ to, day }, { id }])
      await assert.rejects(
        write(input, wave),
        (e) => errorDetail(e).code === code && staleGreeting(e) === refresh
      );
  }
});

test('list, bell and direct detail all resolve labels from the same local catalog', async () => {
  const item = { ...source, stickerLabel: '送花' };
  const page = {
    rows: [item],
    bell: [item],
    page: 1,
    totalPages: 1,
    unread: 1,
    total: 1,
    scopeUnread: 1,
    watermark: '1',
    categories: { 全部: 1, 互动: 1, 活动: 0, 抽奖: 0, 系统: 0 }
  };
  globalThis.fetch = async (path) => ok(path.includes('inbox/notice') ? item : page);
  const { rows, bell } = await readInbox(inboxPath(initialView), signal());
  const detail = await readNotice('inbox/notice?id=' + item.id, signal());
  for (const result of [rows[0], bell[0], detail]) {
    assert.equal(result.sticker, greetingFor('送花'));
    assert.equal(result.canRespond, true);
    assert.equal(result.subjectId, id);
  }
});

test('a reply, a disabled sender or an unknown sticker cannot become another response', () => {
  for (const change of [
    { canRespond: false },
    { answer: '已回应 · 送花' },
    { subjectId: undefined },
    { stickerLabel: '陌生表情' }
  ]) {
    assert.equal(greetingNotice({ ...source, ...change }).canRespond, false);
  }
  const disabled = greetingNotice({
    type: '打招呼',
    name: '已停用成员',
    text: '对方账号已停用。',
    icon: 'bell'
  });
  assert.equal(disabled.sticker, undefined);
  assert.equal(disabled.canRespond, false);
  assert.equal(disabled.subjectId, undefined);
  const other = { type: '系统', name: '系统通知' };
  assert.equal(greetingNotice(other), other);
});

test('an interrupted refresh preserves the picker but deletion, revocation and another reply take precedence', () => {
  const selected = greetingNotice(source);
  const renamed = { ...selected, name: '新昵称' };
  const another = { ...selected, id: crypto.randomUUID(), subjectId: crypto.randomUUID() };
  assert.equal(currentGreeting([another, renamed], selected), renamed);
  assert.equal(currentGreeting(undefined, selected, 'NETWORK_ERROR'), selected);
  assert.equal(currentGreeting(undefined, selected, 'FORBIDDEN'), undefined);
  assert.equal(currentGreeting([another], selected), undefined);
  assert.equal(currentGreeting([{ ...selected, canRespond: false }], selected), undefined);
  assert.equal(currentGreeting([{ ...selected, subjectId: another.subjectId }], selected), undefined);
  assert.equal(currentGreeting([], selected), undefined);
});
