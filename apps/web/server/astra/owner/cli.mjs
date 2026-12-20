// Run interactively from the repository root. No credentials in argv, files or environment.
// node --import ./tests/_shared/loader.mjs apps/web/server/astra/owner/cli.mjs
import { ownerFailure, readOwner, requireOwnerTerminal } from './terminal.ts';

let disconnect;
try {
  const origin = requireOwnerTerminal({
    argv: process.argv.slice(2),
    stdinTTY: process.stdin.isTTY === true,
    stdoutTTY: process.stdout.isTTY === true,
    environment: process.env
  });
  const { disconnectDatabase } = await import('@artzoo/db/astra');
  disconnect = disconnectDatabase;
  const { checkOwnerSetup, initializeOwner } = await import('./service.ts');
  await checkOwnerSetup();
  const input = await readOwner(process.stdin, process.stdout);
  try {
    await initializeOwner(input);
  } finally {
    input.phone = input.password = input.confirmPassword = '';
  }
  process.stdout.write(`首位超级管理员已创建。请到 ${origin} 登录。\n`);
} catch (error) {
  process.stderr.write(ownerFailure(error) + '\n');
  process.exitCode = 1;
} finally {
  try {
    await disconnect?.();
  } catch {
    process.stderr.write('数据库连接关闭失败，请检查本机服务状态。\n');
    process.exitCode = 1;
  }
}
