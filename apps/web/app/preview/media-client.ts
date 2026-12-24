'use client';

import { practice } from './help/practice';

import { AVATAR_RULES, isMemberId as isUuid, type ApiResult } from '@artzoo/domain';
import { PHOTO_RULES } from '@artzoo/media/photo-contract';
import { AccountApiError, errorDetail } from '../../components/account/api';
import { withUserOperation } from '../../components/user-operation';
import { apiWrite, sessionInvalid } from './client';

const kinds = [
  'avatar',
  'cover',
  'daily',
  'daily-reply',
  'album',
  'album-reply',
  'wish',
  'wish-reply',
  'activity',
  'prize'
] as const;
const variants = ['preview', 'thumbnail', 'original'] as const;
const mediaPath = '/api/astra/media';
const sessionErrors = ['UNAUTHENTICATED', 'ACCOUNT_DISABLED', 'FORBIDDEN', 'SESSION_CHANGED'];

export type MediaKind = (typeof kinds)[number];
export type MediaCrop = { left: number; top: number; size: number };
export type MediaResult = {
  id: string;
  kind: MediaKind;
  preview: string;
  thumbnail: string;
  original: string;
  width: number;
  height: number;
  frames: number;
};
export type MediaProgress = { loaded: number; total: number; completed: number; count: number };
type UploadOptions = {
  expectedViewer?: string;
  requestId?: string;
  crop?: MediaCrop;
  signal?: AbortSignal;
  onProgress?: (loaded: number) => void;
};
type BatchOptions = { signal?: AbortSignal; onProgress?: (progress: MediaProgress) => void };

export function mediaVariant(src: string, variant: (typeof variants)[number]) {
  const origin =
    typeof window !== 'undefined' && src.startsWith(window.location.origin + '/')
      ? window.location.origin
      : '';
  const match = /^\/api\/astra\/media\/([^/]+)\/(?:preview|thumbnail|original)([?#].*)?$/.exec(
    src.slice(origin.length)
  );
  return match && isUuid(match[1]!) && variants.includes(variant)
    ? origin + mediaPath + '/' + match[1] + '/' + variant + (match[2] ?? '')
    : src;
}

// Call only when the author explicitly removes an unpublished image.
export function discardMedia(id: string) {
  return apiWrite<{ discarded: true }>('media/discard', { id });
}

function invalid(message: string): never {
  throw new AccountApiError({ code: 'VALIDATION_ERROR', message });
}

function imageQuery(file: File, kind: MediaKind, crop?: MediaCrop) {
  if (!kinds.includes(kind)) invalid('请选择有效的图片用途。');
  const profile = kind === 'avatar' || kind === 'cover';
  const ext = /\.([a-z]+)$/i.exec(file.name)?.[1]?.toLowerCase() ?? '';
  const formats = ['jpg', 'jpeg', 'png', 'webp'];
  if (!profile) formats.push('gif', 'avif', 'bmp', 'tif', 'tiff', 'mpo');
  if (!formats.includes(ext))
    invalid(profile ? '头像和个人封面仅支持静态 JPG、PNG 或 WebP 图片。' : '请选择支持的图片格式。');
  if (!file.size) invalid('请选择非空图片文件。');
  if (file.size > (profile ? 10 * 1024 * 1024 : PHOTO_RULES.maxBytes))
    invalid(profile ? '头像和个人封面不能超过 10 MiB。' : '每张图片不能超过 30 MiB。');
  const params = new URLSearchParams({ kind, ext });
  if (crop !== undefined) {
    const { left, top, size } = crop;
    if (
      kind !== 'avatar' ||
      ![left, top, size].every(Number.isSafeInteger) ||
      left < 0 ||
      top < 0 ||
      size < 1 ||
      Math.max(left, top) + size > AVATAR_RULES.maxDimension
    )
      invalid('头像裁剪范围无效，请重新选择。');
    params.set('left', String(left));
    params.set('top', String(top));
    params.set('size', String(size));
  }
  return mediaPath + '?' + params;
}

function readUpload(request: XMLHttpRequest, kind: MediaKind) {
  const result: ApiResult<MediaResult> | null = request.response;
  if (
    result?.ok === false &&
    typeof result.error?.message === 'string' &&
    typeof result.error.code === 'string'
  ) {
    const retry = Number(request.getResponseHeader('Retry-After'));
    throw new AccountApiError({
      ...result.error,
      retryAfterSeconds: result.error.retryAfterSeconds ?? (retry > 0 ? retry : undefined)
    });
  }
  const data = result?.ok === true ? result.data : undefined;
  if (
    request.status < 200 ||
    request.status >= 300 ||
    !data ||
    data.kind !== kind ||
    typeof data.id !== 'string' ||
    !isUuid(data.id) ||
    !variants.every((key) => data[key] === mediaPath + '/' + data.id + '/' + key) ||
    ![data.width, data.height, data.frames].every((n) => Number.isSafeInteger(n) && n > 0)
  )
    throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '无法确认图片上传结果，请稍后重试。' });
  return data;
}

