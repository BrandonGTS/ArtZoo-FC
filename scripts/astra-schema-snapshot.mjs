// node scripts/astra-schema-snapshot.mjs          比对全新 Astra 库与保存的快照
// node scripts/astra-schema-snapshot.mjs --write  从全新 Astra 库生成快照
import { readFileSync, writeFileSync } from 'node:fs';
import { createAstraDatabase } from '../tests/_shared/astra-database.mjs';
import { schemaSnapshot, snapshotDiff } from '../tests/_shared/schema-snapshot.mjs';

const file = new URL('../packages/db/astra/schema-snapshot.txt', import.meta.url);
export const writeCommand = 'node scripts/astra-schema-snapshot.mjs --write';

export function savedAstraSnapshot() {
  try {
    return readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return '';
    throw error;
  }
}

export async function astraSnapshot(pool) {
  const text = await schemaSnapshot(pool);
  return text.replace('pnpm db:snapshot --write', writeCommand);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--write'))
    throw new Error('用法：node scripts/astra-schema-snapshot.mjs [--write]');
  await import('../tests/_shared/loader.mjs');
  const database = await createAstraDatabase();
  let current;
  try {
    current = await astraSnapshot(database.pool);
  } finally {
    await database.close();
  }
  if (args[0] === '--write') {
    writeFileSync(file, current);
    console.log('已写入 packages/db/astra/schema-snapshot.txt');
    return;
  }
  const diff = snapshotDiff(savedAstraSnapshot(), current);
  if (!diff.length) console.log('Astra 结构快照一致。');
  else {
    console.error('Astra 结构快照不一致。\n' + diff.join('\n'));
    console.error(`确认迁移符合预期后，运行 ${writeCommand} 更新快照。`);
    process.exitCode = 1;
  }
}

if (import.meta.main) await main();
