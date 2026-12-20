import type { Tx } from '@artzoo/db/astra';
import { AccountError, type AdminRole, type Membership } from '@artzoo/domain';

export type Input = Record<string, unknown>;
export type Actor = {
  id: string;
  name: string;
  role: AdminRole;
  membership: Membership;
  version: number;
};
export type Context = {
  actor: Actor | null;
  interruption?: 'expired' | 'disabled';
  secure: boolean;
  credential: string | null;
  source: string;
  query: URLSearchParams;
  body: Input;
  requestId: string;
  now: Date;
  // An internal caller may supply the business clock. Never populated from a request.
  clock?: () => Date;
  headers: Headers;
  prepared?: unknown;
};
export type Access = 'public' | 'user' | 'member' | 'admin' | 'owner';
export type Action = (tx: Tx, ctx: Context) => Promise<unknown>;
export type Endpoint = {
  access: Access;
  write?: boolean;
  // Authentication operations with secrets supply their own single-use protections.
  receipt?: false;
  exclusive?: boolean;
  prepare?(ctx: Context): Promise<unknown>;
  // Called only after the database has durably reserved the operation.
  afterCommit?(value: unknown): Promise<unknown>;
  run: Action;
};
export type Registry = Record<string, Endpoint>;

export function reject(code: string, message: string, status = 400, field?: string): never {
  throw new AccountError(code, message, status, field ? { [field]: message } : undefined);
}
export function forbidden(): never {
  return reject('FORBIDDEN', '当前账号没有权限执行此操作。', 403);
}
export function missing(): never {
  return reject('NOT_FOUND', '内容不存在或暂时无法查看。', 404);
}
export function conflict(message = '内容已经更新，请刷新后重试。'): never {
  return reject('CONFLICT', message, 409);
}
export function assertVersion(input: unknown, version: number) {
  if (input !== version) conflict();
}
export function signed(ctx: Pick<Context, 'actor'>): Actor {
  return ctx.actor ?? reject('UNAUTHENTICATED', '请先登录。', 401);
}
export function authorize(ctx: Pick<Context, 'actor'>, access: Access) {
  if (access === 'public') return;
  const user = signed(ctx);
  if (access === 'owner' && user.role !== 'SUPER_ADMIN') forbidden();
  if (access === 'admin' && user.role !== 'ADMIN' && user.role !== 'SUPER_ADMIN') forbidden();
  if (access === 'member' && user.membership !== 'MEMBER') forbidden();
}
export function id(value: unknown, field = 'id'): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value))
    reject('VALIDATION_ERROR', '编号无效。', 400, field);
  return value.toLowerCase();
}
export function text(value: unknown, field: string, max: number, min = 1) {
  if (typeof value !== 'string' || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value))
    reject('VALIDATION_ERROR', '请检查输入内容。', 400, field);
  const result = value.trim();
  const size = Array.from(result).length;
  if (size < min || size > max)
    reject('VALIDATION_ERROR', '请输入 ' + min + ' 至 ' + max + ' 个字符。', 400, field);
  return result;
}
export function choice<T extends string>(value: unknown, values: readonly T[], field: string): T {
  const found = values.find((item) => item === value);
  return found ?? reject('VALIDATION_ERROR', '请检查所选内容。', 400, field);
}
export function integer(value: unknown, field: string, min: number, max: number) {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max)
    reject('VALIDATION_ERROR', '请输入有效整数。', 400, field);
  return value;
}
export function page(query: URLSearchParams) {
  const cursor = query.get('cursor');
  const size = integer(Number(query.get('limit') ?? 20), 'limit', 1, 100);
  return { take: size + 1, ...(cursor !== null ? { cursor: { id: id(cursor, 'cursor') }, skip: 1 } : {}) };
}
export function paged<T extends { id: string }>(rows: T[], take: number) {
  const items = rows.slice(0, take - 1);
  return { items, next: rows.length >= take ? (items.at(-1)?.id ?? null) : null };
}
