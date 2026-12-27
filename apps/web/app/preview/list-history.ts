'use client';

import { createContext, useContext, useLayoutEffect, useState, type RefObject } from 'react';

// Only an opaque key goes into browser history. Searches and positions stay in this preview session.
type Visit = { path: string; account: string; fields: Map<string, unknown> };
export const ListVisit = createContext<Visit | null>(null);

const lists = new Set([
  '/',
  '/wishes',
  '/daily',
  '/activities',
  '/album',
  '/members',
  '/lotteries',
  '/my-activities',
  '/activity-penalties',
  '/messages'
]);

export function useListVisit(path: string, account: string, screen: RefObject<HTMLDivElement | null>) {
  const [visits] = useState(() => new Map<string, Visit>());
  function read(): Visit {
    const key = typeof window !== 'undefined' && window.history.state?.astraList;
    const saved = key && visits.get(key);
    return saved && saved.path === path && saved.account === account
      ? saved
      : { path, account, fields: new Map() };
  }
  const [visit, change] = useState(read);
  if (visit.path !== path || visit.account !== account) change(read());

  useLayoutEffect(() => {
    const el = screen.current;
    if (!el || !lists.has(path) || location.pathname !== path) return;
    const key = history.state?.astraList;
    if (visits.get(key) !== visit) {
      const id = crypto.getRandomValues(new Uint32Array(2)).join('-');
      visits.set(id, visit);
      if (visits.size > 60) visits.delete(visits.keys().next().value!);
      history.replaceState({ ...history.state, astraList: id }, '');
    }
    return trackScroll(el, visit, 'scroll');
  }, [visit, path, visits, screen]);
  return lists.has(path) ? visit : null;
}

export function trackScroll(list: HTMLElement, visit: Visit, field: string) {
  const top = Number(visit.fields.get(field) ?? 0);
  const save = () => visit.fields.set(field, list.scrollTop);
  const stop = () => list.removeEventListener('scroll', save);
  if (top <= list.scrollHeight - list.clientHeight) {
    list.scrollTo({ top, behavior: 'instant' });
    list.addEventListener('scroll', save);
    return stop;
  }
  const events = new AbortController();
  const { signal } = events;
  const finish = () => {
    events.abort();
    sizes.disconnect();
    children.disconnect();
    save();
    list.addEventListener('scroll', save);
  };
  // The screen has a fixed height. Its children grow when the data and photos arrive.
  const restore = () => {
    if (signal.aborted) return;
    list.scrollTo({ top, behavior: 'instant' });
    if (list.scrollHeight - list.clientHeight >= top) finish();
  };
  const sizes = new ResizeObserver(restore);
  const observe = () => {
    sizes.disconnect();
    for (const child of list.children) sizes.observe(child);
    restore();
  };
  const children = new MutationObserver(observe);
  children.observe(list, { childList: true });
  for (const type of ['wheel', 'touchmove', 'pointerdown', 'keydown']) {
    list.addEventListener(type, finish, { signal, passive: true });
  }
  observe();
  return () => {
    events.abort();
    sizes.disconnect();
    children.disconnect();
    stop();
  };
}

export function useListScroll(ref: RefObject<HTMLDivElement | null>, category: string) {
  const visit = useContext(ListVisit);
  useLayoutEffect(() => {
    if (visit && ref.current) return trackScroll(ref.current, visit, 'scroll:' + category);
  }, [ref, visit, category]);
}

// The transition preview and feeds embedded in a profile or notice must never change the real list.
export function useListState<T>(field: string, initial: T | (() => T), enabled = true) {
  const context = useContext(ListVisit);
  const visit = enabled ? context : null;
  const read = () =>
    visit?.fields.has(field)
      ? (visit.fields.get(field) as T)
      : typeof initial === 'function'
        ? (initial as () => T)()
        : initial;
  const [source, remember] = useState(visit);
  const [value, setValue] = useState<T>(read);
  if (source !== visit) {
    remember(visit);
    setValue(read);
  }
  useLayoutEffect(() => {
    visit?.fields.set(field, value);
  }, [field, visit, value]);
  return [value, setValue] as const;
}
