import { isMemberId as isUuid } from '@artzoo/domain';
import type { AlbumSummary, AlbumPhoto } from './album-preview-data';

export type PhotoRef = { albumId: string; photoId: string };
export type FeatureAction = 'add' | 'remove' | 'up' | 'down';
export type FeaturedSlide = PhotoRef & {
  name: string;
  caption: string;
  count: number;
  artwork: string;
  thumbnail: string;
  key: string;
};
export type Featured = { items: FeaturedSlide[]; version: number };
export type SetFeatured = (ref: PhotoRef, action: FeatureAction) => Promise<boolean>;

export function samePhoto(a: PhotoRef, b: PhotoRef) {
  return a.albumId === b.albumId && a.photoId === b.photoId;
}

const uuid = (id: string) => typeof id === 'string' && isUuid(id);
function mediaId(url: string, variant: string) {
  const match =
    typeof url === 'string' && /^\/api\/astra\/media\/([0-9a-f-]+)\/(preview|thumbnail)$/.exec(url);
  return match && match[2] === variant && uuid(match[1]!) ? match[1] : undefined;
}

export function validFeatured(board: Featured) {
  if (!Number.isSafeInteger(board?.version) || board.version < 0 || !Array.isArray(board.items)) return false;
  const seen = new Set<string>();
  return board.items.every((item) => {
    if (
      !uuid(item?.albumId) ||
      !uuid(item.photoId) ||
      item.key !== item.albumId + ':' + item.photoId ||
      seen.has(item.photoId)
    )
      return false;
    seen.add(item.photoId);
    const id = mediaId(item.artwork, 'preview');
    return (
      !!id &&
      id === mediaId(item.thumbnail, 'thumbnail') &&
      typeof item.name === 'string' &&
      typeof item.caption === 'string' &&
      Number.isSafeInteger(item.count) &&
      item.count > 0
    );
  });
}

export function selectableAlbums(items: AlbumSummary[]) {
  return items.filter((item) => item.visibility === 'PUBLIC' && item.count > 0 && uuid(item.id));
}

export function selectablePhotos(items: AlbumPhoto[], albumId: string) {
  return items.filter(
    (item) => item.albumId === albumId && uuid(item.id) && mediaId(item.thumbnail, 'thumbnail')
  );
}

export function publicAlbumsPath(query: string, page: number) {
  return (
    'albums?' +
    new URLSearchParams({ page: String(page), category: '全部', q: query.trim(), publicOnly: '1' })
  );
}
export function publicPhotosPath(albumId: string, page: number) {
  return 'albums/photos?' + new URLSearchParams({ id: albumId, page: String(page), publicOnly: '1' });
}
export function featuredPath(ref: PhotoRef, photo = false) {
  const path = '/album/' + encodeURIComponent(ref.albumId);
  return photo ? path + '?photoId=' + encodeURIComponent(ref.photoId) : path;
}

export function canFeature(items: FeaturedSlide[], ref: PhotoRef, action: FeatureAction) {
  if (!uuid(ref?.albumId) || !uuid(ref.photoId)) return false;
  const index = items.findIndex((item) => samePhoto(item, ref));
  if (action === 'add') return !items.some((item) => item.photoId === ref.photoId);
  return (
    index >= 0 &&
    (action === 'remove' || (action === 'up' && index > 0) || (action === 'down' && index + 1 < items.length))
  );
}

// Derive the announcement and next keyboard target from the board the admin acted on.
export function featureResult(items: FeaturedSlide[], ref: PhotoRef, action: FeatureAction) {
  if (!canFeature(items, ref, action)) return;
  const index = items.findIndex((item) => samePhoto(item, ref));
  if (action === 'remove') {
    return {
      focus: (items[index + 1] ?? items[index - 1])?.photoId,
      message: '已移出精选，原照片仍在相册中'
    };
  }
  const position = action === 'add' ? items.length + 1 : index + (action === 'up' ? 0 : 2);
  return {
    focus: ref.photoId,
    message: (action === 'add' ? '已加入首页精选，排在第 ' : '已移到第 ') + position + ' 张'
  };
}

type FeatureRequest = PhotoRef & { action: FeatureAction; version: number };
export function createFeatureWriter(
  write: (body: FeatureRequest, requestId: string) => Promise<{ version: number }>
) {
  let retry: { key: string; requestId: string } | undefined;
  let sending = false;
  return async (board: Featured, ref: PhotoRef, action: FeatureAction) => {
    if (sending || !canFeature(board.items, ref, action)) return false;
    const body = { albumId: ref.albumId, photoId: ref.photoId, version: board.version, action };
    const key = JSON.stringify(body);
    if (retry?.key !== key) retry = { key, requestId: crypto.randomUUID() };
    sending = true;
    try {
      const saved = await write(body, retry.requestId);
      if (saved?.version === board.version) {
        retry = undefined;
        return false;
      }
      if (saved?.version !== board.version + 1) throw new Error('无法确认精选照片是否更新。');
      retry = undefined;
      return true;
    } finally {
      sending = false;
    }
  };
}

export function slideKey(key: string, current: number, length: number) {
  if (length < 2) return;
  if (key === 'ArrowRight') return (current + 1) % length;
  if (key === 'ArrowLeft') return (current + length - 1) % length;
  if (key === 'Home') return 0;
  if (key === 'End') return length - 1;
}

export function visibleSlides(active: number, previous: number | null, reduceMotion: boolean) {
  return reduceMotion || previous === null || previous === active ? [active] : [previous, active];
}
