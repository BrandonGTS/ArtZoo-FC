// Build @artzoo/db and @artzoo/media, then run node scripts/astra-media-identity.mjs.
// --register-offline is only for a verified, read-only restore with Web and worker stopped.
import { constants } from 'node:fs';
import { access } from 'node:fs/promises';
import { createInterface } from 'node:readline/promises';

import { isOfflineTool } from '../packages/db/dist/astra.js';
function localCommand() {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 1 || args[0] !== '--register-offline')) throw Error('USAGE');
  const env = process.env;
  if (
    process.platform !== 'linux' ||
    (env.ARTZOO_DEPLOYMENT_ENV !== 'local' && !isOfflineTool(env)) ||
    env.SSH_CLIENT ||
    env.SSH_CONNECTION ||
    env.SSH_TTY ||
    !env.ASTRA_MEDIA_ROOT ||
    !env.ASTRA_DATABASE_URL
  )
    throw Error('LOCAL_ONLY');
  if (args.length && (!process.stdin.isTTY || !process.stdout.isTTY)) throw Error('TTY_REQUIRED');
  return args.length === 1;
}

async function requireReadOnly() {
  // EACCES alone could mean a writable mount with insufficient permissions.
  try {
    await access(process.env.ASTRA_MEDIA_ROOT, constants.W_OK);
  } catch (error) {
    if (error?.code === 'EROFS') return;
  }
  throw Error('READ_ONLY_REQUIRED');
}

async function confirm() {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await terminal.question(
      '【危险】此操作将重新登记恢复后的媒体目录和文件身份。请先停止 Web 和 worker，' +
        '核对数据库与媒体备份，确认已另做登记前备份，并只读挂载媒体目录。\n' +
        '如已完成，请输入“已停站并备份，确认重新登记”后回车。其他输入将取消。\n'
    );
    if (answer !== '已停站并备份，确认重新登记') throw Error('CANCELLED');
  } finally {
    terminal.close();
  }
}

function summary(report) {
  return (
    '在用 ' +
    report.parts +
    ' 个文件，共 ' +
    report.bytes +
    ' 字节。已删除 ' +
    report.removedParts +
    ' 个文件。'
  );
}

const messages = new Map([
  ['USAGE', '不带参数只读核对。仅在停站、备份且媒体只读挂载后使用 --register-offline。'],
  ['LOCAL_ONLY', '仅允许在本机 Linux 配置下执行，请检查本机环境、Astra 数据库和媒体目录。'],
  ['TTY_REQUIRED', '重新登记需要本机交互终端确认。'],
  ['READ_ONLY_REQUIRED', '请将已恢复的媒体目录只读挂载到原位置。'],
  ['CANCELLED', '已取消，未进行重新登记。'],
  ['ASTRA_DATABASE_UNCONFIGURED', '请检查本机 Astra 数据库配置。'],
  ['ASTRA_MEDIA_UNREGISTERED', '缺少原有媒体基线，离线登记不能新建基线。'],
  ['ASTRA_MEDIA_REGISTER_LIMIT', '超出单次登记上限，不能分批登记。'],
  ['ASTRA_MEDIA_REGISTER_TIMEOUT', '登记超过 240 秒，保持停站并重新核对。'],
  ['ASTRA_MEDIA_LEDGER', '媒体占用的字节数与原登记记录不符。'],
  ['ASTRA_MEDIA_REMOVAL_CONFLICT', '已删除记录与文件明细或业务引用矛盾，不能重新登记。'],
  ['ASTRA_MEDIA_IDENTITY_MISSING', '在用文件缺少原先的物理身份，不能自动补登记。'],
  ['ASTRA_MEDIA_INVALID_RECORD', '存在未知图片用途或无效内容摘要。'],
  ['ASTRA_MEDIA_INCOMPLETE', '原图、预览图和缩略图的登记记录不完整。'],
  ['ASTRA_MEDIA_ROOT_CHANGED', '核对过程中媒体目录身份发生变化。'],
  ['ASTRA_MEDIA_FILE_CHANGED', '核对过程中文件发生变化。'],
  ['ASTRA_MEDIA_UNTRUSTED_FILE', '文件类型、权限或硬链接数量异常。'],
  ['ASTRA_MEDIA_PENDING', '存在未完成的媒体写入或删除，不能重新登记。'],
  ['ASTRA_MEDIA_UNTRACKED', '媒体目录存在未登记的文件或异常目录项。'],
  ['ASTRA_MEDIA_MISSING', '已登记的文件缺失。'],
  ['ASTRA_MEDIA_CONTENT', '文件内容与记录不符。'],
  ['ASTRA_MEDIA_SIZE', '文件大小与记录不符。']
]);

let disconnect;
try {
  const register = localCommand();
  const db = await import('../packages/db/dist/astra.js');
  disconnect = db.disconnectDatabase;
  const { checkRegistration, registerRestoredMedia } =
    await import('../packages/media/dist/astra/registration.js');
  if (register) {
    await db.checkDatabase();
    await requireReadOnly();
    await confirm();
    await requireReadOnly();
    const initial = await checkRegistration();
    const update = initial.status === 'empty' && isOfflineTool() ? initial : await registerRestoredMedia();
    await disconnect();
    console.log('本次更新 ' + update.changedParts + ' 个文件身份，正在使用独立连接复核。');
  }
  const report = await checkRegistration();
  if (report.status === 'changed') {
    console.error(
      summary(report) +
        '身份变化 ' +
        report.changedParts +
        ' 个。' +
        (report.rootChanged ? '目录身份发生变化。' : '') +
        '请保持停站，先核实恢复和备份情况。'
    );
    process.exitCode = 2;
  } else if (report.status === 'empty') {
    if (register && !isOfflineTool()) throw Error('ASTRA_MEDIA_UNREGISTERED');
    console.log('媒体记录与目录均为空，未建立基线。');
  } else {
    console.log(summary(report) + '目录与文件身份一致。');
  }
} catch (error) {
  console.error(messages.get(error?.message) ?? '媒体核对或登记未通过，提交状态不确定时请独立只读复核。');
  console.error('恢复操作期间请保持停站，保留登记前备份。');
  process.exitCode = 1;
} finally {
  try {
    await disconnect?.();
  } catch {
    console.error('数据库连接关闭失败，请保持停站并检查本机服务。');
    process.exitCode = 1;
  }
}
