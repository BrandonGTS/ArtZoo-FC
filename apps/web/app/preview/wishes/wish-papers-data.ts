import type { WishCard } from './wish-session';
import { nextPaperStack } from './scatter-papers.js';

type Batch = { items: WishCard[]; next: string | null; total: number };
type Read = <T>(path: string, signal: AbortSignal) => Promise<T>;
export type PaperTurn = 'refresh' | 'shuffle' | number;
const size = 20;

export class PaperSource {
  items: WishCard[] = [];
  page = 1;
  next: string | null = null;
  private cursors = [''];
  private pending?: AbortController;
  private loaded = false;
  // Publishing before any title is readable must not discard the covered bottom sheet.
  private displaced: string[] = [];
  private read: Read;
  private authorId?: string;

  constructor(read: Read, authorId?: string) {
    this.read = read;
    this.authorId = authorId;
  }

  cancel() {
    this.pending?.abort();
    this.pending = undefined;
  }

  clear() {
    this.cancel();
    this.items = [];
    this.next = null;
    this.page = 1;
    this.cursors = [''];
    this.displaced = [];
    this.loaded = false;
  }

  private batch(signal: AbortSignal, cursor = '', limit = size) {
    const params = new URLSearchParams({ limit: String(limit) });
    if (this.authorId) params.set('authorId', this.authorId);
    if (cursor) params.set('cursor', cursor);
    return this.read<Batch>('wishes?' + params, signal);
  }

  private async turn(signal: AbortSignal, shown: Set<string>, shuffle: boolean) {
    if (!this.items.length && !this.displaced.length && !this.next)
      return { ...(await this.batch(signal)), reset: true, displaced: [] };

    const ids = this.items.map((item) => item.id);
    const displaced = [...this.displaced];
    if (shuffle || !ids.length) ids.push(...displaced.splice(0, size));
    const list = ids.length
      ? (await this.read<Pick<Batch, 'items'>>('wishes/cards?ids=' + ids.join(','), signal)).items
      : [];
    signal.throwIfAborted();
    const byId = new Map(list.map((card) => [card.id, card]));
    const held = ids.flatMap((id) => byId.get(id) ?? []);
    const free = size - held.filter((card) => !shown.has(card.id)).length;
    let next = this.next;
    if ((shuffle || !held.length) && free > 0 && next) {
      const more = await this.batch(signal, next, free);
      held.push(...more.items.filter((card) => !byId.has(card.id)));
      next = more.next;
    }

    // A short last batch stays on top until its titles are actually readable.
    // Wrap only after that, using a fresh head to pick up intervening posts.
    if (!next && !displaced.length && (!held.length || (shuffle && held.every((card) => shown.has(card.id)))))
      return { ...(await this.batch(signal)), reset: true, displaced: [] };

    const ranked = shuffle ? nextPaperStack(held, new Set(shown), held.length) : held;
    const waiting = ranked
      .slice(size)
      .filter((card) => !shown.has(card.id))
      .map((card) => card.id);
    return { items: ranked.slice(0, size), next, reset: false, displaced: waiting.concat(displaced) };
  }

  async load(mode: PaperTurn, shown = new Set<string>()) {
    this.cancel();
    this.pending = new AbortController();
    const { signal } = this.pending;
    try {
      if (this.authorId) {
        let page = typeof mode === 'number' ? mode : this.page;
        if (!this.cursors[page - 1] && page !== 1) return;
        let result = await this.batch(signal, this.cursors[page - 1]);
        if (!result.items.length && page > 1 && !signal.aborted) {
          page = 1;
          result = await this.batch(signal);
        }
        if (signal.aborted) return;
        this.items = result.items.filter((card) => card.authorId === this.authorId);
        this.page = page;
        this.next = result.next;
        this.cursors.length = page;
        if (result.next) this.cursors.push(result.next);
        return { reset: true };
      }
      const result = await this.turn(signal, shown, mode === 'shuffle');
      if (signal.aborted) return;
      this.loaded = true;
      this.items = result.items;
      this.next = result.next;
      this.displaced = result.displaced;
      return { reset: result.reset };
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }

  change(id: string, next: WishCard | null) {
    const index = this.items.findIndex((item) => item.id === id);
    if (index < 0 || (next && (next.id !== id || (this.authorId && next.authorId !== this.authorId))))
      return false;
    this.cancel();
    if (next) this.items[index] = next;
    else this.items.splice(index, 1);
    return true;
  }

  publish(card: WishCard, shown: Set<string>) {
    this.cancel();
    // A direct /new visit can publish before the first page has arrived.
    if (!this.loaded && !this.next) this.next = card.id;
    this.items = this.items.filter((item) => item.id !== card.id);
    if (this.items.length === size) {
      const index = this.items.findIndex((item) => shown.has(item.id));
      if (index < 0) this.displaced.unshift(this.items.pop()!.id);
      else this.items.splice(index, 1);
    }
    this.items.unshift(card);
  }
}
