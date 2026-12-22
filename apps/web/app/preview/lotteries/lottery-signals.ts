import { useEffect } from 'react';

const changed = 'astra:lotteries-changed';
const external = changed + ':external';

export function invalidateTickets() {
  window.dispatchEvent(new Event(changed));
}

// Share invalidation only. Each tab obtains its current session's own private record.
export function useTicketChannel() {
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel(changed);
    const send = () => channel.postMessage(null);
    channel.onmessage = () => window.dispatchEvent(new Event(external));
    window.addEventListener(changed, send);
    return () => {
      window.removeEventListener(changed, send);
      channel.close();
    };
  }, []);
}

export function useLotteryRefresh(active: boolean, refresh: () => void, delay?: number) {
  useEffect(() => {
    if (!active) return;
    const controller = new AbortController();
    const options = { signal: controller.signal };
    function resume() {
      if (!document.hidden) refresh();
    }
    window.addEventListener(changed, refresh, options);
    window.addEventListener(external, refresh, options);
    window.addEventListener('focus', resume, options);
    window.addEventListener('online', resume, options);
    document.addEventListener('visibilitychange', resume, options);
    return () => controller.abort();
  }, [active, refresh]);
  useEffect(() => {
    if (!active || delay === undefined || delay < 0 || delay > 2147483647) return;
    const timer = window.setTimeout(refresh, delay);
    return () => window.clearTimeout(timer);
  }, [active, refresh, delay]);
}
