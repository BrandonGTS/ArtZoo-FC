import type { Registry } from './contract';

export const endpoints: Registry = {
  'system/ready': {
    access: 'public',
    async run() {
      return { ready: true };
    }
  },
  session: {
    access: 'public',
    async run(_tx, ctx) {
      return { user: ctx.actor, interruption: ctx.interruption };
    }
  }
};
