import { ALBUM_VISIBILITY_LABELS, type AlbumVisibility } from '../../../content/album-publicity';
import type { PreviewAccess } from '../profile/preview-access';
import type { Viewer } from '../profile/preview-identity';
import { formatPreviewMonthDay } from '../preview-format';

const albumCategories = ['活动', '摄影', '日常', '线下'] as const;
export const categories = ['全部', ...albumCategories].map((label) => ({ key: label, label }));
const uploadPermissions = {
  activity: '有效报名参与者上传',
  creator: '仅创建者上传',
  community: '成员与朋友共同上传'
};
const colors = ['var(--photo)', 'var(--cover)', 'var(--line)', 'var(--wish)'];
const ratios = [1.5, 0.75, 1, 16 / 9, 2 / 3];

type AlbumSample = {
  artwork?: string;
  name: string;
  category: (typeof albumCategories)[number];
  date: { month: number; day: number };
  count: number;
  color: string;
  creator: string;
  visibility?: AlbumVisibility;
  uploadMode?: keyof typeof uploadPermissions;
  creatorId?: Viewer;
  activityId?: string;
};

function publicAlbum(name: string, creator: string, day: number, cover: string): AlbumSample {
  return {
    name,
    creator,
    category: '活动',
    date: { month: 11, day },
    count: 3,
    artwork: `/artzoo/preview/activities/${cover}.webp`,
    color: 'var(--photo)',
    visibility: 'PUBLIC'
  };
}

const samples: AlbumSample[] = [
  {
    name: '部队周年合影',
    category: '活动',
    date: { month: 11, day: 14 },
    count: 18,
    color: 'var(--cover)',
    creator: '白榆'
  },
  {
    name: '海边散步',
    category: '摄影',
    date: { month: 10, day: 28 },
    count: 12,
    color: 'var(--photo)',
    creator: '白桃乌龙',
    creatorId: 'owner',
    artwork: '/artzoo/preview/profile/sunset.webp',
    visibility: 'PUBLIC',
    uploadMode: 'creator'
  },
  {
    name: '零式首通',
    category: '活动',
    date: { month: 10, day: 20 },
    count: 24,
    color: 'var(--line)',
    creator: '雾灯',
    uploadMode: 'activity',
    activityId: 'raid-workshop'
  },
  {
    name: '部队小屋',
    artwork: '/artzoo/preview/activities/guild-courtyard.webp',
    category: '日常',
    date: { month: 10, day: 5 },
    count: 16,
    color: 'color-mix(in srgb, var(--photo) 64%, var(--wish))',
    creator: '椿'
  },
  {
    name: '秋日桌游聚会',
    category: '线下',
    date: { month: 9, day: 27 },
    count: 15,
    color: 'var(--wish)',
    creator: '南枝'
  },
  {
    name: '伊修加德的雪夜',
    category: '摄影',
    date: { month: 9, day: 19 },
    count: 22,
    color: 'var(--line)',
    creator: '霜桥',
    uploadMode: 'creator'
  },
  {
    name: '第一次出海钓鱼',
    artwork: '/artzoo/preview/activities/night-fishing.webp',
    category: '日常',
    date: { month: 9, day: 13 },
    count: 10,
    color: 'var(--photo)',
    creator: '木舟'
  },
  {
    name: '藏宝图之夜',
    artwork: '/artzoo/preview/activities/treasure-maps.webp',
    category: '活动',
    date: { month: 9, day: 6 },
    count: 20,
    color: 'var(--cover)',
    creator: '白榆'
  },
  {
    name: '周末咖啡小聚',
    category: '线下',
    date: { month: 8, day: 30 },
    count: 8,
    color: 'var(--line)',
    creator: '南枝'
  },
  {
    name: '拉诺西亚的日出',
    category: '摄影',
    date: { month: 8, day: 24 },
    count: 14,
    color: 'var(--wish)',
    creator: '霜桥'
  },
  {
    name: '金碟游乐场的一天',
    category: '日常',
    date: { month: 8, day: 16 },
    count: 17,
    color: 'var(--photo)',
    creator: '椿'
  },
  {
    name: '夏夜坐骑巡游',
    category: '活动',
    date: { month: 8, day: 9 },
    count: 26,
    color: 'var(--line)',
    creator: '雾灯'
  },
  {
    name: '夏日同城聚餐',
    category: '线下',
    date: { month: 8, day: 2 },
    count: 12,
    color: 'var(--cover)',
    creator: '南枝'
  },
  { ...publicAlbum('庭院里的午后', '椿', 12, 'guild-courtyard'), category: '日常', count: 6 },
  publicAlbum('星空下的约定', '松枝', 6, 'stargazing'),
  { ...publicAlbum('海钓之夜', '浅湾', 28, 'night-fishing'), uploadMode: 'activity', activityId: 'fishing' }
];

export type PreviewPhoto = { id: string; uploader?: Viewer } & (
  { color: string; ratio: number } | { url: string; name: string }
);

export function previewPhotoName(photo: PreviewPhoto, index: number) {
  return 'url' in photo ? photo.name : `第 ${index + 1} 张照片`;
}

const scenery = ['pier', 'bay', 'flowers', 'wave', 'welcome'];

export function createPreviewAlbums() {
  return samples.map(({ count, visibility = 'MEMBERS', uploadMode = 'community', ...sample }) => {
    const photos: PreviewPhoto[] = Array.from({ length: count }, (_, index) => {
      const id = String(index + 1);
      if (index === 0 && sample.artwork) return { id, name: sample.name, url: sample.artwork };
      const picture = visibility === 'PUBLIC' && scenery[index - 1];
      if (picture) return { id, name: `第 ${id} 张照片`, url: `/artzoo/preview/profile/${picture}.webp` };
      return {
        id,
        color: index === 0 ? sample.color : (colors[index % colors.length] ?? sample.color),
        ratio: ratios[index % ratios.length] ?? 1
      };
    });
    return {
      ...sample,
      date: formatPreviewMonthDay(sample.date),
      visibility,
      uploadMode,
      coverPhotoId: photos[0]?.id ?? null,
      photos
    };
  });
}

type Album = ReturnType<typeof createPreviewAlbums>[number];

export function visibleAlbums(all: Album[], signed: boolean) {
  return signed ? all : all.filter((album) => album.visibility === 'PUBLIC');
}

export function albumForViewer(album: Album, viewer: Viewer, access: PreviewAccess, registered: boolean) {
  const creator = access.signed && album.creatorId === viewer;
  return {
    ...album,
    visibility: ALBUM_VISIBILITY_LABELS[album.visibility],
    uploadPermission: uploadPermissions[album.uploadMode],
    canUpload:
      access.signed &&
      (album.uploadMode === 'activity' ? registered : creator || album.uploadMode === 'community'),
    canSetCover: creator,
    canDelete: creator,
    canModerate: access.admin,
    photos: album.photos.map((photo) => ({
      ...photo,
      canDelete: creator || (access.signed && photo.uploader === viewer)
    }))
  };
}

export type PreviewAlbum = ReturnType<typeof albumForViewer>;
