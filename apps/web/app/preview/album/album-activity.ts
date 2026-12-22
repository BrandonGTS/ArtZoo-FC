import { beijingDateKey, isMemberId } from '@artzoo/domain';
import { AccountApiError } from '../../../components/account/api';
import { apiRead } from '../client';
import { formatPreviewDateTime } from '../preview-format';
import type { Album, AlbumDraft, AlbumSummary } from './album-preview-data';

export type LinkableActivity = {
  id: string;
  title: string;
  startsAt: string;
  periodNumber?: number;
  scene: 'GAME' | 'OFFLINE';
};

export type ActivityOptions = { items: LinkableActivity[]; next?: string };
const uuid = (value?: string) => typeof value === 'string' && isMemberId(value);

function valid(item: LinkableActivity) {
  return (
    uuid(item?.id) &&
    typeof item.title === 'string' &&
    !!item.title.trim() &&
    (item.scene === 'GAME' || item.scene === 'OFFLINE') &&
    typeof item.startsAt === 'string' &&
    Number.isFinite(Date.parse(item.startsAt)) &&
    (item.periodNumber === undefined ||
      (Number.isInteger(item.periodNumber) && item.periodNumber >= 1 && item.periodNumber <= 10))
  );
}

export function activityOptionsPath(previous?: ActivityOptions) {
  return 'albums/linkable' + (previous?.next ? '?cursor=' + encodeURIComponent(previous.next) : '');
}

export async function readActivityOptions(
  path: string,
  signal: AbortSignal,
  previous?: ActivityOptions,
  read = apiRead
) {
  signal.throwIfAborted();
  const page = await read<ActivityOptions>(path, signal);
  signal.throwIfAborted();
  const seen = new Set(previous?.items.map((item) => item.id));
  const add = (item: LinkableActivity) => {
    if (!valid(item) || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  };
  if (
    !Array.isArray(page?.items) ||
    page.items.length > 100 ||
    !page.items.every(add) ||
    (page.next !== undefined && (!uuid(page.next) || page.next !== page.items.at(-1)?.id))
  ) {
    throw new AccountApiError({ code: 'SERVICE_UNAVAILABLE', message: '暂时无法确认活动列表，请重新读取。' });
  }
  return { items: [...(previous?.items ?? []), ...page.items], next: page.next };
}

export function activityLabel(item: LinkableActivity) {
  const time = beijingDateKey(item.startsAt) + ' ' + formatPreviewDateTime(item.startsAt).time;
  return [time, item.periodNumber && '第 ' + item.periodNumber + ' 期', item.title]
    .filter(Boolean)
    .join(' · ');
}

export function albumActivity(album: AlbumSummary): LinkableActivity | undefined {
  const { activityId: id, activityTitle: title, activityStartsAt: startsAt, periodNumber } = album;
  if (!id || !title || !startsAt) return;
  const item: LinkableActivity = {
    id,
    title,
    startsAt,
    periodNumber,
    scene: album.category === '线下' ? 'OFFLINE' : 'GAME'
  };
  return valid(item) ? item : undefined;
}

export const automaticName = (activity: LinkableActivity) => '活动关联 - ' + activity.title;

export function albumFields(draft: AlbumDraft, choice?: LinkableActivity, album?: Album) {
  const name = draft.name.trim();
  if (album?.activityId) {
    return {
      ...draft,
      name,
      activityId: album.activityId,
      category: album.category,
      uploadMode: album.uploadMode
    };
  }
  if (!album && choice) {
    return {
      ...draft,
      name: name || automaticName(choice),
      activityId: choice.id,
      category: choice.scene === 'OFFLINE' ? ('线下' as const) : ('活动' as const),
      uploadMode: 'activity' as const
    };
  }
  return { ...draft, name };
}

export function albumAccessLabel({ visibility, uploadMode, uploadsClosed }: AlbumDraft) {
  const audience = visibility === 'PUBLIC' ? '公开可见' : '仅成员可见';
  const upload = {
    creator: '仅创建者上传',
    community: '成员与朋友共同上传',
    activity: '仅本期有效报名者上传'
  };
  return audience + ' · ' + (uploadsClosed ? '已暂停上传' : upload[uploadMode]);
}

export function albumNameTooLong(name: string, choice?: LinkableActivity, album?: Album) {
  if (Array.from(name).length <= 100) return false;
  return album ? !album.activityId || name !== album.name : !choice || name !== automaticName(choice);
}

// Recheck a linked period before transferring any bytes from an old tab.
// The final write still checks the actor and active registration under lock.
export async function checkActivityUpload(album: Album, signal: AbortSignal, read = apiRead) {
  if (!album.activityId) return;
  signal.throwIfAborted();
  const latest = await read<Album>('albums/detail?id=' + encodeURIComponent(album.id), signal);
  signal.throwIfAborted();
  if (
    latest?.id !== album.id ||
    latest.activityId !== album.activityId ||
    latest.canUpload !== true ||
    latest.uploadsClosed !== false
  )
    throw new AccountApiError({ code: 'FORBIDDEN', message: '当前已不能向这期活动相册上传照片。' });
}
