import { usage } from '@artzoo/media/astra/ledger';
import { id, signed, type Registry } from '../contract';
import { discard } from './references';

export const mediaCommands: Registry = {
  'media/discard': {
    access: 'user',
    write: true,
    run: (tx, ctx) => discard(tx, id(ctx.body.id), signed(ctx).id)
  },
  'media/usage': {
    access: 'user',
    async run(tx, ctx) {
      const actor = signed(ctx);
      const summary = await usage(tx, actor.id, ctx.now);
      const { uploaded, allowance } = summary;
      return actor.role === 'SUPER_ADMIN' ? summary : { uploaded, allowance };
    }
  }
};
