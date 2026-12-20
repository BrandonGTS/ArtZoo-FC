import assert from 'node:assert/strict';
import test from 'node:test';
import { astraSnapshot, savedAstraSnapshot, writeCommand } from '../../scripts/astra-schema-snapshot.mjs';
import { astraTestAdminUrl, createAstraDatabase } from '../_shared/astra-database.mjs';
import { snapshotDiff } from '../_shared/schema-snapshot.mjs';

test('Astra tests accept only a local PostgreSQL maintenance database', () => {
  for (const invalid of [
    undefined,
    'invalid',
    'https://localhost/postgres',
    'postgres://example.org/postgres',
    'postgres://127.0.0.1/astra_test_existing',
    'postgres://localhost/other',
    'postgres://localhost/postgres?host=example.org',
    'postgres://localhost/postgres#other',
    'postgres://localhost:0/postgres'
  ])
    assert.throws(() => astraTestAdminUrl(invalid));
  assert.equal(astraTestAdminUrl('postgres://localhost/postgres').hostname, '127.0.0.1');
  assert.equal(astraTestAdminUrl('postgresql://[::1]:5433/postgres').port, '5433');
});

async function migrateAndSnapshot() {
  const database = await createAstraDatabase();
  const { db, pool, connection, name, url } = database;
  try {
    assert.match(name, /^astra_test_[a-f0-9]{24}$/);
    assert.equal(connection.database, name);
    assert.equal(new URL(url).pathname, '/' + name);
    assert.equal((await pool.query('SELECT current_database() AS name')).rows[0].name, name);
    assert.equal((await db.$queryRaw`SELECT current_database() AS name`)[0].name, name);
    const marker = await db.astraSystem.findUnique({ where: { marker: 'astra' } });
    assert.ok(marker && marker.version >= 1);
    return { name, text: await astraSnapshot(pool) };
  } finally {
    await database.close();
  }
}

test('two fresh Astra databases match the saved snapshot with no client reuse', async () => {
  const saved = savedAstraSnapshot();
  assert.ok(saved, `缺少 packages/db/astra/schema-snapshot.txt，请运行 ${writeCommand} 生成。`);
  const first = await migrateAndSnapshot();
  const diff = snapshotDiff(saved, first.text);
  if (diff.length)
    assert.fail('\n' + diff.join('\n') + `\n\n确认迁移符合预期后，运行 ${writeCommand} 更新快照。`);
  const second = await migrateAndSnapshot();
  assert.notEqual(first.name, second.name);
  assert.equal(first.text, second.text);
});
