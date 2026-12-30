import { PHOTO_RULES } from '@artzoo/media/photo-contract';
import { AccountApiError } from '../../../components/account/api';
import { createImageBatch, type MediaProgress } from '../media-client';

export type UploadPhoto = { name: string; url: string };
type Picked = { name: string; data: Blob };
type Options = { signal: AbortSignal; onProgress(progress: MediaProgress): void };

function invalid(message: string): never {
  throw new AccountApiError({ code: 'VALIDATION_ERROR', message });
}

// One uploader belongs to one open album and actor. A changed album version
// needs a new save request, but not a second upload of already confirmed files.
export function albumDraft(owner: string, prepare = createImageBatch) {
  let files: Picked[] = [];
  let batch: ReturnType<typeof createImageBatch> | undefined;
  let receipt: { version: number; requestId: string } | undefined;
  return async function stage(viewer: string, picks: Picked[], version: number, options: Options) {
    const { signal } = options;
    signal.throwIfAborted();
    if (owner !== viewer) invalid('账号已切换，请重新选择照片。');
    if (!picks.length || picks.length > PHOTO_RULES.maxBatch) invalid('每批请选择 1 到 10 张照片。');
    const next = picks.map(({ data, name }) => {
      const title = name.trim();
      if (!title || Array.from(title).length > 180 || /[\u0000-\u001f\u007f]/.test(title))
        invalid('照片名称须为 1 至 180 字，请重命名后重试。');
      return { data, name: title };
    });
    if (
      !batch ||
      files.length !== next.length ||
      next.some((item, i) => files[i]?.data !== item.data || files[i]?.name !== item.name)
    ) {
      const input = next.map(({ data, name }) =>
        data instanceof File && data.name === name ? data : new File([data], name, { type: data.type })
      );
      batch = prepare(owner, input, 'album');
      files = next;
      receipt = undefined;
    }
    const results = await batch.run(viewer, options);
    signal.throwIfAborted();
    if (!receipt || receipt.version !== version) receipt = { version, requestId: crypto.randomUUID() };
    const photos = results.map((result, i) => ({ url: result.preview, name: next[i]!.name }));
    return { photos, requestId: receipt.requestId };
  };
}

export function photoStep(page: number, size: number, total: number, index: number) {
  if (![page, size, total, index].every(Number.isSafeInteger) || index < -1 || index > size) return null;
  const offset = (page - 1) * size + index;
  if (!Number.isSafeInteger(offset) || size <= 0 || page < 1 || offset < 0 || offset >= total) return null;
  return { page: Math.floor(offset / size) + 1, index: offset % size };
}
