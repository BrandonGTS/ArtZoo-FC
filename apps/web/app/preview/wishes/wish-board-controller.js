import { scatterPapers, layoutPapers, liftPaper, nextPaperStack } from './scatter-papers';
import { animatePaperFlight } from './paper-flight';
import { paperAngle } from './wish-samples';

export function mountWishBoard(root, { showDetail, overlay, wishes, onPublish, onRemove }) {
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
  function paintWishPicture(slot, wish) {
    const cover = isProfile ? (wish.coverUrl ?? wish.profileCoverUrl) : wish.coverUrl;
    slot.hidden = !cover && !wish.picture;
    if (cover) {
      const image = new Image();
      image.alt = '';
      image.src = cover;
      slot.append(image);
    }
    if (wish.picture) slot.style.setProperty('--wb-picture-color', wish.picture);
    else slot.style.removeProperty('--wb-picture-color');
  }

  function paintInterest(card, wish, interested) {
    card.querySelector('[data-note-interest]').hidden = !interested;
    const count = card.querySelector('[data-note-count]');
    if (count) count.textContent = wish.count + Number(!!interested) + ' 人感兴趣';
    const label = [wish.title, wish.author, count && wish.time, count?.textContent, interested && '已感兴趣']
      .filter(Boolean)
      .join('，');
    card.querySelector('[data-open]').setAttribute('aria-label', label);
  }

  function createCard(wish, layer) {
    const card = q('[data-models]').firstElementChild.cloneNode(true);
    card.dataset.wish = wish.id;
    card.dataset.surface = wish.surface;
    card.dataset.tint = String(wish.tint ?? (layer - 1) % 3);
    card.dataset.paper = wish.paper ?? (wish.body.length > 82 ? 'large' : 'regular');
    card.style.setProperty('--wb-paper-layer', layer);
    card.style.setProperty('--wb-rest-angle', wish.angle + 'deg');
    const category = card.querySelector('[data-note-category]');
    category.hidden = !isProfile && Boolean(wish.coverUrl || wish.picture);
    category.textContent = wish.category;
    card.querySelector('[data-note-title]').textContent = wish.title;
    if (isProfile) card.querySelector('[data-note-time]').textContent = wish.time;
    else card.querySelector('[data-note-author]').textContent = wish.author;
    paintInterest(card, wish, wish.interested);
    const hook = card.querySelector('[data-note-hook]');
    hook.textContent = wish.hook ?? '';
    hook.hidden = !wish.hook;
    paintWishPicture(card.querySelector('[data-note-picture]'), wish);
    return card;
  }

  function updateControls() {
    if (shuffle) shuffle.disabled = wishes.length < 2;
    if (!wishes.length) {
      const empty = document.createElement('p');
      empty.className = 'wb-empty';
      empty.textContent = isProfile
        ? '还没有发布心愿'
        : compose?.disabled
          ? '还没有人贴上心愿。'
          : '还没有心愿，贴上第一张吧。';
      papers.replaceChildren(empty);
    }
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
    if (!listeners.signal.aborted) finishComposer(compose);
  }

  function animateDetail(card, paperColor, direction) {
    // The profile's portal must resolve card container queries at the original column width.
    if (isProfile) flight.style.inlineSize = papers.getBoundingClientRect().width + 'px';
    return animatePaperFlight(detailHost, card, paperColor, direction, detail).catch(() => {});
  }

  async function openDetail(wish, card) {
    selected = wish;
    showDetail(wish);
    detail.dataset.surface = wish.surface;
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
      if (listeners.signal.aborted) return;
      clearPaperFlight();
      delete card.dataset.extracting;
      delete detailHost.dataset.paperMotion;
      detail.inert = false;
      changingDetail = false;
    }

    board.querySelector('[data-wish="' + wish.id + '"]').dataset.removed = '';
    detail.style.removeProperty('visibility');
    detail.querySelector('[data-back]').focus({ preventScroll: true });
  }

  async function closeDetail({ removeWish = false } = {}) {
    if (!selected || changingDetail) return;

    const wish = selected;
    const selector = '[data-wish="' + wish.id + '"]';
    const card = board.querySelector(selector);
    if (!removeWish && !motionPreference.matches) {
      changingDetail = true;
      detail.inert = true;
      const paperColor = detail.style.getPropertyValue('--wb-detail-paper');
      await animateDetail(card, paperColor, 'reverse');
      detail.style.visibility = 'hidden';
      if (listeners.signal.aborted) return;
      clearPaperFlight();
    }

    if (listeners.signal.aborted) return;
    delete card.dataset.removed;
    delete card.dataset.extracting;
    delete detailHost.dataset.paperMotion;
    selected = null;
    changingDetail = false;
    detailLayer.hidden = true;
    showDetail(null);
    syncDetailRail();
    detail.inert = false;
    detail.style.removeProperty('visibility');
    papers.inert = false;

    if (actions) actions.inert = false;
    if (removeWish) {
      onRemove(wish.id);
      removeCard(wish, card);
      (papers.querySelector('[data-open]:enabled') ?? compose ?? board).focus();
      announce('已从预览移除心愿');
    } else {
      const focus = returnFocus.isConnected ? returnFocus : card.querySelector('[data-open]');
      (focus.disabled ? shuffle : focus).focus();
    }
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

  const stackSize = 20;
  const shown = new Set();
  function retire(card) {
    if (card.hasAttribute('data-shown')) shown.add(card.dataset.wish);
    observeLayout.unobserve(card);
    card.remove();
  }
  function deal() {
    const stack = actions ? nextPaperStack(wishes, shown, stackSize) : wishes;
    papers.replaceChildren(
      ...stack.map((wish, i) => {
        const card = createCard(wish, i + 1);
        if (shown.has(wish.id)) card.dataset.shown = '';
        if (actions) observeLayout.observe(card);
        return card;
      })
    );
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
    if (event.key === 'Escape') finishDrag(false);
  });

  const observeLayout = new ResizeObserver(() => {
    finishDrag(false);
    layoutPapers(papers, actions);
  });
  deal();
  updateControls();
  if (actions) {
    scatterPapers(papers, actions);
    observeLayout.observe(papers);
    observeLayout.observe(actions);
    on(shuffle, 'click', () => {
      if (selected || composePhase || wishes.length < 2) return;
      finishDrag(false);
      if (wishes.length > stackSize || wishes.length > papers.childElementCount) {
        Array.from(papers.children).forEach(retire);
        deal();
      }
      scatterPapers(papers, actions, !motionPreference.matches);
      announce('心愿纸已重新排列');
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
        'button:enabled,input:enabled,textarea:enabled,select:enabled,[contenteditable=true],[tabindex="0"]'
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
  async function publishWish({ title, body, time, category, coverUrl }) {
    if (compose.disabled || composePhase !== 'writing') return false;
    const wish = {
      id: 'draft-' + crypto.randomUUID(),
      title,
      body,
      time,
      category,
      coverUrl,
      author: '我',
      hook: time,
      count: 0,
      comments: [],
      mine: true,
      angle: paperAngle(wishes.length),
      surface: editor.dataset.surface
    };
    if (!onPublish(wish)) return false;
    composePhase = 'posting';
    editorAnimation?.cancel();
    editorAnimation = null;
    editor.inert = true;
    wishes.unshift(wish);
    const layer = Number(papers.style.getPropertyValue('--wb-front-layer')) + 1;
    const card = createCard(wish, layer);
    papers.querySelector('.wb-empty')?.remove();
    if (papers.childElementCount >= stackSize)
      retire(papers.querySelector('[data-shown]') ?? papers.firstElementChild);
    papers.append(card);
    papers.style.setProperty('--wb-front-layer', layer);
    card.dataset.x = Math.random();
    card.dataset.y = Math.random();
    layoutPapers(papers, actions);
    observeLayout.observe(card);
    updateControls();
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
  function removeCard(wish, card) {
    wishes.splice(wishes.indexOf(wish), 1);
    retire(card);
    shown.delete(wish.id);
    updateControls();
    if (!actions) return;
    if (!papers.childElementCount) {
      deal();
      scatterPapers(papers, actions);
    } else layoutPapers(papers, actions);
  }
  function syncCards(next) {
    const entries = new Map(next.map((wish) => [wish.id, wish]));
    const cards = new Map(Array.from(papers.children, (card) => [card.dataset.wish, card]));
    for (const wish of [...wishes]) {
      const updated = entries.get(wish.id);
      const card = cards.get(wish.id);
      if (!updated) {
        // A notice or a nested profile can remove a paper on the underlying board.
        if (selected === wish) {
          selected = null;
          detailLayer.hidden = true;
          papers.inert = false;
          if (actions) actions.inert = false;
        }
        if (card) removeCard(wish, card);
        else wishes.splice(wishes.indexOf(wish), 1);
        continue;
      }
      Object.assign(wish, updated);
      if (!card) continue;
      if (!isProfile) card.querySelector('[data-note-author]').textContent = wish.author;
      paintInterest(card, wish, wish.interested);
    }
  }
  return {
    openComposer,
    cancelComposer,
    closeDetail,
    publishWish,
    changeViewer(next) {
      if (composePhase) finishComposer(shuffle);
      syncCards(next);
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
