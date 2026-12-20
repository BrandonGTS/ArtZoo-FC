import { ALBUM_VISIBILITY_LABELS, type AlbumVisibility } from '../../../content/album-publicity';
import type { PreviewAccess } from '../profile/preview-access';
import { ownsActivity, type PreviewActivity } from '../activities/activities-preview-data';
import { registrationKey } from '../activities/activity-session';
import type { PersonalActivity } from '../activities/preview-activity-registrations';

export const albumCategories = ['活动', '摄影', '日常', '线下'] as const;
export const categories = ['全部', ...albumCategories].map((label) => ({ key: label, label }));
const uploadPermissions = {
  activity: '有效报名参与者上传',
  creator: '仅创建者上传',
  community: '成员与朋友共同上传'
};
export type PreviewPhoto = { id: string; uploader?: string } & (
  { color: string; ratio: number } | { url: string; name: string }
);

export function previewPhotoName(photo: PreviewPhoto, index: number) {
  return 'url' in photo ? photo.name : `第 ${index + 1} 张照片`;
}

export type Album = {
  id: string;
  name: string;
  description: string;
  category: (typeof albumCategories)[number];
  date: string;
  color: string;
  creator: string;
  creatorId?: string;
  activityId?: string;
  visibility: AlbumVisibility;
  uploadMode: keyof typeof uploadPermissions;
  uploadsClosed: boolean;
  hasContributors: boolean;
  photos: PreviewPhoto[];
  coverPhotoId: string | null;
};

export function memberPhotos(albums: Album[], memberId: string) {
  return albums.flatMap((album) =>
    album.photos.flatMap((photo) =>
      'url' in photo && photo.uploader === memberId
        ? [{ ...photo, id: album.id + ':' + photo.id, albumName: album.name }]
        : []
    )
  );
}

export function albumActivity(rows: PersonalActivity[], id?: string) {
  const linked = rows.find(({ activity }) => activity.id === id)?.activity;
  // A confirmed series shares its roster. Canceling one date need not cancel the other dates.
  const registered =
    !!linked &&
    rows.some(
      ({ activity, registration }) =>
        registration && activity.mode === linked.mode && registrationKey(activity) === registrationKey(linked)
    );
  return { activityTitle: linked?.title, registered };
}

export function visibleAlbums(all: Album[], signed: boolean) {
  return signed ? all : all.filter((album) => album.visibility === 'PUBLIC');
}

export function albumForViewer(album: Album, access: PreviewAccess, registered: boolean) {
  const creator = access.signed && album.creatorId === access.accountId;
  return {
    ...album,
    visibility: ALBUM_VISIBILITY_LABELS[album.visibility],
    uploadPermission: album.uploadsClosed ? '已暂停上传' : uploadPermissions[album.uploadMode],
    canUpload:
      access.signed &&
      !album.uploadsClosed &&
      (album.uploadMode === 'activity' ? registered : creator || album.uploadMode === 'community'),
    canSetCover: creator,
    canFeature: access.admin && album.visibility === 'PUBLIC',
    canEdit: creator,
    canDelete: creator && !album.hasContributors,
    canModerate: access.admin,
    photos: album.photos.map((photo) => ({
      ...photo,
      canDelete: creator || (access.signed && photo.uploader === access.accountId)
    }))
  };
}

export type PreviewAlbum = ReturnType<typeof albumForViewer>;

export type AlbumDraft = Pick<
  Album,
  'name' | 'description' | 'category' | 'visibility' | 'uploadMode' | 'uploadsClosed' | 'activityId'
>;

export function linkableActivities(activities: PreviewActivity[], albums: Album[], access: PreviewAccess) {
  return activities.filter(
    (a) =>
      ownsActivity(a, access.canHost ? access.accountId : null) &&
      !a.canceled &&
      (a.mode === 'SINGLE' || (a.period.number === 1 && !a.seriesCanceled)) &&
      !albums.some((item) => item.activityId === a.id)
  );
}
