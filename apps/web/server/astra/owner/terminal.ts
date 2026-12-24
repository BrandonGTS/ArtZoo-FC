import { isOfflineTool } from '@artzoo/db/astra';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { AccountError, GAME_SERVER_REGIONS, validateGameNickname, validatePassword } from '@artzoo/domain';
import { forbidden, reject } from '../contract';
import type { OwnerInput } from './service';

type Terminal = {
  argv: readonly string[];
  stdinTTY: boolean;
  stdoutTTY: boolean;
  environment: Readonly<NodeJS.ProcessEnv>;
};

export function requireOwnerTerminal({ argv, stdinTTY, stdoutTTY, environment: env }: Terminal) {
  const origin = env.ARTZOO_PUBLIC_ORIGIN;
  const url = origin && URL.parse(origin);
  if (
    argv.length ||
    !stdinTTY ||
    !stdoutTTY ||
    env.SSH_CLIENT ||
    env.SSH_CONNECTION ||
    env.SSH_TTY ||
    !url ||
    url.origin !== origin ||
    !(isOfflineTool(env)
      ? url.protocol === 'https:'
      : env.ARTZOO_DEPLOYMENT_ENV === 'local' &&
        url.protocol === 'http:' &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
  )
    throw new AccountError('LOCAL_TERMINAL_REQUIRED', '仅允许在本机交互终端初始化。', 403);
  return url.origin;
}

export async function readOwner(input: NodeJS.ReadStream, output: NodeJS.WriteStream): Promise<OwnerInput> {
  if (!input.isTTY || !output.isTTY) forbidden();
  // readline puts the terminal in raw mode. Never forward hidden input to the terminal or its history.
  let hidden = true;
  const display = new Writable({
    write(chunk, _encoding, done) {
      if (!hidden) output.write(chunk);
      done();
    }
  });
  const reader = createInterface({ input, output: display, terminal: true, historySize: 0 });
  const cancelled = new AbortController();
  reader.once('SIGINT', () => cancelled.abort());
  reader.once('close', () => cancelled.abort());
  async function ask(label: string, conceal = false) {
    hidden = conceal;
    if (conceal) output.write(label);
    try {
      return await reader.question(conceal ? '' : label, { signal: cancelled.signal });
    } catch (error) {
      if (cancelled.signal.aborted) forbidden();
      throw error;
    } finally {
      hidden = true;
      if (conceal) output.write('\n');
    }
  }
  try {
    output.write('此操作将为本人创建首位超级管理员，参与身份为正式成员，并写入审计记录。按 Ctrl+C 取消。\n');
    const phone = await ask('本人手机号（输入不显示）：', true);
    const name = validateGameNickname(await ask('游戏昵称：'));
    const region = await ask('大区（' + GAME_SERVER_REGIONS.map((item) => item.region).join('、') + '）：');
    const worlds = GAME_SERVER_REGIONS.find((item) => item.region === region)?.servers;
    if (!worlds) reject('VALIDATION_ERROR', '大区无效。');
    const world = await ask('服务器（' + worlds.join('、') + '）：');
    if (!worlds.includes(world)) reject('VALIDATION_ERROR', '服务器无效。');
    const confirmation = await ask('确认由本人初始化首位超管，请输入 INITIALIZE_CONFIRMED_OWNER：');
    if (confirmation !== 'INITIALIZE_CONFIRMED_OWNER') forbidden();
    const password = await ask('设置密码（8–30 位可打印 ASCII 字符，输入不显示）：', true);
    const confirmPassword = await ask('再次输入密码（输入不显示）：', true);
    validatePassword(password, confirmPassword);
    return { phone, password, confirmPassword, name, location: [region, world], membership: 'MEMBER' };
  } finally {
    reader.close();
    display.end();
  }
}

export function ownerFailure(error: unknown) {
  // Never surface messages or stacks from the driver, validator or terminal.
  if (error instanceof AccountError) {
    switch (error.code) {
      case 'LOCAL_TERMINAL_REQUIRED':
        return '请在本机交互终端无参数运行，并核对运行环境与站点地址。不支持 SSH。';
      case 'CONFLICT':
        return '已有账号或审计记录，初始化已拒绝。未覆盖账号或更改权限。';
      case 'VALIDATION_ERROR':
        return '请核对手机号、游戏昵称、区服和两次输入的密码。';
      case 'FORBIDDEN':
        return '未确认本人操作，初始化已取消。';
    }
  }
  return '初始化未完成。请检查本机配置、数据库迁移和连接。';
}
