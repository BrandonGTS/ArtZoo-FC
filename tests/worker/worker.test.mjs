import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runMaintenance, failure, requestCleanup } from '../../apps/worker/src/maintenance.ts';

const root = new URL('../../', import.meta.url);
const runtime = process.env.REV_WORKER_COMPILED === '1' ? 'dist/index.js' : 'src/index.ts';
const once = ['--once', '--require-db'];

function run(scenario, flags = once) {
  const env = {
    ASTRA_TEST_SCENARIO: scenario,
    DATABASE_URL: 'legacy-must-not-be-used',
    ARTZOO_SECURITY_CLEANUP_ENABLED: '0'
  };
  if (scenario !== 'unconfigured') env.ASTRA_DATABASE_URL = scenario === 'empty' ? '   ' : 'isolated-stub';
  const result = spawnSync(
    process.execPath,
    [
      '--import',
      new URL('./support/worker-stub.mjs', import.meta.url).href,
      fileURLToPath(new URL('apps/worker/' + runtime, root)),
      ...flags
    ],
    { cwd: root, env, encoding: 'utf8', timeout: 10_000 }
  );
  assert.equal(result.error, undefined);
  assert.equal(result.signal, null);
  assert.doesNotMatch(result.stdout + result.stderr, /private|legacy-must-not-be-used|isolated-stub/);
  const lines = result.stdout.trim().split('\n');
  const events = lines.filter((line) => line.startsWith('{')).map((line) => JSON.parse(line));
  const beats = events.filter((event) => event.service === 'astra-worker');
  const errors = result.stderr
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  return {
    status: result.status,
    lines,
    beats,
    errors,
    notes: events.filter((e) => e.test).map((e) => e.test)
  };
}

const fullRound = [
  'probe',
  'receipts',
  'receipts-delete',
  'rateSamples',
  'rateSamples-delete',
  'sessions',
  'sessions-delete',
  'codes',
  'codes-delete',
  'contacts',
  'contacts-delete',
  'media',
  'media-delete',
  'activity',
  'activity-check',
  'settlements',
  'settlements-check',
  'decay',
  'decay-check',
  'lottery',
  'lottery-check',
  'lotteryNotices',
  'lotteryNotices-check',
  'qq'
];
test('QQ recovery failure has its own redacted step and preserves the previous jobs', () => {
  const result = run('qq');
  assert.equal(result.status, 1);
  assert.equal(result.beats[0].database, 'ok');
  assert.deepEqual(result.beats[0].failedSteps, ['qq']);
  assert.deepEqual(result.notes, [...fullRound, 'disconnected']);
  assert.deepEqual(result.errors, [{ step: 'qq', name: 'Error', code: 'P2024' }]);
});
test('one healthy tick runs only the configured Astra jobs and disconnects exactly once', () => {
  const result = run('normal');
  assert.equal(result.status, 0);
  assert.deepEqual(result.beats, [{ service: 'astra-worker', database: 'ok', failedSteps: [] }]);
  assert.deepEqual(result.notes, [...fullRound, 'disconnected']);
  assert.deepEqual(result.errors, []);
});

for (const step of [
  'receipts',
  'rateSamples',
  'sessions',
  'codes',
  'contacts',
  'media',
  'activity',
  'settlements',
  'decay',
  'lottery',
  'lotteryNotices'
]) {
  test('failure in ' + step + ' preserves DB health and all independent work', () => {
    const result = run(step);
    assert.equal(result.status, 1);
    assert.equal(result.beats[0].database, 'ok');
    assert.deepEqual(result.beats[0].failedSteps, [step]);
    assert.deepEqual(result.notes, [
      ...fullRound.filter(
        (item) =>
          item !==
          step +
            (['activity', 'settlements', 'decay', 'lottery', 'lotteryNotices'].includes(step)
              ? '-check'
              : '-delete')
      ),
      'disconnected'
    ]);
    assert.deepEqual(result.errors, [{ step, name: 'Error', code: 'P2024' }]);
  });

  test('partial failure in ' + step + ' has a distinct exit status and a redacted item diagnostic', () => {
    const result = run(step + '-item');
    assert.equal(result.status, 1);
    assert.equal(result.beats[0].database, 'ok');
    assert.deepEqual(result.beats[0].failedSteps, [step]);
    assert.deepEqual(result.notes, [...fullRound, 'disconnected']);
    assert.deepEqual(result.errors, [
      {
        step,
        ...(step === 'sessions'
          ? {}
          : {
              id:
                '00000000-0000-4000-8000-00000000000' +
                {
                  receipts: 1,
                  rateSamples: 2,
                  codes: 4,
                  media: 5,
                  contacts: 6,
                  activity: 7,
                  settlements: 8,
                  decay: 9,
                  lottery: 'a',
                  lotteryNotices: 'b'
                }[step]
            }),
        name: 'Error',
        code: 'P2024'
      }
    ]);
  });
}

test('a missing or blank Astra URL fails without loading a legacy client', () => {
  for (const [scenario, flags] of [
    ['unconfigured', once],
    ['empty', ['--once']],
    ['unconfigured', []]
  ]) {
    const result = run(scenario, flags);
    assert.equal(result.status, 1);
    assert.equal(result.beats[0].database, 'unconfigured');
    assert.deepEqual(result.notes, []);
  }
});

