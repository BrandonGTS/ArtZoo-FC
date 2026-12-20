import type { DirectoryMember } from './directory';

export type MemberPage = {
  people: DirectoryMember[];
  total: number;
  totalPages: number;
  current: number;
};
export const allMembers = { membership: '全部成员', query: '', page: 1 };
type Filter = typeof allMembers;

export function changeFilter(filter: Filter, change: { membership: string } | { query: string }) {
  return { ...filter, ...change, page: 1 };
}

// Suppress the previous request as soon as typing starts, before the debounce elapses.
export function pageRequest({ query, membership, page }: Filter, applied: string) {
  const q = query.trim();
  if (q !== applied) return null;
  return 'members/page?' + new URLSearchParams({ q, membership, page: String(page) });
}

export function rememberCard(fields: Map<string, unknown>, screen: HTMLElement, id: string) {
  fields.set('memberCard', id);
  fields.set('memberTop', screen.scrollTop);
}

// The shared list scroll restoration runs before the async page has a height.
export function restoreCard(fields: Map<string, unknown>, root: HTMLElement, screen: HTMLElement) {
  const id = fields.get('memberCard');
  if (typeof id !== 'string') return;
  const top = fields.get('memberTop');
  fields.delete('memberCard');
  fields.delete('memberTop');
  const { activeElement, body } = root.ownerDocument;
  if (activeElement && activeElement !== body && activeElement !== screen) return;
  const card = Array.from(root.querySelectorAll<HTMLElement>('[data-home-card-link]')).find(
    (link) => link.dataset.homeCardLink === id
  );
  if (!card) {
    root.querySelector<HTMLElement>('h1')?.focus();
    return;
  }
  if (typeof top === 'number') screen.scrollTo({ top, behavior: 'instant' });
  card.focus({ preventScroll: true });
  const bounds = screen.getBoundingClientRect(),
    rect = card.getBoundingClientRect();
  if (rect.bottom <= bounds.top || rect.top >= bounds.bottom)
    card.scrollIntoView({ block: 'nearest', behavior: 'instant' });
}
