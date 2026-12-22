import { useRef, useState, useCallback, type MouseEvent, type PointerEvent } from 'react';
import type { Keepsake } from './keepsake';

type TicketPointer = PointerEvent<HTMLButtonElement>;
type Origin = {
  pointerId: number;
  handle: HTMLButtonElement;
  x: number;
  y: number;
  time: number;
  rect: DOMRect;
  mode?: 'drag' | 'scroll';
  list?: HTMLElement;
  scrollTop: number;
};
export type TicketTarget = number | 'collection';
type Drag = {
  item: Keepsake;
  from?: number;
  to?: TicketTarget;
  left: number;
  top: number;
  width: number;
  height: number;
};

function targetAt(e: TicketPointer, count: number, from?: number): TicketTarget | undefined {
  const hit = e.currentTarget.ownerDocument.elementFromPoint(e.clientX, e.clientY);
  const slot = hit?.closest<HTMLElement>('[data-slot]');
  // Match the contiguous gallery for both the highlighted target and the final drop.
  if (slot) return Math.min(Number(slot.dataset.slot), from === undefined ? count : count - 1);
  if (from !== undefined && hit?.closest('[data-ticket-collection]')) return 'collection';
}

export function useTicketDrag(place: (id: string, to: TicketTarget) => void, count: number) {
  const [drag, setDrag] = useState<Drag>();
  const pointer = useRef<Origin | null>(null);
  const dragged = useRef(false);
  const cancel = useCallback(() => {
    const origin = pointer.current;
    pointer.current = null;
    if (origin) {
      dragged.current = !!origin.mode;
      if (origin.handle.hasPointerCapture(origin.pointerId))
        origin.handle.releasePointerCapture(origin.pointerId);
    }
    setDrag(undefined);
  }, []);

  function bindings(item: Keepsake | undefined, choose: () => void, from?: number) {
    // A drop can empty the source slot before the browser delivers its click.
    const onClick = (e: MouseEvent) => {
      if (!e.detail || !dragged.current) choose();
    };
    if (!item)
      return {
        onPointerDown: () => {
          dragged.current = false;
        },
        onClick
      };
    return {
      onPointerDown(e: TicketPointer) {
        if (!e.isPrimary || e.button !== 0 || pointer.current) return;
        dragged.current = false;
        const list =
          from === undefined && e.pointerType === 'touch'
            ? (e.currentTarget.closest<HTMLElement>('[data-pause-page-wheel]') ?? undefined)
            : undefined;
        pointer.current = {
          pointerId: e.pointerId,
          handle: e.currentTarget,
          x: e.clientX,
          y: e.clientY,
          time: e.timeStamp,
          rect: e.currentTarget.getBoundingClientRect(),
          list,
          scrollTop: list?.scrollTop ?? 0
        };
        e.currentTarget.setPointerCapture(e.pointerId);
      },
      onPointerMove(e: TicketPointer) {
        const origin = pointer.current;
        if (!origin || origin.pointerId !== e.pointerId || !e.currentTarget.hasPointerCapture(e.pointerId))
          return;
        const dx = e.clientX - origin.x;
        const dy = e.clientY - origin.y;
        const { list, scrollTop, rect } = origin;
        if (!origin.mode) {
          if (Math.hypot(dx, dy) < 6) return;
          // A quick vertical swipe can still scroll a long collection. Hold to pick up a ticket.
          const canScroll =
            list && (dy > 0 ? scrollTop > 0 : scrollTop + list.clientHeight < list.scrollHeight);
          origin.mode =
            canScroll && Math.abs(dy) > Math.abs(dx) && e.timeStamp - origin.time < 180 ? 'scroll' : 'drag';
        }
        if (origin.mode === 'scroll' && list) {
          list.scrollTop = scrollTop - dy;
          return;
        }
        setDrag({
          item,
          from,
          to: targetAt(e, count, from),
          left: rect.left + dx,
          top: rect.top + dy,
          width: rect.width,
          height: rect.height
        });
      },
      onPointerUp(e: TicketPointer) {
        const origin = pointer.current;
        if (origin?.pointerId !== e.pointerId) return;
        if (origin.mode === 'drag') {
          const to = targetAt(e, count, from);
          if (to !== undefined && to !== from) place(item.id, to);
        }
        cancel();
      },
      onPointerCancel(e: TicketPointer) {
        if (pointer.current?.pointerId === e.pointerId) cancel();
      },
      onLostPointerCapture(e: TicketPointer) {
        if (pointer.current?.pointerId === e.pointerId) cancel();
      },
      onClick
    };
  }

  return { drag, bindings, cancel };
}