test('invalid CLI arguments cannot accidentally start a permanent job', () => {
  const result = run('normal', ['--once', '--private']);
  assert.equal(result.status, 1);
  assert.deepEqual(result.notes, []);
  assert.deepEqual(result.beats, []);
  assert.deepEqual(result.errors, [{ step: 'worker', name: 'TypeError' }]);
});

test('a failed probe skips all maintenance in one-shot and required database modes', () => {
  for (const flags of [once, ['--once'], ['--require-db']]) {
    const result = run('database', flags);
    assert.equal(result.status, 1);
    assert.equal(result.beats[0].database, 'unavailable');
    assert.deepEqual(result.notes, ['probe', 'disconnected']);
    assert.deepEqual(result.errors, [{ step: 'database', name: 'Error', code: 'P2024' }]);
  }
});

test('SIGTERM waits for the active item and disconnect, without starting another task', () => {
  const result = run('signal');
  assert.equal(result.status, 0);
  assert.deepEqual(result.notes, ['probe', 'receipts', 'receipts-delete', 'committed', 'disconnected']);
  assert.equal(result.lines.at(-1), 'Worker stopped');
});

test('SIGINT interrupts the idle pause immediately without a new probe', () => {
  const result = run('idle', []);
  assert.equal(result.status, 0);
  assert.deepEqual(result.notes, [...fullRound, 'disconnected']);
  assert.equal(result.lines.at(-1), 'Worker stopped');
});

test('disconnect failure is not reported as a clean stop', () => {
  const result = run('disconnect');
  assert.equal(result.status, 1);
  assert.deepEqual(result.errors, [{ step: 'disconnect', name: 'Error', code: 'P2024' }]);
  assert.notEqual(result.lines.at(-1), 'Worker stopped');
});

test('resident rounds await every operation and pause only between complete ticks', () => {
  const result = run('repeat', []);
  assert.equal(result.status, 0);
  assert.deepEqual(result.notes, [...fullRound, 'pause', ...fullRound, 'pause', 'disconnected']);
  assert.deepEqual(
    result.beats.map((e) => e.database),
    ['ok', 'ok']
  );
});

test('the resident process rechecks an unavailable database before any work', () => {
  const result = run('recover', []);
  assert.equal(result.status, 0);
  assert.deepEqual(result.notes, ['probe', 'pause', ...fullRound, 'pause', 'disconnected']);
  assert.deepEqual(
    result.beats.map((e) => e.database),
    ['unavailable', 'ok']
  );
});

const now = new Date('2026-03-01T04:00:00.123Z');
test('both bounded sweeps select only ids in a stable order and recheck the same cutoff on delete', async () => {
  const calls = [];
  function table(field, comparison) {
    const id = '00000000-0000-4000-8000-000000000010';
    const fieldClause = { [field]: comparison };
    return {
      async findMany(args) {
        calls.push('select ' + field);
        assert.deepEqual(args, {
          take: 100,
          where: fieldClause,
          select: { id: true },
          orderBy: [{ [field]: 'asc' }, { id: 'asc' }]
        });
        return [{ id }];
      },
      async deleteMany(args) {
        calls.push('delete ' + field);
        assert.deepEqual(args, { where: { id, ...fieldClause } });
        // A concurrent renewal removed the record from the expired set.
        return { count: 0 };
      }
    };
  }
  const db = {
    requestReceipt: table('expiresAt', { lte: now }),
    rateSample: table('createdAt', { lt: new Date('2026-02-28T04:00:00.123Z') })
  };
  assert.deepEqual(await runMaintenance(db, new AbortController().signal, now, requestCleanup), []);
  assert.deepEqual(calls, ['select expiresAt', 'delete expiresAt', 'select createdAt', 'delete createdAt']);
});

test('empty batches never call deleteMany', async () => {
  let calls = 0;
  const table = {
    async findMany() {
      calls++;
      return [];
    },
    async deleteMany() {
      assert.fail();
    }
  };
  assert.deepEqual(
    await runMaintenance(
      { requestReceipt: table, rateSample: table },
      new AbortController().signal,
      now,
      requestCleanup
    ),
    []
  );
  assert.equal(calls, 2);
});

test('injected jobs tolerate item and step failures and report each failed step once', async () => {
  const progress = [],
    errors = [];
  const tasks = {
    async media({ each }) {
      await each([{ id: 'first' }, { id: 'second' }, { id: 'third' }], async ({ id }) => {
        progress.push(id);
        if (id !== 'third') throw new Error('private');
      });
    },
    async activity() {
      progress.push('activity');
      throw new TypeError('private');
    },
    async lottery() {
      progress.push('lottery');
    },
    async qq() {
      progress.push('qq');
    }
  };
  assert.deepEqual(
    await runMaintenance({}, new AbortController().signal, now, tasks, (e) => errors.push(e)),
    ['media', 'activity']
  );
  assert.deepEqual(progress, ['first', 'second', 'third', 'activity', 'lottery', 'qq']);
  assert.deepEqual(
    errors.map((e) => e.name),
    ['Error', 'Error', 'TypeError']
  );
  assert.doesNotMatch(JSON.stringify(errors), /private|first|second/);
});

test('failure output never includes arbitrary exception properties or non-record identifiers', () => {
  const reason = Object.assign(new Error('private'), {
    name: 'private',
    code: 'private',
    details: 'private'
  });
  assert.deepEqual(JSON.parse(JSON.stringify(failure('media', reason, 'private'))), {
    step: 'media',
    name: 'Error'
  });
  assert.deepEqual(JSON.parse(JSON.stringify(failure('lottery', null))), { step: 'lottery', name: 'Error' });
});
