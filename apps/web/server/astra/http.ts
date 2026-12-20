import { transaction } from '@artzoo/db/astra';
import { AccountError } from '@artzoo/domain';
import { logUnexpectedHttpError } from '../http-error-log';
import { resolveRequestSource } from '../auth/request-source';
import { securityPolicy } from '../auth/security';
import { authorize, id, missing, reject, type Context, type Input, type Registry } from './contract';
import { declaredBytes, readBytes } from './request-body';
import { beginParsing, once, writeLimit } from './service';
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
  try {
    if (error instanceof AccountError) return errorResponse(error);
    const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
    if (typeof code === 'string' && ['P2002', 'P2003', 'P2025', 'P2034'].includes(code)) {
      return errorResponse(new AccountError('CONFLICT', '记录已变化，请刷新后重试。', 409));
    }
  } catch {
    // A failing getter or an unexpected thrown value must not bypass the safe response.
  }
  logUnexpectedHttpError(error, 'astra/http');
  return errorResponse(new AccountError('SERVICE_UNAVAILABLE', '服务暂时不可用，请稍后重试。', 503));
}

function errorResponse(known: AccountError) {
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
    secure,
    credential: /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null,
    source: resolveRequestSource(request),
    query: new URL(request.url).searchParams,
    body: {},
    now: new Date(),
    requestId: '',
    headers: new Headers(responseHeaders)
  };
}

// The cookie is the only source of identity. Page and draft identifiers can
// only narrow access, including when a cached receipt would skip the handler.
function assertPageViewer(request: Request, ctx: Context) {
  const actor = ctx.actor?.id ?? 'anonymous';
  const shown = request.headers.get('x-astra-viewer');
  if (
    (shown !== null && shown !== actor) ||
    ctx.query.getAll('expectedViewer').some((value) => value !== actor) ||
    (Object.hasOwn(ctx.body, 'expectedViewer') && ctx.body.expectedViewer !== actor)
  )
    reject('SESSION_CHANGED', '账号已切换，请重新打开页面。', 409);
}

export async function dispatch(request: Request, path: string, registry: Registry = endpoints) {
  try {
    const spec = Object.hasOwn(registry, path) ? registry[path] : undefined;
    if (!spec) missing();
    if (request.method !== (spec.write ? 'POST' : 'GET')) reject('METHOD_NOT_ALLOWED', '请求方法无效。', 405);
    if (spec.write) validateOrigin(request);
    const ctx = newContext(request);
    if (spec.write) {
      const max = path.startsWith('auth/') ? 8 * 1024 : 96 * 1024;
      // Booking has a separate account quota charged once per accepted request.
      const booking = path === 'activities/register' || path === 'activities/move';
      await transaction(async (tx) => {
        await readIdentity(tx, ctx);
        authorize(ctx, spec.access);
        assertPageViewer(request, ctx);
        declaredBytes(request, max);
        await beginParsing(tx, ctx.source, ctx.actor?.id, booking);
      });
      ctx.body = await readBody(request, max);
      assertPageViewer(request, ctx);
      ctx.requestId = id(ctx.body.requestId, 'requestId');
      await writeLimit(ctx.source, booking ? undefined : ctx.actor?.id);
    }
    const prior = ctx.actor?.id;
    if (spec.prepare) ctx.prepared = await spec.prepare(ctx);
    const result = await transaction(async (tx) => {
      await readIdentity(tx, ctx, spec.exclusive);
      authorize(ctx, spec.access);
      if (spec.write && prior !== ctx.actor?.id)
        reject('SESSION_CHANGED', '账号状态已变化，请刷新后再试。', 401);
      assertPageViewer(request, ctx);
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
