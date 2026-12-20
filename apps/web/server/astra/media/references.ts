import { lock, lockAll, type MediaAsset, type MediaAudience, type Tx } from '@artzoo/db/astra';
import { conflict, forbidden, id, missing, reject } from '../contract';

export const kinds = [
  'avatar',
  'cover',
  'daily',
  'daily-reply',
  'album',
  'album-reply',
  'wish',
  'wish-reply',
  'activity',
  'prize'
] as const;
export type Kind = (typeof kinds)[number];
export type Variant = 'original' | 'preview' | 'thumbnail';
export const imageUrl = (uuid: string, variant: Variant = 'preview') =>
  '/api/astra/media/' + uuid + '/' + variant;
export function imageId(url: unknown): string {
  const m =
    typeof url === 'string' &&
    /^\/api\/astra\/media\/([0-9a-f-]+)\/(?:original|preview|thumbnail)$/.exec(url);
  if (!m) reject('VALIDATION_ERROR', '请选择本站已上传的图片。', 400, 'image');
  return id(m[1], 'image');
}
export function imageResult(asset: MediaAsset) {
  const { id, kind, width, height, frames } = asset;
  return {
    id,
    kind,
    width,
    height,
    frames,
    preview: imageUrl(id),
    thumbnail: imageUrl(id, 'thumbnail'),
    original: imageUrl(id, 'original')
  };
}
const week = 7 * 86400000;
export async function releaseIfUnused(tx: Tx, mediaId: string, keep = week) {
  if (await tx.mediaUse.findFirst({ where: { mediaId }, select: { id: true } })) return;
  const releasedAt = new Date();
  await tx.mediaAsset.update({
    where: { id: mediaId, stage: 'READY' },
    data: { releasedAt, expiresAt: new Date(releasedAt.getTime() + keep) }
  });
}

type Reference = {
  subject: string;
  targetId: string;
  ownerId: string;
  kind: Kind;
  audience: MediaAudience;
  original?: boolean;
  retention?: number;
};

// Only call inside the business transaction after checking its author and locking its subject.
// Cover/featured copies may be derived from an existing authorized album reference, never an arbitrary id.
export async function setImages(tx: Tx, ref: Reference, urls: readonly string[]) {
  const { subject, targetId, ownerId, kind, audience, original = false } = ref;
  const wanted = new Set(urls.map(imageId));
  if (wanted.size !== urls.length) reject('VALIDATION_ERROR', '同一张图片不能重复添加。');
  await lock(tx, 'image-subject:' + subject + ':' + targetId);
  const previous = await tx.mediaUse.findMany({ where: { subject, targetId }, select: { mediaId: true } });
  const all = [...new Set([...wanted, ...previous.map((p) => p.mediaId)])];
  await lockAll(
    tx,
    all.map((key) => 'media:' + key)
  );
  for (const mediaId of wanted) {
    const asset = await tx.mediaAsset.findUnique({
      where: { id: mediaId },
      select: { kind: true, ownerId: true, stage: true, releasedAt: true, expiresAt: true }
    });
    if (
      !asset ||
      asset.stage !== 'READY' ||
      asset.releasedAt ||
      (asset.expiresAt && asset.expiresAt <= new Date())
    )
      missing();
    if (asset.kind !== kind || (asset.ownerId !== ownerId && !previous.some((p) => p.mediaId === mediaId)))
      forbidden();
    const key = { mediaId, subject, targetId };
    await tx.mediaUse.upsert({
      where: { mediaId_subject_targetId: key },
      create: { ...key, audience, original },
      update: { audience, original }
    });
    if (asset.expiresAt) await tx.mediaAsset.update({ where: { id: mediaId }, data: { expiresAt: null } });
  }
  for (const { mediaId } of previous)
    if (!wanted.has(mediaId)) {
      await tx.mediaUse.delete({ where: { mediaId_subject_targetId: { mediaId, subject, targetId } } });
      await releaseIfUnused(tx, mediaId, ref.retention);
    }
}

export async function discard(tx: Tx, mediaId: string, ownerId: string) {
  await lock(tx, 'media:' + mediaId);
  const row = await tx.mediaAsset.findUnique({ where: { id: mediaId }, include: { refs: { take: 1 } } });
  if (!row) missing();
  if (row.ownerId !== ownerId) forbidden();
  if (row.refs.length || row.stage !== 'READY' || row.releasedAt) conflict('该图片已使用或不再可用。');
  await releaseIfUnused(tx, mediaId, 0);
  return { discarded: true };
}

/** The caller holds the parent content lock. Remove all its references in
 * bounded batches without touching another parent that still uses the asset. */
export async function detachImages(tx: Tx, subject: string, targetIds: readonly string[], keep = week) {
  for (let i = 0; i < targetIds.length; i += 400) {
    const targetId = { in: targetIds.slice(i, i + 400) };
    const where = { subject, targetId };
    const used = await tx.mediaUse.findMany({ where, select: { mediaId: true } });
    const ids = [...new Set(used.map((r) => r.mediaId))];
    if (!ids.length) continue;
    await lockAll(
      tx,
      ids.map((key) => 'media:' + key)
    );
    await tx.mediaUse.deleteMany({ where });
    const releasedAt = new Date();
    await tx.mediaAsset.updateMany({
      where: { id: { in: ids }, stage: 'READY', refs: { none: {} } },
      data: { releasedAt, expiresAt: new Date(releasedAt.getTime() + keep) }
    });
  }
}
