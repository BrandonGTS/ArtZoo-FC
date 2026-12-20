import { scatterPapers, layoutPapers, liftPaper } from './scatter-papers';
import { animatePaperFlight } from './paper-flight';
const angles = [-3, 2.4, -1.6, 3.8, -2.1, 1.2, 3.1, -3.6, 1.8, -2.7, 2.9, -1.3];
const sizes = { s: 'small', m: 'regular', l: 'large' };

export function mountWishBoard(root, { showDetail, overlay, onCancel, onShuffle }) {
  const q = (selector) => root.querySelector(selector);
  const board = q('[data-board]'),
    papers = q('[data-papers]');
  const isProfile = Boolean(overlay);
  const detailHost = overlay ?? board;
  const detail = detailHost.querySelector('[data-detail]'),
    detailLayer = detailHost.querySelector('[data-detail-layer]'),
    detailPane = detailHost.querySelector('[data-detail-scroll]'),
    detailRail = detailHost.querySelector('[data-detail-rail]');
  const flight = detailHost.querySelector('[data-flight]'),
    editorLayer = q('[data-compose-layer]'),
    compose = q('[data-compose]'),
    actions = q('[data-board-actions]'),
    shuffle = q('[data-shuffle]');
  let editor;
  const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
  const listeners = new AbortController();
  const on = (node, type, handler, options = {}) =>
    node.addEventListener(type, handler, { ...options, signal: listeners.signal });
  let selected = null,
    composePhase = null,
    editorAnimation = null,
    changingDetail = false,
    returnFocus = compose;
  let wishes = [],
    closeAfterFlight = false;
  function paintCard(card, wish) {
    card.dataset.surface = wish.surface;
    card.dataset.paper = sizes[wish.size];
    const picture = card.querySelector('[data-note-picture]');
    picture.hidden = !wish.coverUrl;
    if (!wish.coverUrl) picture.replaceChildren();
    else if (picture.firstElementChild?.getAttribute('src') !== wish.coverUrl) {
      const image = new Image();
      image.alt = '';
      image.decoding = 'async';
      if (isProfile) image.loading = 'lazy';
      image.src = wish.coverUrl;
      picture.replaceChildren(image);
    }
    const category = card.querySelector('[data-note-category]');
    category.hidden = !isProfile && Boolean(wish.coverUrl);
    category.textContent = wish.category;
    card.querySelector('[data-note-title]').textContent = wish.title;
    if (isProfile) {
      card.querySelector('[data-note-time]').textContent = wish.time;
      card.querySelector('[data-note-hook]').hidden = true;
    } else card.querySelector('[data-note-author]').textContent = wish.author;
    card.querySelector('[data-note-interest]').hidden = !wish.interested;
    const count = wish.count + ' 人感兴趣';
    card.querySelector('[data-note-count]').textContent = count;
    const label = [wish.title, wish.author, wish.time, count, wish.interested && '已感兴趣']
      .filter(Boolean)
      .join('，');
    card.querySelector('[data-open]').setAttribute('aria-label', label);
  }

  function createCard(wish, layer) {
    const card = q('[data-models]').firstElementChild.cloneNode(true);
    card.dataset.wish = wish.id;
    card.dataset.tint = String((layer - 1) % 3);
    card.style.setProperty('--wb-paper-layer', layer);
    card.style.setProperty('--wb-rest-angle', angles[(layer - 1) % angles.length] + 'deg');
    paintCard(card, wish);
    return card;
  }

  function openComposer() {
    if (!compose || compose.disabled || selected || composePhase) return;
    // Each account has a separate draft and a freshly mounted editor.
    editor = q('[data-editor]');
    const wishForm = q('[data-wish-form]');
    finishDrag(false);
    composePhase = 'writing';
    papers.inert = true;

    actions.inert = true;
    compose.setAttribute('aria-expanded', 'true');
    editorLayer.hidden = false;
    editor.scrollIntoView({ block: 'nearest' });
    if (!motionPreference.matches) {
      const stack = compose.getBoundingClientRect();
      const sheet = editor.getBoundingClientRect();
      const dx = stack.left + stack.width / 2 - (sheet.left + sheet.width / 2);
      const dy = stack.top + stack.height / 2 - (sheet.top + sheet.height / 2);
      editorAnimation = editor.animate(
        [
          {
            transform: `translate(${dx}px, ${dy}px) rotate(-4deg) scale(${stack.width / sheet.width}, ${stack.height / sheet.height})`,
            opacity: 0
          },
          { transform: 'none', opacity: 1 }
        ],
        { duration: 460, easing: 'cubic-bezier(.21,.67,.33,1)', fill: 'both' }
      );
    }
    wishForm.elements.namedItem('title').focus({ preventScroll: true });
  }

  function finishComposer(focus) {
    editorLayer.hidden = true;
    editorAnimation?.cancel();
    editorAnimation = null;
    editor.inert = false;
    editor.style.removeProperty('visibility');
    composePhase = null;
    papers.inert = false;

    actions.inert = false;
    compose.setAttribute('aria-expanded', 'false');
    layoutPapers(papers, actions);
    focus?.focus({ preventScroll: true });
  }

  async function cancelComposer() {
    if (composePhase !== 'writing') return;
    composePhase = 'closing';
    editor.inert = true;
    if (editorAnimation && !motionPreference.matches) {
      editorAnimation.reverse();
      await editorAnimation.finished.catch(() => {});
    }
    if (!listeners.signal.aborted) {
      finishComposer(compose);
      onCancel();
    }
  }

  function animateDetail(card, paperColor, direction) {
    // The profile's portal must resolve card container queries at the original column width.
    if (isProfile) flight.style.inlineSize = papers.getBoundingClientRect().width + 'px';
    return animatePaperFlight(detailHost, card, paperColor, direction, detail).catch(() => {});
  }

  async function openDetail(wish, card) {
    closeAfterFlight = false;
    selected = wish;
    showDetail(wish);
    detail.dataset.surface = card.dataset.surface;
    const paperColor = getComputedStyle(card).getPropertyValue('--wb-note');
    detail.style.setProperty('--wb-detail-paper', paperColor);
    if (!motionPreference.matches) {
      changingDetail = true;
      detail.style.visibility = 'hidden';
      detail.inert = true;
    }
    papers.inert = true;

    if (actions) actions.inert = true;
    detailLayer.hidden = false;
    detail.scrollIntoView({ block: 'nearest' });
    detailPane.scrollTop = 0;
    syncDetailRail();

    if (changingDetail) {
      await animateDetail(card, paperColor, 'normal');
      if (listeners.signal.aborted || selected !== wish) return;
      clearPaperFlight();
      delete card.dataset.extracting;
      delete detailHost.dataset.paperMotion;
      detail.inert = false;
      changingDetail = false;
    }

    card.dataset.removed = '';
    detail.style.removeProperty('visibility');
    if (closeAfterFlight) return closeDetail();
    (detail.querySelector('[data-back]') ?? detail).focus({ preventScroll: true });
  }

  async function closeDetail() {
    if (!selected) return;
    if (changingDetail) {
      closeAfterFlight = true;
      return;
    }
    const wish = selected;
    const card = papers.querySelector('[data-wish="' + CSS.escape(wish.id) + '"]');
    if (card && !motionPreference.matches) {
      changingDetail = true;
      detail.inert = true;
      const paperColor = detail.style.getPropertyValue('--wb-detail-paper');
      await animateDetail(card, paperColor, 'reverse');
      if (listeners.signal.aborted || selected !== wish) return;
    }
    finishDetail(card);
  }

  function finishDetail(card) {
    if (card) {
      delete card.dataset.removed;
      delete card.dataset.extracting;
    }
    clearPaperFlight();
    delete detailHost.dataset.paperMotion;
    const id = selected.id;
    selected = null;
    changingDetail = false;
    detailLayer.hidden = true;
    showDetail(null, id);
    syncDetailRail();
    detail.inert = false;
    detail.style.removeProperty('visibility');
    papers.inert = false;
    if (actions) {
      actions.inert = false;
      layoutPapers(papers, actions);
    }
    if (
      document.activeElement?.closest('.ant-modal-wrap') &&
      !detailHost.closest('.ant-modal-wrap')?.contains(document.activeElement)
    )
      return;
    const focus = returnFocus?.isConnected ? returnFocus : papers.querySelector('[data-open]:enabled');
    (focus && !focus.disabled ? focus : shuffle && !shuffle.disabled ? shuffle : board).focus({
      preventScroll: true
    });
  }

  function clearPaperFlight() {
    flight.replaceChildren();
    flight.hidden = true;
  }

  function syncDetailRail() {
    const range = detailPane.scrollHeight - detailPane.clientHeight;

    detailRail.hidden = detailLayer.hidden || range <= 0;
    if (detailRail.hidden) return;
    detailRail.firstElementChild.style.height = detailRail.clientHeight + range + 'px';
    detailRail.scrollTop = detailPane.scrollTop;
  }

  on(
    detailPane,
    'scroll',
    () => {
      if (!detailRail.hidden && Math.abs(detailRail.scrollTop - detailPane.scrollTop) > 0.5) {
        detailRail.scrollTop = detailPane.scrollTop;
      }
    },
    { passive: true }
  );
  on(
    detailRail,
    'scroll',
    () => {
      if (!detailRail.hidden && Math.abs(detailPane.scrollTop - detailRail.scrollTop) > 0.5) {
        detailPane.scrollTop = detailRail.scrollTop;
      }
    },
    { passive: true }
  );
  const observeDetail = new ResizeObserver(syncDetailRail);
  observeDetail.observe(detailPane);
  observeDetail.observe(detailPane.firstElementChild);

  function retire(card) {
    observeLayout.unobserve(card);
    card.remove();
  }
  let drag = null;
  let draggedButton = null;

  function finishDrag(commit) {
    if (!drag) return;
    const { button, pointerId, paper } = drag;
    drag = null;
    if (button.hasPointerCapture(pointerId)) button.releasePointerCapture(pointerId);
    if (paper) {
      draggedButton = button;
      paper.finish(commit);
    }
  }

  on(papers, 'pointerdown', (event) => {
    finishDrag(false);
    if (!actions || !event.isPrimary) return;
    draggedButton = null;
    const button = event.target.closest('[data-open]:enabled');
    if (!button || event.button !== 0 || papers.inert) return;
    const card = button.closest('[data-wish]');
    const { pointerId, clientX, clientY, pointerType } = event;
    button.setPointerCapture(pointerId);
    drag = { button, card, pointerId, clientX, clientY, pointerType, startedAt: event.timeStamp };
  });
  on(papers, 'pointermove', (event) => {
    if (event.pointerId !== drag?.pointerId) return;
    const dx = event.clientX - drag.clientX;
    const dy = event.clientY - drag.clientY;
    if (!drag.paper) {
      if (Math.hypot(dx, dy) < 6) return;
      if (drag.pointerType === 'touch' && event.timeStamp - drag.startedAt < 100) {
        finishDrag(false);
        return;
      }
      drag.paper = liftPaper(papers, actions, drag.card);
    }
    drag.paper.move(dx, dy);
  });
  // Reserve vertical swipes for scrolling until a long press picks up the paper.
  on(
    papers,
    'touchmove',
    (event) => {
      if (drag?.paper && event.cancelable) event.preventDefault();
    },
    { passive: false }
  );
  on(papers, 'contextmenu', (event) => {
    if (drag?.pointerType === 'touch') event.preventDefault();
  });
  on(papers, 'pointerup', (event) => {
    if (event.pointerId !== drag?.pointerId) return;
    drag.paper?.move(event.clientX - drag.clientX, event.clientY - drag.clientY);
    finishDrag(true);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    on(papers, type, (event) => {
      if (event.pointerId === drag?.pointerId) finishDrag(false);
    });
  }
  on(window, 'blur', () => finishDrag(false));
  on(window, 'keydown', (event) => {
    if (event.key !== 'Escape') return;
    finishDrag(false);
    // The card becomes inert while it is moving. During those few frames
    // the document can own focus instead of the back button.
    if (
      changingDetail &&
      selected &&
      !event.defaultPrevented &&
      !event.isComposing &&
      (event.target === root.ownerDocument.body || event.target === returnFocus) &&
      !root.ownerDocument.querySelector('.ant-select-open') &&
      !papers.dataset.covered &&
      (detailHost.closest('.ant-modal-wrap') ||
        !root.ownerDocument.querySelector('.ant-modal-wrap:not([style*="display: none"])'))
    ) {
      event.preventDefault();
      closeAfterFlight = true;
    }
  });

  const observeLayout = new ResizeObserver(() => {
    finishDrag(false);
    layoutPapers(papers, actions);
  });
  if (actions) {
    observeLayout.observe(papers);
    observeLayout.observe(actions);
    on(shuffle, 'click', () => {
      if (selected || composePhase || shuffle.getAttribute('aria-disabled') === 'true') return;
      finishDrag(false);
      onShuffle();
    });
  }
  on(motionPreference, 'change', (event) => {
    if (!event.matches) return;
    editorAnimation?.cancel();
    editorAnimation = null;
  });
  const announce = (text) => {
    q('[role="status"][data-status]').textContent = text;
  };
  on(root, 'click', (event) => {
    if (changingDetail) return;
    const open = event.target.closest('[data-open]');
    // Ignore the click synthesized after a drag, but keep keyboard activation.
    if (open && event.detail > 0 && open === draggedButton) return;
    if (open && !open.disabled && !selected && !composePhase) {
      finishDrag(false);
      const card = open.closest('[data-wish]');
      if (card?.parentElement !== papers) return;
      returnFocus = open;
      void openDetail(
        wishes.find((w) => w.id === card.dataset.wish),
        card
      );
    }
  });
  on(detailLayer, 'click', (event) => {
    if (event.target === detailLayer) void closeDetail();
  });
  on(detailHost, 'keydown', (event) => {
    const sheet = selected ? detail : composePhase === 'writing' ? editor : null;
    if (
      !sheet?.contains(event.target) ||
      event.defaultPrevented ||
      event.isComposing ||
      root.ownerDocument.querySelector('.ant-select-open') ||
      (!detailHost.closest('.ant-modal-wrap') &&
        root.ownerDocument.querySelector('.ant-modal-wrap:not([style*="display: none"])'))
    )
      return;
    if (event.target.closest('[role="menu"]')) return;
    // An embedded wish owns its focus loop and Escape, even inside a profile dialog.
    if (event.key === 'Escape' || event.key === 'Tab') event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      if (selected) void closeDetail();
      else void cancelComposer();
    }
    if (event.key !== 'Tab') return;
    const controls = [
      ...sheet.querySelectorAll(
        'a[href],button:enabled,input:enabled,textarea:enabled,select:enabled,[contenteditable=true],[tabindex="0"]'
      )
    ].filter((el) => el.tabIndex >= 0 && el.getClientRects().length && !el.closest('[inert]'));
    const first = controls[0],
      last = controls.at(-1);
    if (event.shiftKey && event.target === first) {
      event.preventDefault();
      last.focus();
    }
    if (!event.shiftKey && event.target === last) {
      event.preventDefault();
      first.focus();
    }
  });
  // A card can be animated only after the server supplies its permanent id.
  async function publishWish(wish, next) {
    if (!wish?.id || compose.disabled || composePhase !== 'writing') return false;
    composePhase = 'posting';
    editorAnimation?.cancel();
    editorAnimation = null;
    editor.inert = true;
    wishes = next;
    const layer = Number(papers.style.getPropertyValue('--wb-front-layer')) + 1;
    const card = createCard(wish, layer);
    for (const current of papers.querySelectorAll('[data-wish]')) {
      const id = current.dataset.wish;
      if (id === wish.id || !wishes.some((item) => item.id === id)) retire(current);
    }
    papers.append(card);
    papers.style.setProperty('--wb-front-layer', layer);
    card.dataset.x = Math.random();
    card.dataset.y = Math.random();
    layoutPapers(papers, actions);
    observeLayout.observe(card);
    if (!motionPreference.matches) {
      card.dataset.removed = '';
      const paperColor = getComputedStyle(card).getPropertyValue('--wb-note');
      await animatePaperFlight(board, card, paperColor, 'reverse', editor).catch(() => {});
      if (listeners.signal.aborted) return false;
      editorLayer.hidden = true;
      clearPaperFlight();
      delete card.dataset.removed;
      delete card.dataset.extracting;
      delete board.dataset.paperMotion;
    }
    finishComposer(card.querySelector('[data-open]'));
    announce('心愿单已贴上心愿板');
    return true;
  }
  function syncCards(next, shuffleNow = false, reset = false) {
    wishes = next;
    const cards = new Map(
      Array.from(papers.querySelectorAll('[data-wish]'), (card) => [card.dataset.wish, card])
    );
    const ids = new Set(wishes.map((wish) => wish.id));
    if (drag && !ids.has(drag.card.dataset.wish)) finishDrag(false);
    for (const [id, card] of cards) if (!ids.has(id)) retire(card);
    for (const [i, wish] of wishes.entries()) {
      const old = cards.get(wish.id);
      const card = old ?? createCard(wish, i + 1);
      if (old) paintCard(card, wish);
      if (reset) delete card.dataset.shown;
      if (actions && !old) {
        observeLayout.observe(card);
        papers.append(card);
      } else if (isProfile && papers.children[i] !== card)
        papers.insertBefore(card, papers.children[i] ?? null);
    }
    if (actions) {
      if (shuffleNow || reset || wishes.some((wish) => !cards.has(wish.id)))
        scatterPapers(papers, actions, shuffleNow && !motionPreference.matches);
      else layoutPapers(papers, actions);
      if (shuffleNow) announce('心愿纸已重新排列');
    }
    if (selected && !ids.has(selected.id)) finishDetail(null);
  }
  return {
    openComposer,
    cancelComposer,
    closeDetail,
    publishWish,
    reopen(id) {
      if (!isProfile || selected || changingDetail) return;
      papers.querySelector('[data-wish="' + CSS.escape(id) + '"] [data-open]:enabled')?.click();
    },
    measure() {
      if (actions) layoutPapers(papers, actions);
    },
    shown() {
      return new Set(
        Array.from(papers.querySelectorAll('[data-wish][data-shown]'), (card) => card.dataset.wish)
      );
    },
    syncCards,
    dispose() {
      finishDrag(false);
      listeners.abort();
      observeDetail.disconnect();
      observeLayout.disconnect();
      editorAnimation?.cancel();
      board.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
      overlay?.getAnimations({ subtree: true }).forEach((animation) => animation.cancel());
    }
  };
}
