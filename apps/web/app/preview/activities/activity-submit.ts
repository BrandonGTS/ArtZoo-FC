import { isMemberId, toBeijingPicker } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiWrite } from '../client';
import type { createImageBatch, MediaProgress } from '../media-client';
import type { Published } from './activity-client';
import {
  draftSchedule,
  draftSeatTemplate,
  isDraftSeries,
  type PreviewActivityDraft,
  type PreviewActivityTemplate
} from './preview-activity-draft';

export type ActivityTemplateRecord = { id: string; version: number; template: PreviewActivityTemplate };
type WishReference = { id: string; version: number };
export type ActivityCommand =
  | { action: 'create'; wish?: WishReference; createAlbum?: boolean }
  | { action: 'edit'; id: string; scheduleVersion: number; rescheduleAgreed?: true }
  | { action: 'template-save'; id?: string; version?: number }
  | { action: 'template-remove'; id: string; version: number };
type Options = {
  signal: AbortSignal;
  cover?: ReturnType<typeof createImageBatch>;
  onProgress?: (progress: MediaProgress) => void;
};
type Write = (path: string, body: object, requestId: string) => Promise<unknown>;

function invalid(message: string): never {
  throw new AccountApiError({ code: 'VALIDATION_ERROR', message });
}

function descriptionFields(draft: PreviewActivityDraft) {
  return {
    mode: draft.mode,
    startsAt: draft.startsAt,
    agenda: draft.agenda.map(({ id, minutesAfterStart, description }) => ({
      id,
      minutesAfterStart,
      description: description.trim()
    })),
    requirements: draft.requirements.trim()
  };
}

// The editor keeps inactive fields when switching tabs. They must not become
// public data or part of a saved template for the other kind of activity.
export function activityPayload(draft: PreviewActivityDraft, artwork = draft.artwork): PreviewActivityDraft {
  const series = isDraftSeries(draft);
  if (series && !draft.startsAt) invalid('请选择首期日期和时间。');
  const schedule = draftSchedule(draft, draft.startsAt?.slice(0, 10) ?? '');
  if (schedule.error) invalid(schedule.error.message);

  if (artwork && !isMemberId(/^\/api\/astra\/media\/([^/]+)\/preview$/.exec(artwork)?.[1] ?? ''))
    invalid('封面地址无效，请重新选择图片。');
  const duty = draft.kind === 'duty';
  const offline = draft.kind === 'offline';
  const seats = draftSeatTemplate(draft);
  return {
    ...draft,
    ...descriptionFields(draft),
    weekdays: schedule.weekdays ?? [],
    seriesEnd: series ? draft.seriesEnd : 'COUNT',
    periodCount: series ? (draft.seriesEnd === 'COUNT' ? draft.periodCount : null) : 4,
    seriesEndDate: series && draft.seriesEnd === 'DATE' ? draft.seriesEndDate : null,
    title: draft.title.trim(),
    dutyId: duty && draft.dutyType !== 'OTHER' ? draft.dutyId : undefined,
    customDuty: duty && draft.dutyType === 'OTHER' ? draft.customDuty.trim() : '',
    capacity: duty ? seats.length : offline && draft.unlimited ? null : draft.capacity,
    unlimited: offline && draft.unlimited,
    seatRequirements: draft.seatRequirements.length
      ? seats.map(({ requirement }, index) => draft.seatRequirements[index] ?? requirement)
      : [],
    location: offline ? draft.location.trim() : '',
    meeting: offline ? draft.meeting.trim() : '',
    registrationLeadMinutes: offline ? (draft.registrationLeadMinutes ?? 0) : undefined,
    artwork: artwork || undefined
  };
}

// Only publishing can link a wish. Keep its original version out of reusable templates.
function createFields(viewer: string, { wish, createAlbum }: Extract<ActivityCommand, { action: 'create' }>) {
  if (createAlbum !== undefined && typeof createAlbum !== 'boolean') invalid('请重新选择是否创建活动相册。');
  const fields = { expectedViewer: viewer, ...(createAlbum ? { createAlbum: true } : {}) };
  if (wish === undefined) return fields;
  if (
    !wish ||
    typeof wish.id !== 'string' ||
    !isMemberId(wish.id) ||
    !Number.isSafeInteger(wish.version) ||
    wish.version < 1
  )
    invalid('请返回心愿，重新读取最新内容。');
  return { ...fields, wishId: wish.id, wishVersion: wish.version };
}

