import { AccountError, invalid, profileRevision, validateMemberProfile } from '@artzoo/domain';
import { JOBS } from '../../../components/members/job-catalog';
import { cropPixels, type CropBounds, type CropView } from '../../../components/members/avatar-crop';
import { decodeAvatar } from '../../../components/members/avatar-source';
import { errorDetail } from '../client';
import { createImageBatch } from '../media-client';
import type { DirectoryMember } from '../members/directory';

export type ProfileUpload = ReturnType<typeof createImageBatch>;
type Position = { coverX: number; coverY: number };
export type SaveAttempt = { key: string; requestId: string };
const allowedJobs = new Set<string>(JOBS.map((job) => job.name));

export async function readProfileImage(file: File) {
  if (!/\.(?:jpe?g|png|webp)$/i.test(file.name) || file.size > 10 * 1024 * 1024)
    throw new Error('请选择不超过 10 MiB 的静态 JPG、PNG 或 WebP 图片。');
  return decodeAvatar(file, 10 * 1024 * 1024);
}

export function avatarUpload(owner: string, file: File, bitmap: CropBounds, view: CropView) {
  const { left, top, side } = cropPixels(bitmap, view);
  return createImageBatch(owner, [file], 'avatar', { left, top, size: side });
}

export function coverPosition({ coverX = 50, coverY = 50 }: Partial<Position> = {}) {
  return { coverX, coverY };
}

export function objectPosition(person: Partial<Position>) {
  const { coverX, coverY } = coverPosition(person);
  return coverX + '% ' + coverY + '%';
}

function profileFields(draft: DirectoryMember, version: number) {
  const result = validateMemberProfile({
    displayName: draft.name,
    gameRegion: draft.location[0],
    gameServer: draft.location[1],
    bio: draft.bio,
    commonJobs: draft.jobs,
    preferredPlaystyles: [],
    revision: version
  });
  const { displayName: name, bio, commonJobs: jobs, gameRegion, gameServer } = result;
  if (Array.from(bio).length > 1000 || /[\u0080-\u009f\u202a-\u202e\u2066-\u2069]/u.test(bio))
    invalid('bio', '简介最多 1000 字，不能含控制字符。');
  if (jobs.some((job) => !allowedJobs.has(job))) invalid('jobs', '请选择列表中的职业。');
  return { name, location: [gameRegion, gameServer], bio, jobs };
}

export function editFailure(error: unknown, writing: boolean) {
  const { code, message, fieldErrors } = error instanceof AccountError ? error : errorDetail(error);
  const field = Object.keys(fieldErrors ?? {})[0];
  return {
    message,
    field: field && ['displayName', 'gameLocation', 'bio'].includes(field) ? field : 'form',
    conflict: writing && code === 'CONFLICT' && !field
  };
}

// Only an editor's initial snapshot supplies the account, version and existing image.
// Local previews are kept out of both the write payload and its retry key.
export async function prepareProfile(
  initial: DirectoryMember,
  draft: DirectoryMember | Position,
  image: ProfileUpload | undefined,
  previous: SaveAttempt | undefined,
  signal: AbortSignal
) {
  signal.throwIfAborted();
  const { id, avatar, cover, membership } = initial;
  const version = profileRevision(initial.version);
  const fields = 'name' in draft ? profileFields(draft, version) : undefined;
  if (
    !fields &&
    ![draft.coverX, draft.coverY].every((n) => n !== undefined && Number.isInteger(n) && n >= 0 && n <= 100)
  )
    invalid('cover', '请在 0 到 100 之间调整封面位置。');
  const result = image ? (await image.run(id, { signal }))[0] : undefined;
  signal.throwIfAborted();
  const next = fields
    ? { id, membership, cover, version, ...fields, avatar: result?.preview ?? avatar }
    : { cover: result?.preview ?? cover, ...coverPosition(draft), version };
  const key = JSON.stringify(next);
  return { next, attempt: previous?.key === key ? previous : { key, requestId: crypto.randomUUID() } };
}
