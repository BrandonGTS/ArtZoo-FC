import assert from 'node:assert/strict';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { test } from 'node:test';
import { dispatchQq } from '../../apps/web/server/astra/qq/bridge.ts';
import { member } from '../_shared/astra-api.mjs';
import { createAstraDatabase } from '../_shared/astra-database.mjs';
import {
  base,
  synthetic,
  mockBridge,
  clearBridge,
  enabledGroup,
  notify,
  issue,
  prefix
} from '../fixtures/astra-qq.mjs';
import { publish } from '../fixtures/astra-qq-delivery.mjs';

// Never put a command, signing key or platform identifier in argv, the child
// environment, stdout, stderr or assertion output. FD 3 is a private pipe.
async function peer(packet) {
  const child = spawn('python3', ['-B', '-Werror', 'tests/fixtures/astra-qq-peer.py'], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
    timeout: 15000,
    env: { PATH: process.env.PATH, PYTHONPATH: process.cwd(), PYTHONUTF8: '1' }
  });
  const exited = once(child, 'exit');
  const pipe = child.stdio[3];
  const input = createInterface({ input: pipe });
  let totals;
  try {
    pipe.write(JSON.stringify(packet) + '\n');
    for await (const line of input) {
      const frame = JSON.parse(line);
      if (frame.counts) {
        totals = frame.counts;
        continue;
      }
      assert.ok(typeof frame.path === 'string' && frame.path.startsWith(prefix));
      const request = new Request('https://astra.invalid' + frame.path, {
        method: 'POST',
        headers: frame.headers,
        body: Buffer.from(frame.body, 'base64')
      });
      const response = await dispatchQq(request, frame.path.slice(prefix.length), () => new Date(packet.now));
      assert.equal(response.status, 200);
      pipe.write(JSON.stringify({ status: response.status, body: await response.text() }) + '\n');
    }
    assert.equal((await exited)[0], 0, 'Python 替身未完成操作');
    return totals;
  } finally {
    input.close();
    pipe.destroy();
    if (child.exitCode === null) child.kill();
    await exited;
  }
}

const identity = () => 'mock_' + synthetic();
for (const [loss, label] of [
  ['request', '回报请求丢失'],
  ['response', '回报响应丢失'],
  ['send', '发送结果不明']
]) {
  test('Python 与网站原始字节往返，' + label + '时重开账本仍仅一次出站', async (t) => {
    const { db, close } = await createAstraDatabase();
    t.after(async () => {
      clearBridge();
      await close();
    });
    const app = identity(),
      bot = identity(),
      group = identity();
    mockBridge('mock', { appId: app, botId: bot });
    const owner = await member(db, { role: 'SUPER_ADMIN' }),
      viewer = await member(db, { membership: 'FRIEND' });
    const created = await enabledGroup(owner, base, { groupOpenId: group });
    const live = { ...created, ...(await notify(owner, created, true, base)) };
    const activity = await publish(owner, base);
    const code = await issue(viewer, live, base);
    const result = await peer({
      app,
      bot,
      group,
      member: identity(),
      key: process.env.ASTRA_QQ_BRIDGE_KEY,
      command: code.command,
      loss,
      now: base + 1
    });
    const unknown = loss === 'send';
    assert.deepEqual(result, { notices: 1, acks: unknown ? 1 : 2, replies: unknown ? 1 : 2 });
    const task = await db.qqDelivery.findFirstOrThrow({
      where: { activityId: activity.id, kind: 'PUBLISHED' }
    });
    assert.equal(task.state, unknown ? 'UNKNOWN' : 'SENT');
    assert.equal(task.fence, 1);
    assert.equal(await db.qqBinding.count(), 1);
    const records = await db.registration.findMany({ where: { activityId: activity.id } });
    assert.equal(records.length, unknown ? 0 : 1);
    if (!unknown) {
      assert.ok(records[0].accountId === viewer.account.id);
      assert.equal(records[0].job, '白魔法师');
      assert.equal(records[0].seatNumber, 2);
    }
  });
}
