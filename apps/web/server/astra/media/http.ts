import { createHash } from 'node:crypto';
import { lockShared, transaction, type Tx } from '@artzoo/db/astra';
import { readFilePart } from '@artzoo/media/astra/files';
import { persist, priorUpload, proof, registeredRoot } from '@artzoo/media/astra/ledger';
import { processImage, type Crop } from '@artzoo/media/astra/processor';
import { withUploadSlot } from '../../media/upload-gate';
import { choice, id, integer, missing, reject, signed, type Context } from '../contract';
import { failure, newContext, responseHeaders, validateOrigin } from '../http';
import { charge, writeLimit } from '../service';
import { readIdentity } from '../session';
import { imageResult, kinds, type Variant } from './references';

const mib = 1024 * 1024;
async function bytes(request: Request, limit: number) {
  const tooLarge = () => reject('PAYLOAD_TOO_LARGE', '图片超过大小限制。', 413);
  const reader = request.body?.getReader();
  if (!reader) reject('VALIDATION_ERROR', '文件不能为空。');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    if (Number(request.headers.get('content-length')) > limit) tooLarge();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        tooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  if (!size) reject('VALIDATION_ERROR', '文件不能为空。');
  return Buffer.concat(chunks, size);
}
function square(query: URLSearchParams): Crop | undefined {
  const parts = ['left', 'top', 'size'];
  if (!parts.some((p) => query.has(p))) return;
  function get(key: string, min = 0) {
    const value = query.get(key);
    if (!value || !/^\d{1,4}$/.test(value)) reject('VALIDATION_ERROR', '裁剪区域无效。');
    return integer(Number(value), key, min, 8192);
  }
  return { left: get('left'), top: get('top'), size: get('size', 1) };
}
async function accept(request: Request, ctx: Context, ownerId: string) {
  const kind = choice(ctx.query.get('kind'), kinds, 'kind');
  const ext = choice(
    ctx.query.get('ext'),
    ['jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'tiff', 'tif', 'bmp', 'mpo'] as const,
    'ext'
  );
  const requestId = id(request.headers.get('x-astra-request-id'), 'requestId');
  const crop = square(ctx.query);
  const profile = kind === 'avatar' || kind === 'cover';
  const input = await bytes(request, (profile ? 10 : 30) * mib);
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([kind, ext, crop]))
    .update(input)
    .digest('hex');
  const key = { ownerId, requestId, fingerprint, kind, uploaded: input.length };
  const confirm = async (tx: Tx) => {
    await readIdentity(tx, ctx);
    if (signed(ctx).id !== ownerId) reject('SESSION_CHANGED', '登录状态已变化，请刷新。', 401);
  };
  const previous = await transaction(async (tx) => {
    await confirm(tx);
    return priorUpload(tx, key);
  });
  if (previous?.stage === 'READY') return imageResult(previous);
  if (profile && !previous) await charge([{ key: 'profile-image:' + ownerId, seconds: 900, limit: 10 }]);
  const image = await processImage(input, kind, ext, crop);
  const asset = await persist(key, image, confirm);
  return imageResult(asset);
}

export async function upload(request: Request) {
  try {
    if (request.method !== 'POST') reject('METHOD_NOT_ALLOWED', '请求方法无效。', 405);
    validateOrigin(request, true);
    if (request.headers.get('content-type') !== 'application/octet-stream')
      reject('VALIDATION_ERROR', '请上传图片文件。', 415);
    const ctx = newContext(request);
    await transaction((tx) => readIdentity(tx, ctx));
    const ownerId = signed(ctx).id;
    const expected = request.headers.get('x-astra-viewer');
    if (expected !== null && expected !== ownerId)
      reject('SESSION_CHANGED', '账号已切换，请重新选择图片。', 409);
    await writeLimit(ctx.source, ownerId);
    const data = await withUploadSlot(() => accept(request, ctx, ownerId));
    return Response.json({ ok: true, data }, { headers: ctx.headers });
  } catch (error) {
    return failure(error);
  }
}

async function accessible(tx: Tx, ctx: Context, mediaId: string, variant: Variant) {
  await readIdentity(tx, ctx);
  await lockShared(tx, 'media:' + mediaId);
  const row = await tx.mediaAsset.findUnique({
    where: { id: mediaId },
    include: { parts: { where: { variant } }, refs: { select: { audience: true, original: true } } }
  });
  if (!row || row.stage !== 'READY' || row.releasedAt || (row.expiresAt && row.expiresAt <= new Date()))
    missing();
  const actor = ctx.actor;
  const owner = actor?.id === row.ownerId;
  const visible = row.refs.some((ref) => {
    if (variant === 'original' && !ref.original) return false;
    return (
      ref.audience === 'PUBLIC' ||
      (ref.audience === 'SIGNED' && !!actor) ||
      (ref.audience === 'MEMBER' && actor?.membership === 'MEMBER')
    );
  });
  const part = row.parts[0];
  if ((!owner && !visible) || !part || part.removingAt) missing();
  return {
    proof: proof(part, row.generation),
    root: await registeredRoot(tx),
    mime: variant === 'original' ? row.mime : 'image/webp'
  };
}

type ImagePath = { params: Promise<{ id: string; variant: string }> };
export async function readImage(request: Request, { params }: ImagePath) {
  try {
    const input = await params;
    const mediaId = id(input.id);
    const variant = choice(input.variant, ['preview', 'thumbnail', 'original'] as const, 'variant');
    const ctx = newContext(request);
    const authorize = (tx: Tx) => accessible(tx, ctx, mediaId, variant);
    const first = await transaction(authorize);
    const data = await readFilePart(first.proof, first.root);
    // Recheck the live references and session after disk I/O, outside the first transaction.
    const current = await transaction(authorize);
    if (first.proof.identity !== current.proof.identity || current.root !== first.root) missing();
    const headers = new Headers(responseHeaders);
    headers.set('Content-Type', current.mime);
    headers.set('Content-Length', String(data.length));
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
    if (variant === 'original')
      headers.set(
        'Content-Disposition',
        'attachment; filename="' + mediaId + '.' + current.mime.slice(6) + '"'
      );
    return new Response(new Uint8Array(data), { headers });
  } catch (error) {
    return failure(error);
  }
}
