// 只替换驱动、适配器和 Astra 生成客户端，保留实际健康路由和数据库模块。
import { registerHooks } from 'node:module';
const client = new URL('../../../packages/db/src/astra-client.ts', import.meta.url).href;
const stub = new URL('./pool-stubs.mjs', import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (
      context.parentURL === client &&
      ['pg', '@prisma/adapter-pg', './generated/astra/client.js'].includes(specifier)
    )
      return { url: stub, shortCircuit: true };
    return next(specifier, context);
  }
});