function receiptMatches(row: Partial<Published>, draft: PreviewActivityDraft, command: ActivityCommand) {
  const wish = command.action === 'create' ? command.wish : undefined;
  if (
    wish
      ? row.wishId !== wish.id || row.wishVersion !== wish.version + 1
      : row.wishId !== undefined || row.wishVersion !== undefined
  )
    return false;
  if (command.action === 'create' && command.createAlbum) {
    if (typeof row.albumId !== 'string' || !isMemberId(row.albumId)) return false;
  } else if (row.albumId !== undefined) return false;
  const { ids, seriesId, startsAt } = row;
  if (
    !Array.isArray(ids) ||
    ids[0] !== row.id ||
    ids.some((id) => typeof id !== 'string' || !isMemberId(id)) ||
    new Set(ids).size !== ids.length
  )
    return false;
  try {
    if (
      typeof startsAt !== 'string' ||
      toBeijingPicker(startsAt, 'millisecond') !== draft.startsAt + ':00.000'
    )
      return false;
  } catch {
    return false;
  }
  if (command.action !== 'create' || draft.mode !== 'SERIES') return ids.length === 1;
  return (
    typeof seriesId === 'string' &&
    isMemberId(seriesId) &&
    !ids.includes(seriesId) &&
    ids.length === draftSchedule(draft, draft.startsAt!.slice(0, 10)).periods?.length
  );
}

function verify(
  result: unknown,
  command: ActivityCommand,
  draft: PreviewActivityDraft
): Published | { id: string } {
  const row = result as Partial<Published> & { version?: number };
  if (
    row &&
    typeof row.id === 'string' &&
    isMemberId(row.id) &&
    (!('id' in command) || !command.id || row.id === command.id)
  ) {
    if (command.action === 'template-remove') return { id: row.id };
    if (command.action === 'template-save') {
      if (Number.isSafeInteger(row.version) && row.version! > (command.version ?? 0)) return { id: row.id };
    } else if (
      Number.isSafeInteger(row.scheduleVersion) &&
      row.scheduleVersion! > (command.action === 'edit' ? command.scheduleVersion : 0) &&
      receiptMatches(row, draft, command)
    ) {
      return row as Published;
    }
  }
  throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '暂时无法确认保存结果，请重试。' });
}

// Receipts belong to one account and this dialog. A lost template response
// must not accidentally become a second activity, or vice versa.
export function activityWriter(owner: string, send: Write = apiWrite) {
  const receipts = new Map<string, { body: string; requestId: string }>();
  return async (viewer: string, command: ActivityCommand, draft: PreviewActivityDraft, options: Options) => {
    options.signal.throwIfAborted();
    if (owner !== viewer || !isMemberId(viewer)) invalid('账号已变更，请重新打开活动。');
    const { action, ...fields } = command;
    let body: object = fields;
    if (action === 'edit' && draft.mode === 'SERIES') {
      if (!isDraftSeries(draft) || !draft.startsAt) invalid('请选择有效的本期开始时间。');
      body = { ...fields, draft: descriptionFields(draft) };
    } else if (action !== 'template-remove') {
      const params = command.action === 'create' ? createFields(viewer, command) : fields;
      const state = activityPayload(draft, options.cover ? '' : draft.artwork);
      const uploaded = await options.cover?.run(viewer, {
        signal: options.signal,
        onProgress: options.onProgress
      });
      options.signal.throwIfAborted();
      if (options.cover && !uploaded?.[0]?.preview) invalid('未收到封面，请重试上传。');
      body = { ...params, draft: uploaded ? activityPayload(state, uploaded[0]!.preview) : state };
    }
    const serialized = JSON.stringify(body);
    const pending = receipts.get(action);
    const requestId = pending?.body === serialized ? pending.requestId : crypto.randomUUID();
    receipts.set(action, { body: serialized, requestId });
    const result = await send('activities/' + action, body, requestId);
    options.signal.throwIfAborted();
    const accepted = verify(result, command, draft);
    receipts.delete(action);
    return accepted;
  };
}
