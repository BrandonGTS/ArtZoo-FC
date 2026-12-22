import type { Album, Tx } from '@artzoo/db/astra';
import { choice, forbidden, reject, text, type Actor, type Input } from '../contract';

export const catalogLock = 'album-catalog';
export const categories = ['活动', '摄影', '日常', '线下'] as const;
const modes = {
  creator: '仅创建者上传',
  community: '成员与朋友共同上传',
  activity: '有效报名参与者上传'
};
export const manager = (actor: Actor | null) => actor?.role === 'ADMIN' || actor?.role === 'SUPER_ADMIN';
export const audience = (visibility: string) =>
  visibility === 'PUBLIC' ? ('PUBLIC' as const) : ('SIGNED' as const);

export function settings(input: Input, attachment?: { id: string; name: string }) {
  const category = choice(input.category, categories, 'category');
  const visibility = choice(input.visibility, ['PUBLIC', 'MEMBERS'] as const, 'visibility');
  const uploadMode = choice(input.uploadMode, ['creator', 'community', 'activity'] as const, 'uploadMode');
  const uploadsClosed = input.uploadsClosed ?? false;
  if (typeof uploadsClosed !== 'boolean')
    reject('VALIDATION_ERROR', '请选择上传状态。', 400, 'uploadsClosed');
  if (!attachment && (input.activityId !== undefined || uploadMode === 'activity')) forbidden();
  const automatic =
    attachment && (input.name === undefined || input.name === '' || input.name === attachment.name);
  return {
    name: automatic ? attachment.name : text(input.name, 'name', 100),
    description: text(input.description ?? '', 'description', 2000, 0),
    category,
    visibility,
    uploadMode,
    uploadsClosed
  };
}

export async function permissions(tx: Tx, album: Album, actor: Actor | null) {
  const creator = actor?.id === album.creatorId;
  const admin = manager(actor);
  const hasContributors = !!(await tx.albumPhoto.findFirst({
    where: { albumId: album.id, uploaderId: { not: album.creatorId } },
    select: { id: true }
  }));
  const { uploadsClosed, uploadMode } = album;
  const canUpload =
    !!actor &&
    !uploadsClosed &&
    (uploadMode === 'community' ||
      (uploadMode === 'creator' && creator) ||
      (uploadMode === 'activity' &&
        !!album.activityId &&
        !!(await tx.registration.findFirst({
          where: {
            accountId: actor.id,
            activityId: album.activityId,
            endedAt: null,
            activity: { canceledAt: null },
            account: { disabledAt: null }
          },
          select: { id: true }
        }))));
  return {
    canEdit: creator,
    canDelete: creator && !hasContributors,
    canModerate: admin && !creator,
    canSetCover: creator,
    canFeature: admin && album.visibility === 'PUBLIC',
    hasContributors,
    canUpload,
    uploadPermission: uploadsClosed ? '已暂停上传' : modes[uploadMode as keyof typeof modes]
  };
}
