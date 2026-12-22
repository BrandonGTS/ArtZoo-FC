import { apiRead, errorDetail } from '../client';
import { mediaVariant } from '../media-client';
import { mountWishBoard } from './wish-board-controller';
import { PaperSource, type PaperTurn } from './wish-papers-data';
import { wishChanged, type Wish, type WishCard } from './wish-session';

export type PaperViewState = {
  count: number;
  loading: boolean;
  page: number;
  more: boolean;
  error?: string;
};

function thumbnail(wish: Wish) {
  const card: WishCard & { body?: string } = { ...wish };
  delete card.body;
  if (card.coverUrl) card.coverUrl = mediaVariant(card.coverUrl, 'thumbnail');
  return card;
}

export function mountPapers(
  root: HTMLDivElement,
  options: {
    overlay: HTMLDivElement | null;
    memberId?: string;
    onCancel(): void;
    showDetail(wish: WishCard | null, previousId?: string): void;
    update(state: PaperViewState): void;
  }
) {
  const source = new PaperSource(apiRead, options.memberId);
  const events = new AbortController();
  let retryMode: PaperTurn = 'refresh';
  const board = mountWishBoard(root, {
    ...options,
    onShuffle: () => void load('shuffle')
  });
  function status(loading: boolean, error?: string) {
    options.update({ count: source.items.length, page: source.page, more: !!source.next, loading, error });
  }
  async function load(mode: PaperTurn) {
    if (events.signal.aborted || (options.memberId && root.parentElement?.hidden && !source.items.length))
      return;
    status(true);
    try {
      const result = await source.load(mode, board.shown());
      if (!result || events.signal.aborted) return;
      board.syncCards(source.items, mode === 'shuffle', result.reset);
      status(false);
    } catch (error) {
      if (events.signal.aborted) return;
      const { code, message } = errorDetail(error);
      retryMode = mode;
      if (
        ['UNAUTHENTICATED', 'ACCOUNT_DISABLED', 'FORBIDDEN', 'SESSION_CHANGED', 'NOT_FOUND'].includes(code)
      ) {
        source.clear();
        board.syncCards([]);
        retryMode = 'refresh';
      }
      status(false, message);
    }
  }

  const refresh = () => void load('refresh');
  const { signal } = events;
  window.addEventListener(wishChanged, refresh, { signal });
  window.addEventListener('online', refresh, { signal });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState === 'visible') refresh();
    },
    { signal }
  );
  return {
    ...board,
    refresh,
    retry: () => void load(retryMode),
    page: (page: number) => void load(page),
    change(id: string, wish: Wish | null) {
      if (!source.change(id, wish && thumbnail(wish))) return;
      board.syncCards(source.items);
      status(false);
      if (!wish && (!source.items.length || options.memberId)) refresh();
    },
    async publish(wish: Wish) {
      const card = thumbnail(wish);
      source.publish(card, board.shown());
      status(false);
      if (await board.publishWish(card, source.items)) options.onCancel();
      else if (!signal.aborted) board.syncCards(source.items, true);
    },
    dispose() {
      events.abort();
      source.clear();
      board.dispose();
    }
  };
}
