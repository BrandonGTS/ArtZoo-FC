import { EventEmitter } from 'node:events';

export const state = {};
export function resetPoolState() {
  Object.assign(state, {
    pools: [],
    clients: 0,
    disconnects: 0,
    disconnectFailure: false,
    endFailure: false,
    connectFailure: false,
    disconnectWait: null,
    adapterInitialized: false,
    schemaVersion: 1,
    queryFailure: false
  });
}

export class Pool extends EventEmitter {
  constructor(options) {
    super();
    this.options = options;
    this.totalCount = 0;
    this.ending = false;
    this.ended = false;
    this.endCalls = 0;
    this.probes = [];
    this.releases = [];
    state.pools.push(this);
  }
  async end() {
    this.endCalls++;
    this.ending = true;
    if (state.endFailure) throw new Error('synthetic pool failure');
    this.ended = true;
    this.totalCount = 0;
  }
  async connect() {
    if (state.connectFailure) throw new Error('synthetic connection failure');
    if (this.ending || this.ended) throw new Error('pool closed');
    this.totalCount = 1;
    return {
      query: async (text, values) => {
        if (text === 'SELECT 1::int AS ok FROM "AstraSystem" WHERE "marker" = $1 AND "version" >= 1') {
          this.probes.push(values);
          if (state.queryFailure) throw new Error('sensitive.internal.details');
          return { rows: values?.[0] === 'astra' && state.schemaVersion >= 1 ? [{ ok: 1 }] : [] };
        }
        return { rows: [] };
      },
      release: (destroy) => {
        this.releases.push(destroy);
        if (destroy) this.totalCount = 0;
      }
    };
  }
}

export class PrismaPg {
  constructor(pool, options) {
    this.pool = pool;
    this.options = options;
  }
}
export class PrismaClient {
  constructor(options) {
    this.options = options;
    state.clients++;
  }
  async $transaction(work, options) {
    this.lastTransaction = options;
    this.transactionPort = {};
    return work(this.transactionPort);
  }
  async $disconnect() {
    state.disconnects++;
    await state.disconnectWait;
    if (state.disconnectFailure) throw new Error('synthetic disconnect failure');
    if (state.adapterInitialized && this.options.adapter.options.disposeExternalPool)
      await this.options.adapter.pool.end();
  }
}
export const Prisma = {};
