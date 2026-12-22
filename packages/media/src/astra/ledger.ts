import { createHash, randomUUID } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { getDatabase, lock, transaction, type Tx, type MediaAsset, type MediaPart } from '@artzoo/db/astra';
import { AccountError, beijingDateKey } from '@artzoo/domain';
import { filePartMissing, readFilePart, rootIdentity, writeFilePart, type FileProof } from './files.js';
import type { processImage } from './processor.js';

const variants = ['original', 'preview', 'thumbnail'] as const;
type Image = Awaited<ReturnType<typeof processImage>>;
export type Upload = {
  ownerId: string;
  requestId: string;
  fingerprint: string;
  kind: string;
  uploaded: number;
};
type Asset = MediaAsset & { parts: MediaPart[] };
type Confirm = (tx: Tx) => Promise<void>;
const day = 86400000;
const gb = 1_000_000_000;
export const hashBytes = (part: Buffer) => createHash('sha256').update(part).digest('hex');

function limit(key: string, fallback: number) {
  const input = process.env[key];
  if (input === undefined) return fallback;
  const value = Number(input);
  if (!/^[1-9]\d*$/.test(input) || !Number.isSafeInteger(value)) throw Error('MEDIA_CONFIGURATION');
  return value;
}
export async function usage(tx: Tx, ownerId: string, at: Date) {
  const space = await tx.mediaAsset.aggregate({
    where: { stage: { not: 'REMOVED' } },
    _sum: { bytes: true }
  });
  const today = await tx.mediaAsset.aggregate({
    where: { ownerId, day: beijingDateKey(at) },
    _sum: { uploaded: true }
  });
  return {
    occupied: space._sum.bytes ?? 0,
    capacity: Math.min(limit('ASTRA_MEDIA_TOTAL_BYTES', 10 * gb), 10 * gb),
    uploaded: today._sum.uploaded ?? 0,
    allowance: limit('ASTRA_MEDIA_DAY_BYTES', 2 * gb)
  };
}

export function proof(part: MediaPart, generation: string): FileProof {
  if (!part.identity) throw Error('MEDIA_IDENTITY_MISSING');
  return { id: part.id, generation, bytes: part.bytes, hash: part.hash, identity: part.identity };
}

export async function registeredRoot(tx: Tx, identity?: string) {
  const where = { name: 'primary' };
  const found = await tx.mediaRoot.findUnique({ where });
  if (!found || (identity && found.identity !== identity)) throw Error('MEDIA_ROOT_CHANGED');
  return found.identity;
}
async function checkRoot(tx: Tx, identity: string, empty: boolean) {
  const name = 'primary';
  const prior = await tx.mediaRoot.findUnique({ where: { name } });
  if (prior) {
    if (prior.identity !== identity) throw Error('MEDIA_ROOT_CHANGED');
    return;
  }
  if (!empty || (await tx.mediaAsset.findFirst({ select: { id: true } })))
    throw Error('MEDIA_ROOT_UNREGISTERED');
  await tx.mediaRoot.create({ data: { name, identity } });
}
function conflict(): never {
  throw new AccountError('CONFLICT', '上传编号已使用，或图片仍在处理中，请稍后重试。', 409);
}
function quota(message: string): never {
  throw new AccountError('MEDIA_QUOTA', message, 409);
}
function matchPrior(row: Asset, input: Upload) {
  if (
    row.fingerprint !== input.fingerprint ||
    row.releasedAt ||
    (row.stage !== 'READY' && row.stage !== 'WRITING') ||
    (row.expiresAt && row.expiresAt.getTime() <= Date.now())
  )
    conflict();
  return row;
}
const whereUpload = ({ ownerId, requestId }: Upload) => ({ ownerId_requestId: { ownerId, requestId } });
export async function priorUpload(tx: Tx, input: Upload) {
  const prior = await tx.mediaAsset.findUnique({ where: whereUpload(input), include: { parts: true } });
  return prior ? matchPrior(prior, input) : null;
}

async function reserve(input: Upload, output: Image, root: string, confirm: Confirm) {
  const parts = variants.map((variant) => ({
    id: randomUUID(),
    variant,
    bytes: output[variant].length,
    hash: hashBytes(output[variant])
  }));
  const bytes = parts.reduce((sum, p) => p.bytes + sum, 0);
  const empty =
    !(await getDatabase().mediaRoot.findFirst({ select: { name: true } })) &&
    !(await readdir(/* turbopackIgnore: true */ process.env.ASTRA_MEDIA_ROOT!)).length;
  return transaction(async (tx) => {
    await confirm(tx);
    await lock(tx, 'media:budget');
    await checkRoot(tx, root, empty);
    const current = await priorUpload(tx, input);
    const now = new Date();
    const retryAt = new Date(now.getTime() + 120000);
    if (current) {
      if (current.stage === 'READY') return current;
      if (
        (current.retryAt && current.retryAt > now) ||
        current.parts.length !== 3 ||
        !parts.every((p) => current.parts.some((x) => x.variant === p.variant && x.hash === p.hash))
      )
        conflict();
      return tx.mediaAsset.update({
        where: { id: current.id, stage: 'WRITING' },
        data: { retryAt },
        include: { parts: true }
      });
    }
    const state = await usage(tx, input.ownerId, now);
    if (state.uploaded + input.uploaded > state.allowance) quota('今日上传额度不足，请明天再试。');
    if (state.occupied + bytes > state.capacity) quota('站点图片空间不足，请联系管理员。');
    // ADR-0004 restores all live components in a single, bounded operation.
    const active = await tx.mediaAsset.count({ where: { stage: { not: 'REMOVED' } } });
    if ((active + 1) * variants.length > 10_000) quota('图片数量将超出完整恢复上限，请联系管理员。');
    const { mime, width, height, frames, crop } = output;
    return tx.mediaAsset.create({
      data: {
        ...input,
        mime,
        width,
        height,
        frames,
        crop,
        bytes,
        day: beijingDateKey(now),
        generation: randomUUID(),
        createdAt: now,
        retryAt,
        expiresAt: new Date(now.getTime() + day),
        parts: { create: parts }
      },
      include: { parts: true }
    });
  });
}

export async function persist(input: Upload, output: Image, confirm: Confirm) {
  const root = await rootIdentity();
  const asset = await reserve(input, output, root, confirm);
  if (asset.stage === 'READY') return asset;
  const { id, generation, retryAt } = asset;
  const lease = { id, stage: 'WRITING' as const, retryAt };
  const db = getDatabase();
  try {
    for (const part of asset.parts) {
      if (part.identity && !(await filePartMissing(part.id, root))) {
        await readFilePart(proof(part, generation), root);
        continue;
      }
      const data = output[part.variant as (typeof variants)[number]];
      await writeFilePart(part.id, generation, data, root, async (prepared) => {
        if (prepared.bytes !== part.bytes || prepared.hash !== part.hash)
          throw Error('MEDIA_CONTENT_CHANGED');
        await db.mediaPart.update({
          where: { id: part.id, media: lease, removedAt: null },
          data: { identity: prepared.identity }
        });
      });
    }
    return await transaction(async (tx) => {
      await confirm(tx);
      await lock(tx, 'media:' + id);
      await registeredRoot(tx, root);
      return tx.mediaAsset.update({
        where: { ...lease, parts: { every: { identity: { not: null } } } },
        data: { stage: 'READY', retryAt: null }
      });
    });
  } catch (error) {
    // A failed or lost commit never unlinks files. A retry either gets READY or resumes this reservation.
    await db.mediaAsset.updateMany({ where: lease, data: { retryAt: new Date() } }).catch(() => undefined);
    throw error;
  }
}
