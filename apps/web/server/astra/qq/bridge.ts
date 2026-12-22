import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { transaction } from '@artzoo/db/astra';
import { resolveRequestSource } from '../../auth/request-source';
import { failure, jsonObject, responseHeaders } from '../http';
import { readBytes } from '../request-body';
import { conflict, forbidden, missing, reject } from '../contract';
import { charge, secret } from '../service';
import { enabled, groupScope } from './scope';
import { command } from './commands';
import { delivery } from './delivery';

const prefix = '/api/astra-qq/';
function invalid(): never {
  return reject('UNAUTHENTICATED', '请求凭据无效。', 401);
}
function validTime(value: number, now: Date) {
  if (Math.abs(Math.floor(now.getTime() / 1000) - value) > 60) invalid();
}
async function authenticate(request: Request, path: string, clock: () => Date) {
  const config = enabled();
  const url = new URL(request.url);
  if (url.pathname !== prefix + path || url.search || url.hash) reject('VALIDATION_ERROR', '路径无效。');
  if (
    url.protocol !== 'https:' &&
    !(
      config.mode === 'mock' &&
      url.protocol === 'http:' &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    )
  )
    forbidden();
  if (config.mode === 'official' && process.env.ARTZOO_TRUSTED_PROXY !== 'caddy') forbidden();
  const headers = request.headers;
  if (
    headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json' ||
    headers.has('content-encoding')
  )
    reject('UNSUPPORTED_MEDIA_TYPE', '需要 JSON 请求。', 415);
  const timestamp = headers.get('x-astra-time') ?? '';
  const nonce = headers.get('x-astra-nonce') ?? '';
  const signature = headers.get('x-astra-signature') ?? '';
  if (!/^\d{10}$/.test(timestamp) || !/^[a-f0-9]{32}$/.test(nonce) || !/^[a-f0-9]{64}$/.test(signature))
    invalid();
  const seconds = Number(timestamp);
  validTime(seconds, clock());
  const raw = await readBytes(request, 8192);
  const sha = createHash('sha256').update(raw).digest('hex');
  const expected = createHmac('sha256', secret('ASTRA_QQ_BRIDGE_KEY'))
    .update([timestamp, nonce, 'POST', url.pathname, sha].join('\n'), 'ascii')
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) invalid();
  await charge([{ key: 'qq:bridge:' + resolveRequestSource(request), limit: 2400, seconds: 60 }]);
  // Reserve the nonce even if the command is later declined or rolled back.
  const saved = await transaction((tx) =>
    tx.qqNonce.createMany({
      data: [{ nonce, expiresAt: new Date((seconds + 61) * 1000) }],
      skipDuplicates: true
    })
  );
  if (!saved.count) conflict('此请求已处理。');
  const body = jsonObject(raw);
  if (body.appId !== config.appId || body.botId !== config.botId) forbidden();
  const scope = groupScope(config, body.groupOpenId);
  const checkedClock = () => {
    const now = clock();
    validTime(seconds, now);
    return now;
  };
  return { body, scope, clock: checkedClock };
}
export async function dispatchQq(request: Request, path: string, clock: () => Date = () => new Date()) {
  try {
    if (request.method !== 'POST') reject('METHOD_NOT_ALLOWED', '请求方法无效。', 405);
    if (!['commands', 'deliveries/claim', 'deliveries/begin', 'deliveries/ack'].includes(path)) missing();
    const input = await authenticate(request, path, clock);
    const data = await transaction(async (tx) =>
      path === 'commands'
        ? command(tx, input.scope, input.body, input.clock)
        : delivery(tx, path, input.scope, input.body, input.clock)
    );
    return Response.json({ ok: true, data }, { headers: responseHeaders });
  } catch (error) {
    return failure(error);
  }
}
export async function handleQq(request: Request, context: { params: Promise<{ path: string[] }> }) {
  return dispatchQq(request, (await context.params).path.join('/'));
}
