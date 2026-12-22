import { reject } from './contract';

const tooLarge = () => reject('PAYLOAD_TOO_LARGE', '请求内容过大。', 413);

export function declaredBytes(request: Request, max: number) {
  const header = request.headers.get('content-length');
  if (header === null) return null;
  if (!/^[0-9]+$/.test(header)) reject('VALIDATION_ERROR', '请求长度无效。');
  const size = Number(header);
  if (size > max) tooLarge();
  return size;
}

// Bound both elapsed time and memory, including a source made of tiny chunks.
// Calling cancel settles pending reads. A slow underlying cancel must never retain an upload slot.
export async function readBytes(request: Request, max: number, timeout = 10_000) {
  const length = declaredBytes(request, max);
  const reader = request.body?.getReader();
  if (!reader) reject('VALIDATION_ERROR', '请求内容不能为空。');
  let stopped: string | undefined;
  let finished = false;
  const cancel = (reason: string) => {
    if (stopped || finished) return;
    stopped = reason;
    void reader.cancel().catch(() => undefined);
  };
  const timedOut = () => cancel('读取请求超时，请重试。');
  const aborted = () => cancel('请求已取消，请重试。');
  const end = performance.now() + timeout;
  const timer = setTimeout(timedOut, timeout);
  const signal = request.signal;
  try {
    if (signal.aborted) aborted();
    else signal.addEventListener('abort', aborted, { once: true });
    let data = Buffer.alloc(0);
    let size = 0;
    for (;;) {
      if (stopped) reject('VALIDATION_ERROR', stopped);
      const { done, value } = await reader.read();
      if (performance.now() >= end) timedOut();
      if (stopped) reject('VALIDATION_ERROR', stopped);
      if (done) {
        finished = true;
        break;
      }
      const total = size + value.byteLength;
      if (total > max) tooLarge();
      if (total > data.length) {
        const next = Buffer.alloc(Math.min(max, Math.max(total, data.length * 2, 4096)));
        next.set(data.subarray(0, size));
        data = next;
      }
      data.set(value, size);
      size = total;
    }
    if (!size || (length !== null && length !== size)) reject('VALIDATION_ERROR', '请求内容为空或不完整。');
    return data.subarray(0, size);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', aborted);
    cancel('读取请求已结束。');
    reader.releaseLock();
  }
}
