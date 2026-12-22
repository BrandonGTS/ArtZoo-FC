import type { Tx } from '@artzoo/db/astra';
import { choice, forbidden, id, reject, text, type Actor, type Input } from './contract';
import { imageId, imageUrl } from './media/references';

export function pictures(value: unknown, max = 10) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > max)
    reject('VALIDATION_ERROR', '最多选择 ' + max + ' 张图片。', 400, 'images');
  const urls = value.map((item) => imageUrl(imageId(item)));
  if (new Set(urls).size !== urls.length)
    reject('VALIDATION_ERROR', '同一张图片不能重复添加。', 400, 'images');
  return urls;
}

export function contribution(input: Input, limit: number) {
  const images = pictures(input.images);
  const body = text(input.body ?? '', 'body', limit, 0);
  if (!images.length && !body) reject('VALIDATION_ERROR', '请填写内容或添加图片。', 400, 'body');
  return { body, images };
}

// An account can change names between selection and submission. Never resolve a
// typed prefix or a now-ambiguous label to a different character.
export function hasMention(body: string, label: string) {
  const token = '@' + label;
  for (let i = body.indexOf(token); i >= 0; i = body.indexOf(token, i + 1)) {
    const end = i + token.length;
    if (end === body.length || /^[\s、，。！？；：,.;:!?…~～“”"'）)»】]/u.test(body.slice(end))) return true;
  }
  return false;
}

export async function mentioned(tx: Tx, body: string, value: unknown) {
  if (value === undefined) return [];
  if (!Array.isArray(value)) reject('VALIDATION_ERROR', '请选择要提醒的成员。', 400, 'mentions');
  const ids = [...new Set(value.map((v) => id(v, 'mentions')))];
  if (ids.length > 20) reject('VALIDATION_ERROR', '一次最多提醒 20 位成员。', 400, 'mentions');
  if (!ids.length || !body.includes('@')) return [];
  const people = await tx.account.findMany({
    where: { id: { in: ids }, disabledAt: null },
    select: { id: true, name: true, world: true }
  });
  const counts = await tx.account.groupBy({
    by: ['name'],
    where: { name: { in: people.map((p) => p.name) }, disabledAt: null },
    _count: { _all: true }
  });
  const duplicates = new Set(counts.filter((p) => p._count._all > 1).map((p) => p.name));
  return people
    .filter((p) => hasMention(body, duplicates.has(p.name) ? p.name + '（' + p.world + '）' : p.name))
    .map((p) => p.id);
}

export function removal(
  actor: Actor,
  authorId: string,
  input: Input,
  options: { ownerOnly?: boolean; max?: number; allowAuthor?: boolean } = {}
) {
  const intent = choice(input.intent, ['delete', 'moderate'] as const, 'intent');
  const own = actor.id === authorId;
  if (intent === 'delete') {
    if (!own || options.allowAuthor === false) forbidden();
    return { intent, reason: '作者删除' };
  }
  if (own || !(actor.role === 'SUPER_ADMIN' || (actor.role === 'ADMIN' && !options.ownerOnly))) forbidden();
  const reason = text(input.reason, 'reason', options.max ?? 1000);
  if (/[\u0080-\u009f\u202a-\u202e\u2066-\u2069]/u.test(reason))
    reject('VALIDATION_ERROR', '请移除特殊控制字符。', 400, 'reason');
  return { intent, reason };
}

// Parents necessarily predate descendants. A forward scan avoids unbounded
// recursion and never follows ids into another thread.
export function replyBranch(live: { id: string; parentId: string | null }[], replyId?: string) {
  const removed = new Set<string>();
  for (const r of live)
    if (!replyId || r.id === replyId || (r.parentId && removed.has(r.parentId))) removed.add(r.id);
  return [...removed];
}
