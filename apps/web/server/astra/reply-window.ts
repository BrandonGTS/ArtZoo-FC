import { isMemberId } from '@artzoo/domain';
import { missing, reject } from './contract';

export type SequenceBound = { lt?: bigint; gt?: bigint };
export async function replyWindow(
  query: URLSearchParams,
  find: (id: string) => Promise<{ seq: bigint } | null>,
  count: (bound?: SequenceBound) => Promise<number>,
  size = 24
) {
  const choices = ['locate', 'before', 'after'].flatMap((key) =>
    query.getAll(key).map((value) => ({ key, value }))
  );
  if (choices.length > 1) reject('VALIDATION_ERROR', '一次只能指定一个回复位置。');
  const cursor = choices[0];
  const anchor = cursor && isMemberId(cursor.value) ? await find(cursor.value) : null;
  const before = cursor?.key === 'before';
  const after = cursor?.key === 'after';
  if (cursor && !anchor && (before || after)) missing();
  const total = await count();
  const position = anchor ? await count({ lt: anchor.seq }) : 0;
  const skip =
    anchor && !before && !after ? Math.min(Math.floor(position / size) * size, Math.max(total - size, 0)) : 0;
  return {
    where: anchor && (before || after) ? { seq: before ? { lt: anchor.seq } : { gt: anchor.seq } } : {},
    options: { skip, take: size, orderBy: { seq: before ? ('desc' as const) : ('asc' as const) } },
    page<T>(items: T[]) {
      const earlier = before ? position - items.length : after ? position + 1 : skip;
      return {
        items: before ? items.reverse() : items,
        total,
        earlier,
        later: total - earlier - items.length,
        missing: !!cursor && !anchor
      };
    }
  };
}
