// Keep cancellation active until the response body (or upload batch) is finished.
export function requestSignal(parent?: AbortSignal, timeoutMs?: number, controller = new AbortController()) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const sources = parent ? [parent] : [];
  if (timeoutMs !== undefined) {
    if (typeof AbortSignal.timeout === 'function') sources.push(AbortSignal.timeout(timeoutMs));
    else
      timer = setTimeout(
        () => controller.abort(new DOMException('Request timed out', 'TimeoutError')),
        timeoutMs
      );
  }
  const cancel = (event: Event) => controller.abort((event.target as AbortSignal).reason);
  if (sources.length && typeof AbortSignal.any === 'function') {
    return { signal: AbortSignal.any([controller.signal, ...sources]), dispose: () => clearTimeout(timer) };
  }
  for (const source of sources) {
    if (source.aborted) {
      controller.abort(source.reason);
      break;
    }
    source.addEventListener('abort', cancel, { once: true });
  }
  return {
    signal: controller.signal,
    dispose() {
      clearTimeout(timer);
      for (const source of sources) source.removeEventListener('abort', cancel);
    }
  };
}