// accountRequest serializes JSON. Use XHR for a raw File and native byte progress,
// retaining the same operation tracking, session refresh and error surface.
async function sendImage(
  file: File,
  kind: MediaKind,
  url: string,
  requestId: string,
  { signal, onProgress, expectedViewer }: UploadOptions
) {
  signal?.throwIfAborted();
  const request = new XMLHttpRequest();
  const cancel = () => request.abort();
  try {
    await new Promise<void>((resolve, reject) => {
      request.upload.onprogress = ({ loaded }) => onProgress?.(Math.min(file.size, loaded));
      request.onload = () => resolve();
      request.onerror = request.ontimeout = () => reject();
      request.onabort = () => reject(new DOMException('上传已取消。', 'AbortError'));
      // Relative same-origin requests carry the session cookie by default.
      request.open('POST', url);
      request.responseType = 'json';
      request.timeout = 120_000;
      request.setRequestHeader('Content-Type', 'application/octet-stream');
      request.setRequestHeader('X-ArtZoo-Request', '1');
      request.setRequestHeader('X-Astra-Request-Id', requestId);
      if (expectedViewer) request.setRequestHeader('X-Astra-Viewer', expectedViewer);
      signal?.addEventListener('abort', cancel, { once: true });
      request.send(file);
    });
  } catch (error) {
    signal?.throwIfAborted();
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new AccountApiError({
      code: 'NETWORK_ERROR',
      message: '网络响应中断，暂时无法确认上传结果，请稍后重试。'
    });
  } finally {
    signal?.removeEventListener('abort', cancel);
  }
  signal?.throwIfAborted();
  return readUpload(request, kind);
}

/** For retries, retain requestId with the draft or use a one-file batch. */
export async function uploadImage(
  file: File,
  kind: MediaKind,
  options: UploadOptions = {}
): Promise<MediaResult> {
  const requestId = options.requestId ?? crypto.randomUUID();
  if (!isUuid(requestId)) invalid('上传编号无效，请重新选择图片。');
  const url = imageQuery(file, kind, options.crop);
  if (practice) {
    options.signal?.throwIfAborted();
    const src = URL.createObjectURL(file);
    options.onProgress?.(file.size);
    return {
      id: requestId,
      kind,
      preview: src,
      thumbnail: src,
      original: src,
      width: 1,
      height: 1,
      frames: 1
    };
  }
  try {
    return await withUserOperation(() => sendImage(file, kind, url, requestId, options), {
      signal: options.signal
    });
  } catch (error) {
    if (!options.signal?.aborted && sessionErrors.includes(errorDetail(error).code))
      window.dispatchEvent(new Event(sessionInvalid));
    throw error;
  }
}

/**
 * Keep this batch in the current account's draft. Re-run after errors with the
 * current account id and a fresh signal. Abort that signal on unmount or logout.
 * loaded is bytes sent, completed counts server-confirmed results only.
 */
export function createImageBatch(
  accountId: string,
  files: readonly File[],
  kind: MediaKind,
  crop?: MediaCrop
) {
  if (!isUuid(accountId)) invalid('请登录后再上传图片。');
  if (!files.length || files.length > PHOTO_RULES.maxBatch) invalid('每批请选择 1 到 10 张图片。');
  const area = crop && { ...crop };
  const jobs = files.map((file) => {
    imageQuery(file, kind, area);
    return { file, requestId: crypto.randomUUID(), loaded: 0, result: undefined as MediaResult | undefined };
  });
  const total = jobs.reduce((sum, job) => sum + job.file.size, 0);
  let active: AbortController | undefined;

  async function run(
    currentId: string,
    { signal: external, onProgress }: BatchOptions = {}
  ): Promise<MediaResult[]> {
    if (currentId !== accountId) {
      active?.abort();
      throw new AccountApiError({ code: 'SESSION_CHANGED', message: '账号已切换，请重新选择图片。' });
    }
    if (active) throw new AccountApiError({ code: 'CONFLICT', message: '图片正在上传，请稍候。' });
    const controller = new AbortController();
    const signal = external ? AbortSignal.any([external, controller.signal]) : controller.signal;
    signal.throwIfAborted();
    active = controller;
    const pending = jobs.filter((job) => !job.result);
    for (const job of pending) job.loaded = 0;
    const report = () =>
      onProgress?.({
        loaded: jobs.reduce((sum, job) => sum + job.loaded, 0),
        total,
        completed: jobs.filter((job) => job.result).length,
        count: jobs.length
      });
    let failure: unknown;
    async function worker() {
      while (!signal.aborted) {
        const job = pending.shift();
        if (!job) return;
        try {
          const result = await uploadImage(job.file, kind, {
            requestId: job.requestId,
            expectedViewer: accountId,
            crop: area,
            signal,
            onProgress(loaded) {
              if (!signal.aborted) {
                job.loaded = loaded;
                report();
              }
            }
          });
          if (signal.aborted) return;
          job.result = result;
          job.loaded = job.file.size;
          report();
        } catch (error) {
          if (sessionErrors.includes(errorDetail(error).code)) controller.abort(error);
          failure ??= error;
        }
      }
    }
    try {
      report();
      await Promise.all([worker(), worker()]);
      signal.throwIfAborted();
      if (failure) throw failure;
      return jobs.map((job) => job.result!);
    } finally {
      active = undefined;
    }
  }
  return { run };
}
