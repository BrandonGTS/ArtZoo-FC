import { AccountApiError } from '../../../components/account/api';
import { cropFrame, type CropBounds, type CropView } from '../../../components/members/avatar-crop';
import { createImageBatch } from '../media-client';
import type { ProfileUpload } from './profile-draft';

// Fractions of the free space correspond exactly to object-position even when the banner resizes.
export type CoverDraft = { coverX: number; coverY: number; zoom: number };

export function coverView(bounds: CropBounds, { coverX, coverY, zoom }: CoverDraft): CropView {
  const frame = cropFrame(bounds, zoom);
  return {
    zoom,
    x: ((bounds.width - frame.width) * coverX) / 100,
    y: ((bounds.height - frame.height) * coverY) / 100
  };
}

export function moveCover(bounds: CropBounds, draft: CoverDraft, move: (view: CropView) => CropView) {
  const { zoom, x, y } = move(coverView(bounds, draft));
  const frame = cropFrame(bounds, zoom);
  return {
    zoom,
    coverX: bounds.width > frame.width ? (100 * x) / (bounds.width - frame.width) : draft.coverX,
    coverY: bounds.height > frame.height ? (100 * y) / (bounds.height - frame.height) : draft.coverY
  };
}

// The cover API stores a position, but no zoom factor. Render a new image only on
// explicit zoomed saves, using the original pixels instead of the preview canvas.
export function croppedCover(
  owner: string,
  bitmap: ImageBitmap,
  ratio: number,
  draft: CoverDraft
): ProfileUpload {
  let batch: ProfileUpload | undefined;
  return {
    async run(id, options) {
      if (!batch) {
        const bounds = { width: bitmap.width, height: bitmap.height, ratio };
        const { x, y } = coverView(bounds, draft);
        const { width, height } = cropFrame(bounds, draft.zoom);
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.min(4096, Math.round(width)));
        canvas.height = Math.max(1, Math.round(canvas.width / ratio));
        const context = canvas.getContext('2d');
        if (!context)
          throw new AccountApiError({ code: 'UNKNOWN_ERROR', message: '无法创建裁剪预览，请重试。' });
        context.drawImage(bitmap, x, y, width, height, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob(resolve, canvas.width * canvas.height <= 2_000_000 ? 'image/png' : 'image/webp', 0.97)
        );
        if (!blob) throw new AccountApiError({ code: 'UNKNOWN_ERROR', message: '封面裁剪失败，请重试。' });
        options?.signal?.throwIfAborted();
        const name = blob.type === 'image/webp' ? 'cover.webp' : 'cover.png';
        batch = createImageBatch(owner, [new File([blob], name, { type: blob.type })], 'cover');
      }
      return batch.run(id, options);
    }
  };
}
