import { transaction } from '@artzoo/db/astra';
import { AccountError } from '@artzoo/domain';
import { logUnexpectedHttpError } from '../http-error-log';
import { resolveRequestSource } from '../auth/request-source';
import { securityPolicy } from '../auth/security';
import { authorize, id, missing, reject, type Context, type Input, type Registry } from './contract';
import { once, writeLimit } from './service';
import { readIdentity } from './session';
import { endpoints } from './routes';

export const responseHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff'
};

export function validateOrigin(request: Request, media = false) {
  const origin = securityPolicy(request.url).origin;
  const type = request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  if (
    !origin ||
    request.headers.get('origin') !== origin ||
    request.headers.get('x-artzoo-request') !== '1' ||
    request.headers.get('sec-fetch-site') === 'cross-site' ||
    (!media && type !== 'application/json')
  ) {
    reject('FORBIDDEN', '请求来源或格式无效。', 403);
  }
}

export async function readBytes(request: Request, max: number) {
  const tooLarge = () => reject('PAYLOAD_TOO_LARGE', '请求内容过大。', 413);
  if (Number(request.headers.get('content-length')) > max) tooLarge();
  const reader = request.body?.getReader();
  if (!reader) return reject('VALIDATION_ERROR', '请求内容不能为空。');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > max) {
        await reader.cancel();
        tooLarge();
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks);
}

export async function readBody(request: Request, max = 96 * 1024): Promise<Input> {
  return jsonObject(await readBytes(request, max));
}

export function jsonObject(bytes: Uint8Array): Input {
  try {
    const value: unknown = JSON.parse(
      new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    );
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Input;
  } catch {
    /* Only report the field boundary, never parser input. */
  }
  return reject('VALIDATION_ERROR', '请提交有效的 JSON 对象。');
}

export function failure(error: unknown) {
  let known: AccountError;
  if (error instanceof AccountError) known = error;
  else if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    ['P2002', 'P2003', 'P2025', 'P2034'].includes(String(error.code))
  ) {
    known = new AccountError('CONFLICT', '记录已变化，请刷新后重试。', 409);
  } else {
    logUnexpectedHttpError(error, 'astra/http');
    known = new AccountError('SERVICE_UNAVAILABLE', '服务暂时不可用，请稍后重试。', 503);
  }
  const { code, message, fieldErrors, retryAfterSeconds, status } = known;
  const headers = new Headers(responseHeaders);
  if (retryAfterSeconds) headers.set('Retry-After', String(retryAfterSeconds));
  return Response.json(
    { ok: false, error: { code, message, fieldErrors, retryAfterSeconds } },
    { status, headers }
  );
}

export function newContext(request: Request): Context {
  const { secure } = securityPolicy(request.url);
  const deployed =
    process.env.ARTZOO_DEPLOYMENT_ENV === 'production' ||
    (!process.env.ARTZOO_DEPLOYMENT_ENV && process.env.NODE_ENV === 'production');
  if (deployed && process.env.ARTZOO_TRUSTED_PROXY !== 'caddy')
    reject('SERVICE_UNAVAILABLE', '服务配置尚未就绪。', 503);
  const prefix = (secure ? '__Host-' : '') + 'astra-session=';
  const matches = (request.headers.get('cookie') ?? '')
    .split(';')
    .map((x) => x.trim())
    .filter((x) => x.startsWith(prefix));
  const token = matches.length === 1 ? matches[0]!.slice(prefix.length) : '';
  return {
    actor: null,
    credential: /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null,
    source: resolveRequestSource(request),
    query: new URL(request.url).searchParams,
    body: {},
    now: new Date(),
    requestId: '',
    headers: new Headers(responseHeaders)
  };
}

export async function dispatch(request: Request, path: string, registry: Registry = endpoints) {
  try {
    const spec = Object.hasOwn(registry, path) ? registry[path] : undefined;
    if (!spec) missing();
    if (request.method !== (spec.write ? 'POST' : 'GET')) reject('METHOD_NOT_ALLOWED', '请求方法无效。', 405);
    if (spec.write) validateOrigin(request);
    const ctx = newContext(request);
    if (spec.write) {
      await transaction(async (tx) => {
        await readIdentity(tx, ctx);
        authorize(ctx, spec.access);
      });
      // Booking has a separate account quota charged once per accepted request.
      const booking = path === 'activities/register' || path === 'activities/move';
      await writeLimit(ctx.source, booking ? undefined : ctx.actor?.id);
      ctx.body = await readBody(request, path.startsWith('auth/') ? 8 * 1024 : undefined);
      ctx.requestId = id(ctx.body.requestId, 'requestId');
    }
    const prior = ctx.actor?.id;
    if (spec.prepare) ctx.prepared = await spec.prepare(ctx);
    const result = await transaction(async (tx) => {
      await readIdentity(tx, ctx, spec.exclusive);
      authorize(ctx, spec.access);
      if (spec.write && prior !== ctx.actor?.id)
        reject('SESSION_CHANGED', '账号状态已变化，请刷新后再试。', 401);
      ctx.now = new Date();
      const run = () => spec.run(tx, ctx);
      if (!spec.write || spec.receipt === false) return run();
      return once(tx, path + ':' + (ctx.actor?.id ?? 'anonymous'), ctx.requestId, ctx.body, run);
    });
    if (result instanceof AccountError) throw result;
    const data = spec.afterCommit ? await spec.afterCommit(result) : result;
    return Response.json({ ok: true, data }, { headers: ctx.headers });
  } catch (error) {
    return failure(error);
  }
}

export async function handle(request: Request, context: { params: Promise<{ command: string[] }> }) {
  const { command } = await context.params;
  if (command.some((part) => !/^[a-z][a-z0-9-]{0,54}$/.test(part)))
    return failure(new AccountError('NOT_FOUND', '接口不存在。', 404));
  return dispatch(request, command.join('/'));
}
