import { apiRead } from './client';

type PageReader<T> = (path: string, signal?: AbortSignal) => Promise<T[]>;

// Endpoints return a stable descending order. Never present a partial result as a complete list.
export async function readPages<T extends { id: string }>(
  path: string,
  signal?: AbortSignal,
  read: PageReader<T> = apiRead
): Promise<T[]> {
  const limit = 100;
  const [endpoint, query] = path.split('?');
  const params = new URLSearchParams(query);
  params.set('limit', String(limit));
  const rows: T[] = [];
  const seen = new Set<string>();
  for (;;) {
    signal?.throwIfAborted();
    const page = await read(endpoint + '?' + params.toString(), signal);
    signal?.throwIfAborted();
    if (!Array.isArray(page) || page.length > limit) throw new Error('分页响应无效。');
    for (const row of page) {
      if (!row?.id || seen.has(row.id)) throw new Error('列表已变化，请刷新后重试。');
      seen.add(row.id);
      rows.push(row);
    }
    if (page.length < limit) return rows;
    params.set('cursor', page[page.length - 1]!.id);
  }
}
