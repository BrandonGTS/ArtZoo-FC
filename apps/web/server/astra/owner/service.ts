import { isOfflineTool, lock, transaction, type Tx } from '@artzoo/db/astra';
import { accountData } from '../auth/password';
import { conflict, forbidden, reject } from '../contract';
import { secret } from '../service';

export type OwnerInput = {
  phone: string;
  password: string;
  confirmPassword: string;
  name: string;
  location: string[];
  membership: 'MEMBER';
};

function requireConsole() {
  if (process.env.ARTZOO_DEPLOYMENT_ENV !== 'local' && !isOfflineTool()) forbidden();
}

async function requireNewDatabase(tx: Tx) {
  const marker = await tx.astraSystem.findUnique({ where: { marker: 'astra' }, select: { version: true } });
  if (!marker || marker.version < 1) reject('SERVICE_UNAVAILABLE', '本机 Astra 数据库尚未就绪。', 503);
  const select = { id: true };
  if ((await tx.account.findFirst({ select })) || (await tx.audit.findFirst({ select })))
    conflict('已有账号或审计记录，无法再次初始化。');
}

// Detect missing migrations or configuration before asking for any personal information.
export async function checkOwnerSetup() {
  requireConsole();
  secret('ASTRA_SIGNING_KEY');
  secret('ASTRA_PHONE_KEY');
  await transaction(requireNewDatabase);
}

// Local console only. Always recheck under the lock, even after a successful preflight.
export async function initializeOwner(input: OwnerInput) {
  requireConsole();
  if (input.membership !== 'MEMBER')
    reject('VALIDATION_ERROR', '超级管理员必须是正式成员。', 400, 'membership');
  const data = await accountData(input);
  return transaction(async (tx) => {
    await lock(tx, 'owner:init');
    await lock(tx, 'phone:' + data.phoneHash);
    await requireNewDatabase(tx);
    const account = await tx.account.create({ data: { ...data, role: 'SUPER_ADMIN' }, select: { id: true } });
    await tx.audit.create({
      data: {
        actorId: account.id,
        targetId: account.id,
        action: 'OWNER_INITIALIZED',
        reason: '本机首次初始化'
      }
    });
    return { accountId: account.id };
  });
}
