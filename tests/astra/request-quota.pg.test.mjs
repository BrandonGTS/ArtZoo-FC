import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appOrigin, member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import { dispatch } from '../../apps/web/server/astra/http.ts';
import { endpoints } from '../../apps/web/server/astra/routes.ts';
import { fingerprint } from '../../apps/web/server/astra/service.ts';
import { upload } from '../../apps/web/server/astra/media/http.ts';

let isolated, db, user, admin;
before(async () => {
  isolated = await createAstraDatabase();
  db = isolated.db;
  user = await member(db);
  admin = await member(db, { role: 'ADMIN' });
});
after(async () => {
  await isolated?.close();
});

function input(person, { picture = false, body = '{}', headers = {}, held = false } = {}) {
  const probe = { pulled: 0, cancelled: 0 };
  const { promise, resolve } = Promise.withResolvers();
  const stream = new ReadableStream(
    {
      async pull(controller) {
        probe.pulled++;
        if (held) await promise;
        controller.enqueue(Buffer.from(body));
        controller.close();
      },
      cancel() {
        probe.cancelled++;
      }
    },
    { highWaterMark: 0 }
  );
  const request = new Request(
    appOrigin + (picture ? '/api/astra/media?kind=daily&ext=png' : '/api/astra/test'),
    {
      method: 'POST',
      duplex: 'half',
      body: stream,
      headers: {
        origin: appOrigin,
        'x-artzoo-request': '1',
        'content-type': picture ? 'application/octet-stream' : 'application/json',
        'x-astra-request-id': randomUUID(),
        ...(person ? { cookie: person.cookie } : {}),
        ...headers
      }
    }
  );
  return { request, probe, resolve };
}
const global = 'write';
const source = 'write:source:untrusted-source';
const account = (p) => 'write:account:' + p.account.id;
const parser = (p) => 'parse:untrusted-source:' + p.account.id;
const bucket = (key) => fingerprint('quota:' + key);
const count = (key) => db.rateSample.count({ where: { bucket: bucket(key) } });
const counts = (p) => Promise.all([global, source, account(p), parser(p)].map(count));
const fill = async (key, n) => {
  const missing = n - (await count(key));
  assert.ok(missing > 0);
  await db.rateSample.createMany({ data: Array.from({ length: missing }, () => ({ bucket: bucket(key) })) });
};
const registry = { edit: { access: 'user', write: true, run: async () => ({ saved: true }) } };
const submit = (r) => dispatch(r.request, 'edit', registry);
const valid = () => JSON.stringify({ requestId: randomUUID() });
const response = async (res, status) => {
  assert.equal(res.status, status);
  assert.match(res.headers.get('cache-control'), /no-store/);
  if (status === 429) assert.ok(Number(res.headers.get('retry-after')) > 0);
};

test('every write checks the origin and private operations reject guests before acquiring a reader', async () => {
  const original = await db.rateSample.count();
  let checked = 0;
  for (const [path, spec] of Object.entries(endpoints)) {
    if (!spec.write) continue;
    const forged = input(user, { headers: { origin: 'https://example.invalid' } });
    await response(await dispatch(forged.request, path), 403);
    assert.equal(forged.probe.pulled, 0, path);
    if (spec.access !== 'public') {
      const guest = input(null);
      await response(await dispatch(guest.request, path), 401);
      assert.equal(guest.probe.pulled, 0, path);
    }
    checked++;
  }
  assert.ok(checked > 45);
  assert.equal(await db.rateSample.count(), original);
});
test('upload rejects foreign, unauthenticated, changed viewer and unusable lengths before body and quota', async () => {
  const original = await db.rateSample.count();
  for (const [actor, headers, status] of [
    [user, { origin: 'https://example.invalid' }, 403],
    [null, {}, 401],
    [user, { 'x-astra-viewer': admin.account.id }, 409],
    [user, { 'content-length': '-1' }, 400],
    [user, { 'content-length': '31457281' }, 413],
    [user, { 'content-type': 'multipart/form-data' }, 415]
  ]) {
    const r = input(actor, { headers, picture: true });
    await response(await upload(r.request), status);
    assert.equal(r.probe.pulled, 0);
  }
  assert.equal(await db.rateSample.count(), original);
});

test('malformed, empty, oversize, bad UTF-8 and missing request ID only consume parser budget', async () => {
  const before = await counts(user);
  const items = [
    ['daily/publish', '{', 400],
    ['albums/create', '[]', 400],
    ['daily/publish', Buffer.from([255]), 400],
    ['daily/publish', 'x'.repeat(98305), 413],
    ['daily/publish', '{}', 400],
    ['daily/publish', '', 400],
    ['picture', '', 400]
  ];
  for (const [path, body, status] of items) {
    const picture = path === 'picture';
    const r = input(user, { body, picture });
    await response(await (picture ? upload(r.request) : dispatch(r.request, path)), status);
    assert.equal(r.probe.pulled, 1, path);
    assert.equal(r.request.body.locked, false);
  }
  before[3] += items.length;
  assert.deepEqual(await counts(user), before);
});

test('a well formed request consumes a single write in all three windows', async () => {
  const before = await counts(user);
  const r = input(user, { body: valid() });
  await response(await submit(r), 200);
  assert.equal(r.probe.pulled, 1);
  assert.deepEqual(
    await counts(user),
    before.map((x) => x + 1)
  );
});

test('racing for the final write gives exactly one winner, exhausted callers do not read more bodies', async () => {
  await fill(account(user), 59);
  const before = await counts(user);
  const requests = Array.from({ length: 2 }, () => input(user, { held: true, body: valid() }));
  const jobs = requests.map(submit);
  try {
    for (let i = 0; requests.some((r) => !r.probe.pulled) && i < 100; i++)
      await new Promise((r) => setTimeout(r, 20));
    assert.ok(requests.every((r) => r.probe.pulled === 1));
  } finally {
    requests.forEach((r) => r.resolve());
  }
  const results = await Promise.all(jobs);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 429]);
  assert.deepEqual(
    await counts(user),
    before.map((n, i) => n + (i === 3 ? 2 : 1))
  );
  for (const picture of [false, true]) {
    const r = input(user, { body: valid(), picture });
    await response(await (picture ? upload(r.request) : submit(r)), 429);
    assert.equal(r.probe.pulled, 0);
  }
});
test('parser exhaustion rejects pictures and JSON before reading and does not spend the normal quota', async () => {
  await fill(parser(admin), 300);
  const original = await counts(admin);
  for (const picture of [false, true]) {
    const r = input(admin, { body: valid(), picture });
    await response(await (picture ? upload(r.request) : submit(r)), 429);
    assert.equal(r.probe.pulled, 0);
  }
  assert.deepEqual(await counts(admin), original);
});
