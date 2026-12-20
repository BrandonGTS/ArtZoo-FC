import type { PreviewAccess } from '../../../apps/web/app/preview/profile/preview-access';
import type { Album } from './album-projection';

export type PhotoRef = { albumId: string; photoId: string };
export type FeatureAction = 'add' | 'remove' | 'up' | 'down';
type Selection = PhotoRef & { followCover?: boolean };

export function samePhoto(a: PhotoRef, b: PhotoRef) {
  return a.albumId === b.albumId && a.photoId === b.photoId;
}

function source(albums: Album[], ref: PhotoRef) {
  const album = albums.find((a) => a.id === ref.albumId && a.visibility === 'PUBLIC');
  const photo = album?.photos.find((p) => p.id === ref.photoId);
  if (album && photo && 'url' in photo) return { album, photo };
}

// Only the starting examples follow a cover. An explicit pick always refers to that photo.
export function initialFeatures(albums: Album[]): Selection[] {
  return albums.flatMap((album) => {
    if (!album.coverPhotoId) return [];
    const ref = { albumId: album.id, photoId: album.coverPhotoId };
    return source(albums, ref) ? [{ ...ref, followCover: true }] : [];
  });
}

export function retainFeatures(albums: Album[], picks: Selection[]) {
  return picks.flatMap((pick) => {
    const item = source(albums, pick);
    if (!item) return [];
    if (!pick.followCover || item.album.coverPhotoId === pick.photoId) return [pick];
    const photoId = item.album.coverPhotoId;
    if (!photoId) return [];
    const next = { ...pick, photoId };
    return source(albums, next) && !picks.some((p) => samePhoto(p, next)) ? [next] : [];
  });
}

export function changeFeature(
  albums: Album[],
  picks: Selection[],
  access: PreviewAccess,
  ref: PhotoRef,
  action: FeatureAction
) {
  if (!access.admin || !source(albums, ref)) return picks;
  const index = picks.findIndex((p) => samePhoto(p, ref));
  if (action === 'add')
    return index >= 0 ? picks : [...picks, { albumId: ref.albumId, photoId: ref.photoId }];
  if (index < 0) return picks;
  if (action === 'remove') return picks.filter((_, i) => i !== index);
  const to = index + (action === 'up' ? -1 : 1);
  if (!picks[to]) return picks;
  const next = picks.slice();
  [next[index], next[to]] = [picks[to]!, picks[index]!];
  return next;
}

export function featuredSlides(albums: Album[], picks: Selection[]) {
  return picks.flatMap((pick) => {
    const item = source(albums, pick);
    if (!item) return [];
    const { album, photo } = item;
    return [
      {
        ...pick,
        name: album.name,
        caption: photo.name,
        count: album.photos.length,
        artwork: photo.url,
        key: album.id + ':' + photo.id
      }
    ];
  });
}
