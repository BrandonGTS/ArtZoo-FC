// 每个 PG 测试进程同一时间只持有一个 Astra 客户端及其独立空库。
import { randomBytes } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const requireDb = createRequire(new URL('../../packages/db/package.json', import.meta.url));
const { Pool } = requireDb('pg');
const migrations = fileURLToPath(new URL('../../packages/db/astra/migrations/', import.meta.url));
let inUse = false;

export function astraTestAdminUrl(raw) {
  if (!raw) throw new Error('缺少 ARTZOO_TEST_DATABASE_URL');
  const url = URL.parse(raw);
  if (
    !url ||
    !['postgresql:', 'postgres:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    url.pathname !== '/postgres' ||
    url.search ||
    url.hash ||
    url.port === '0'
  ) {
    throw new Error('Astra 测试仅允许本机的 postgres 管理库，连接地址不能带额外参数');
  }
  // 固定实际连接端点，防止 pg 从其他环境变量或主机别名切换到别处。
  if (url.hostname === 'localhost') url.hostname = '127.0.0.1';
  url.port ||= '5432';
  url.username ||= 'postgres';
  return url;
}

function makePool(config, max) {
  const pool = new Pool({ ...config, max, connectionTimeoutMillis: 5000, application_name: 'astra-test' });
  pool.on('error', () => {});
  return pool;
}

export async function createAstraDatabase() {
  if (inUse) throw new Error('请先关闭当前进程的 Astra 测试库');
  const endpoint = astraTestAdminUrl(process.env.ARTZOO_TEST_DATABASE_URL);
  const directories = readdirSync(migrations, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
  if (!directories.length) throw new Error('缺少 Astra 迁移文件');

  const config = {
    host: endpoint.hostname.replace(/^\[|\]$/g, ''),
    port: Number(endpoint.port),
    user: decodeURIComponent(endpoint.username),
    password: decodeURIComponent(endpoint.password),
    database: 'postgres'
  };
  const name = 'astra_test_' + randomBytes(12).toString('hex');
  endpoint.pathname = '/' + name;
  const url = endpoint.href;
  const connection = { ...config, database: name };
  const admin = makePool(config, 1);
  const pool = makePool(connection, 12);
  const previous = process.env.ASTRA_DATABASE_URL;
  let created = false;
  let disconnect;
  let closing;
  inUse = true;

  async function dispose() {
    const failures = [];
    async function attempt(operation) {
      try {
        await operation();
      } catch (error) {
        failures.push(error);
      }
    }
    if (disconnect) await attempt(disconnect);
    if (process.env.ASTRA_DATABASE_URL === url) {
      if (previous === undefined) delete process.env.ASTRA_DATABASE_URL;
      else process.env.ASTRA_DATABASE_URL = previous;
    }
    await attempt(() => pool.end());
    // 仅 CREATE 成功后才有权删除本次生成的库。重名或建库失败绝不能触发 DROP。
    if (created) await attempt(() => admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`));
    await attempt(() => admin.end());
    inUse = false;
    if (failures.length) throw new AggregateError(failures, 'Astra 测试库清理失败');
  }
  const close = () => (closing ??= dispose());

  try {
    await admin.query(`CREATE DATABASE "${name}" TEMPLATE template0`);
    created = true;
    for (const dir of directories) {
      try {
        await pool.query(readFileSync(join(migrations, dir, 'migration.sql'), 'utf8'));
      } catch (cause) {
        throw new Error(`Astra 迁移 ${dir} 执行失败`, { cause });
      }
    }
    process.env.ASTRA_DATABASE_URL = url;
    const astra = await import('@artzoo/db/astra');
    const db = astra.getDatabase();
    disconnect = astra.disconnectDatabase;
    return { db, pool, connection, name, url, close };
  } catch (error) {
    try {
      await close();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], 'Astra 测试库初始化和清理均失败');
    }
    throw error;
  }
}
