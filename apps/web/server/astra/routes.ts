import { authentication } from './auth/service';
import { reject, type Registry } from './contract';

export const endpoints: Registry = {
  ...authentication,
  'system/ready': {
    access: 'public',
    async run(tx) {
      if (!(await tx.astraSystem.findUnique({ where: { marker: 'astra' } })))
        reject('SERVICE_UNAVAILABLE', '服务暂时不可用。', 503);
      return { ready: true };
    }
  }
};
