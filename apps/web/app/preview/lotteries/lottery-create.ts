import {
  earliestMonthlyDrawAt,
  fromBeijingPicker,
  isMemberId,
  monthlyLotteryWindow,
  type LotteryInput
} from '@artzoo/domain';
import { PHOTO_RULES } from '@artzoo/media/photo-contract';
import { AccountApiError } from '../../../components/account/api';
import { createImageBatch, type MediaProgress } from '../media-client';

export type PrizePhoto = { file: File; preview: string };
export type LotteryDraft = Pick<LotteryInput, 'kind' | 'audience' | 'month' | 'minDays' | 'title'> & {
  drawDate: string;
  prizes: { name: string; quantity: number; photo?: PrizePhoto }[];
  claim?: string;
};
type Payload = Omit<LotteryInput, 'idempotencyKey'> & { claim?: string };
const count = (value: string) => Array.from(value.trim()).length;
function invalid(message: string): never {
  throw new AccountApiError({ code: 'VALIDATION_ERROR', message });
}

export function prizeFile(file: File) {
  if (!file.size || file.size > PHOTO_RULES.maxBytes) invalid('每项请选择一张不超过 30 MiB 的图片。');
  if (!/\.(jpe?g|gif|png|webp|avif|bmp|tiff?|mpo)$/i.test(file.name) || file.type === 'image/svg+xml')
    invalid('请选择支持的图片格式。');
  return file;
}

// Only the active fields are copied. Images stay local until the other fields pass.
export function publicationFields(input: LotteryDraft, now: Date): Payload {
  const { kind, audience, prizes, drawDate } = input;
  if (!['ORDINARY', 'MONTHLY'].includes(kind) || !['MEMBER', 'MEMBER_FRIEND'].includes(audience))
    invalid('请选择抽奖类型和参与范围。');
  const title = input.title.trim();
  if (!title || count(title) > 80) invalid('抽奖标题需为 1 至 80 字。');
  const claim = input.claim?.trim();
  if (claim && count(claim) > 500) invalid('领奖说明最多 500 字。');
  if (!prizes.length || prizes.length > 20) invalid('请填写 1 至 20 项奖品。');
  let total = 0;
  const items = prizes.map(({ name, quantity, photo }, i) => {
    if (
      !count(name) ||
      count(name) > 80 ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1 ||
      quantity > 1000
    )
      invalid('请检查第 ' + (i + 1) + ' 项的名称和份数。');
    if (photo) prizeFile(photo.file);
    total += quantity;
    return { name: name.trim(), quantity };
  });
  if (total > 1000) invalid('奖品总份数不能超过 1,000 份。');
  let at: Date;
  try {
    at = fromBeijingPicker(drawDate);
  } catch {
    invalid('请选择有效的开奖时间。');
  }
  if (drawDate.length !== 16 || at <= now) invalid('请选择未来的开奖时间。');
  const monthly = kind === 'MONTHLY';
  const month = monthly ? input.month : null;
  const minDays = monthly ? input.minDays : null;
  if (monthly) {
    if (!month || !/^(20[2-9]\d|2100)-(0[1-9]|1[0-2])$/.test(month)) invalid('请选择有效的签到月份。');
    const { maxDays } = monthlyLotteryWindow(month, now);
    if (!maxDays) invalid('请选择本月或之后的月份。');
    if (!minDays || !Number.isSafeInteger(minDays) || minDays < 1 || minDays > maxDays)
      invalid('签到天数需为 1 至 ' + maxDays + ' 天。');
    if (at < earliestMonthlyDrawAt(month, minDays, now)) invalid('请留足 ' + minDays + ' 个签到日。');
  }
  return {
    title,
    kind,
    mode: monthly ? 'AUTO' : 'MANUAL',
    audience,
    month,
    minDays,
    drawAt: drawDate + ':00+08:00',
    prizes: items,
    ...(claim && { claim })
  };
}

export type UploadProgress = (value: MediaProgress) => void;
type Part = { files: File[]; batch: ReturnType<typeof createImageBatch> };

export function lotteryUploads(owner: string, prepare = createImageBatch) {
  let batches: Part[] = [];
  return async (input: LotteryDraft, signal: AbortSignal, onProgress?: UploadProgress, now = new Date()) => {
    signal.throwIfAborted();
    const draft = publicationFields(input, now);
    const selected = input.prizes.flatMap((p, i) => (p.photo ? [{ index: i, file: p.photo.file }] : []));
    const total = selected.reduce((sum, p) => sum + p.file.size, 0);
    const slices: Part[] = [];
    for (let i = 0; i < selected.length; i += PHOTO_RULES.maxBatch) {
      const files = selected.slice(i, i + PHOTO_RULES.maxBatch).map((p) => p.file);
      const previous = batches[slices.length];
      const match =
        previous?.files.length === files.length &&
        files.every((file, index) => previous.files[index] === file);
      slices.push(match ? previous : { files, batch: prepare(owner, files, 'prize') });
    }
    batches = slices;
    let offset = 0,
      bytes = 0;
    for (const { files, batch } of slices) {
      const images = await batch.run(owner, {
        signal,
        onProgress(progress) {
          if (!signal.aborted)
            onProgress?.({
              loaded: bytes + progress.loaded,
              total,
              completed: offset + progress.completed,
              count: selected.length
            });
        }
      });
      signal.throwIfAborted();
      if (images.length !== files.length) invalid('未能确认所有奖品图，请重试。');
      for (const image of images) {
        if (
          image.kind !== 'prize' ||
          !isMemberId(image.id) ||
          image.preview !== '/api/astra/media/' + image.id + '/preview'
        )
          invalid('奖品图回执无效，请重试。');
        draft.prizes[selected[offset++]!.index]!.imageUrl = image.preview;
      }
      bytes += files.reduce((sum, file) => sum + file.size, 0);
    }
    return draft;
  };
}
