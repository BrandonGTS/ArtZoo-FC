import type { AlbumVisibility } from '../../../content/album-publicity';
export const albumChanged = 'astra:album-change';
export const albumCategories = ['活动', '摄影', '日常', '线下'] as const;
export const categories = ['全部', ...albumCategories].map((label) => ({ key: label, label }));
export type AlbumDraft = {
  name: string;
  description: string;
  category: (typeof albumCategories)[number];
  visibility: AlbumVisibility;
  uploadMode: 'creator' | 'community' | 'activity';
  uploadsClosed: boolean;
  activityId?: string;
};
export type AlbumSummary = Omit<AlbumDraft, 'description'> & {
  id: string;
  date: string;
  creator: string;
  creatorId?: string;
  version: number;
  count: number;
  coverUrl?: string;
  activityTitle?: string;
  activityStartsAt?: string;
  periodNumber?: number;
  coverPhotoId: string | null;
  color: string;
};
export type Album = AlbumSummary &
  AlbumDraft & {
    canEdit: boolean;
    canDelete: boolean;
    canModerate: boolean;
    canUpload: boolean;
    canSetCover: boolean;
    canFeature: boolean;
    hasContributors: boolean;
    uploadPermission: string;
  };
export type AlbumPhoto = {
  id: string;
  albumId: string;
  albumName: string;
  name: string;
  url: string;
  thumbnail: string;
  uploader?: string;
  canDelete: boolean;
  canModerate: boolean;
  position: number;
};
export type PreviewPhoto = { id: string; uploader?: string; thumbnail?: string } & (
  { color: string; ratio: number } | { url: string; name: string }
);
export function previewPhotoName(photo: PreviewPhoto, index: number) {
  return 'url' in photo ? photo.name : `第 ${index + 1} 张照片`;
}
export type PreviewAlbum = Album & { photos: AlbumPhoto[] };
type Page<T> = { items: T[]; page: number; total: number; totalPages: number };
export type AlbumPage = Page<AlbumSummary>;
export type PhotoPage = Page<AlbumPhoto> & { missing: boolean };
