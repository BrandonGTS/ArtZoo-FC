import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useAstra } from '../client';
import {
  createGreetingWriter,
  greetingFor,
  greetingQuery,
  readGreeting,
  staleGreeting,
  untilBeijingMidnight,
  type Greeting
} from './greeting-client';

export function useGreeting(viewer: string, to: string | null, refreshProfile: () => void) {
  const path = greetingQuery(viewer, to);
  const { data, loading, error, code, refresh } = useAstra(path, viewer, 30000, readGreeting);
  const [write] = useState(createGreetingWriter);
  const [confirmation, confirm] = useState<{ path: string; day: string; item: Greeting }>();
  const current = useRef<string>(null);

  useLayoutEffect(() => {
    current.current = path;
    return () => {
      current.current = null;
    };
  }, [path]);
  useEffect(() => {
    if (!path) return;
    function check() {
      if (!document.hidden) refresh();
    }
    let timer: number;
    function schedule() {
      timer = window.setTimeout(() => {
        check();
        schedule();
      }, untilBeijingMidnight(Date.now()));
    }
    schedule();
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
      window.removeEventListener('pageshow', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [path, refresh]);
  useEffect(() => {
    if (code === 'NOT_FOUND') refreshProfile();
  }, [code, refreshProfile]);

  const sent =
    greetingFor(data?.sent) ??
    (confirmation?.path === path && confirmation?.day === data?.day ? confirmation?.item : undefined);
  async function send(item: Greeting) {
    if (!path || !to || current.current !== path || !data || sent) return false;
    try {
      await write({ to, day: data.day }, item);
      if (current.current !== path) return false;
      confirm({ path, day: data.day, item });
      refresh();
      return true;
    } catch (e) {
      if (current.current === path && staleGreeting(e)) {
        refresh();
        refreshProfile();
      }
      throw e;
    }
  }
  return { ready: !!data, sent, send, loading, error, refresh };
}
