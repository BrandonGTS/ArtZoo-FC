type Pane = Pick<HTMLElement, 'scrollTop' | 'scrollHeight' | 'clientHeight'>;

export function boundedScrollTop(pane: Pane) {
  return Math.max(0, Math.min(pane.scrollTop, pane.scrollHeight - pane.clientHeight));
}

export function activityScrollPair() {
  const written = new WeakMap<Pane, number>();
  return (from: Pane, to: Pane, resize = false) => {
    // Native scroll events are queued. A mirror can report our previous
    // write after a keyboard or touch scroll has already advanced a frame.
    const echo = written.get(from) === from.scrollTop;
    written.delete(from);
    if (echo && !resize) return;
    const top = boundedScrollTop(from);
    if (Math.abs(to.scrollTop - top) <= 0.5) return;
    to.scrollTop = top;
    written.set(to, to.scrollTop);
  };
}
