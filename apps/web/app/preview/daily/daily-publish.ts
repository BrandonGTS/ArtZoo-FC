import { isMemberId } from '@artzoo/domain';
import { apiWrite } from '../client';
import { createImageBatch, type MediaProgress } from '../media-client';

export type DailyPreviewSubmission = {
  body: string;
  images: string[];
  mentions: string[];
  requestId: string;
  expectedViewer: string;
};

export async function publishDaily(submission: DailyPreviewSubmission, postId?: string, parentId?: string) {
  const { requestId, ...fields } = submission;
  const result = await apiWrite<{ id: string; postId: string }>(
    'daily/publish',
    { ...fields, postId, parentId },
    requestId
  );
  if (
    !result ||
    !isMemberId(result.id) ||
    !isMemberId(result.postId) ||
    result.postId !== (postId ?? result.id)
  )
    throw new Error('无法确认发布结果，请保留内容重试。');
  return result;
}

// One instance belongs to one editor. A retry with unchanged files reuses its
// confirmed uploads, and an unchanged submission also reuses its receipt id.
export function dailyDraft(
  ownerId: string,
  reply: boolean,
  prepare = createImageBatch,
  imageKind?: 'wish-reply' | 'album-reply'
) {
  let batch: ReturnType<typeof createImageBatch> | undefined;
  let selected: readonly File[] = [];
  let attempt: { key: string; requestId: string } | undefined;
  return async (
    currentId: string,
    content: string,
    mentions: string[],
    files: File[],
    signal: AbortSignal,
    onProgress: (p: MediaProgress) => void
  ) => {
    const body = content.trim();
    if (currentId !== ownerId) throw new Error('账号已经切换，请重新发布。');
    if (!files.length && !body) throw new Error('请填写内容或添加图片。');
    if (Array.from(body).length > (reply ? 2000 : 5000))
      throw new Error(reply ? '回复最多 2000 字。' : '分享最多 5000 字。');
    if (mentions.length > 20) throw new Error('一次最多提醒 20 位成员。');
    if (files.length !== selected.length || files.some((file, i) => file !== selected[i])) {
      batch = files.length
        ? prepare(ownerId, files, imageKind ?? (reply ? 'daily-reply' : 'daily'))
        : undefined;
      selected = [...files];
    }
    const images = batch
      ? (await batch.run(currentId, { signal, onProgress })).map((image) => image.preview)
      : [];
    signal.throwIfAborted();
    const key = JSON.stringify({ body, mentions, images });
    if (attempt?.key !== key) attempt = { key, requestId: crypto.randomUUID() };
    return { body, mentions, images, requestId: attempt.requestId, expectedViewer: ownerId };
  };
}
