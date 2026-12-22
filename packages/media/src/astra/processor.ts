import sharp from 'sharp';
import { AccountError, AVATAR_RULES } from '@artzoo/domain';
import { stripMetadata, type MetadataImageFormat } from '../metadata-strip.js';
import { bad, PHOTO_RULES } from '../photo-contract.js';
import { hasMpf } from '../photo-original-mpo.js';
import { processPhoto, withPhotoSlot, type PhotoOutput } from '../photo-processor.js';

/** Pixel coordinates in the auto-oriented original, before any resizing. */
export type Crop = { left: number; top: number; size: number };
type ImageOutput = PhotoOutput & { crop?: Crop };

const profileLimit = 10 * 1024 * 1024;
const timeoutSeconds = 20;
const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function square(value: Crop | undefined, width: number, height: number): Crop {
  if (value === undefined) {
    const size = Math.min(width, height);
    return { left: Math.floor((width - size) / 2), top: Math.floor((height - size) / 2), size };
  }
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    Object.keys(value).length !== 3 ||
    !['left', 'top', 'size'].every((k) => Object.hasOwn(value, k))
  )
    return bad('头像裁剪参数无效');
  const { left, top, size } = value;
  if (
    ![left, top, size].every(Number.isSafeInteger) ||
    left < 0 ||
    top < 0 ||
    size < 1 ||
    left + size > width ||
    top + size > height
  )
    return bad('头像裁剪范围无效');
  return { left, top, size };
}

function staticFormat(input: Buffer): MetadataImageFormat {
  if (input.subarray(0, 8).equals(pngHeader)) return 'png';
  if (input[0] === 255 && input[1] === 216 && input[2] === 255 && !hasMpf(input)) return 'jpeg';
  if (input.toString('latin1', 0, 4) === 'RIFF' && input.toString('latin1', 8, 12) === 'WEBP') {
    // An animation container with just one frame must not pass as a static WebP.
    if (input.toString('latin1', 12, 16) === 'VP8X' && input[20]! & 2) bad('请使用静态 WebP 图片');
    return 'webp';
  }
  return bad('头像和个人封面只支持静态 JPG、PNG 或 WebP 图片');
}

async function profileImage(
  input: Buffer,
  avatar: boolean,
  format: string,
  crop?: Crop
): Promise<ImageOutput> {
  const detected = staticFormat(input);
  if (detected !== format) bad('文件扩展名与图片格式不符');
  const options = { failOn: 'warning' as const, limitInputPixels: AVATAR_RULES.maxPixels };
  const source = sharp(input, options).timeout({ seconds: timeoutSeconds });
  const meta = await source.metadata();
  if (meta.format !== detected || (meta.pages ?? 1) !== 1) bad('请使用有效的静态图片');
  if (!meta.width || !meta.height || Math.max(meta.width, meta.height) > AVATAR_RULES.maxDimension)
    bad('头像和个人封面的单边不能超过 8192 像素');

  // Decode the complete input, including pixels outside the requested square.
  const { data, info } = await source.autoOrient().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const region = avatar ? square(crop, width, height) : undefined;
  const original = stripMetadata(input, detected, meta.orientation);
  if (original.length > profileLimit) bad('净化后的图片不能超过 10 MiB');
  const encode = (target: number) => {
    const image = sharp(data, { ...options, raw: { width, height, channels } });
    if (region)
      image.extract({ left: region.left, top: region.top, width: region.size, height: region.size });
    return image
      .resize({ width: target, height: target, fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 85, alphaQuality: 100, effort: 4 })
      .timeout({ seconds: timeoutSeconds })
      .toBuffer();
  };
  return {
    original,
    preview: await encode(avatar ? AVATAR_RULES.outputSize : 2048),
    thumbnail: await encode(avatar ? AVATAR_RULES.smallSize : 480),
    mime: 'image/' + detected,
    width,
    height,
    frames: 1,
    ...(region && { crop: region })
  };
}

export async function processImage(
  input: Buffer,
  kind: string,
  extension: string,
  crop?: Crop
): Promise<ImageOutput> {
  if (!Buffer.isBuffer(input) || !input.length) bad('请选择有效的图片文件');
  const profile = kind === 'avatar' || kind === 'cover';
  if (profile && input.length > profileLimit) bad('头像和个人封面不能超过 10 MiB');
  if (input.length > PHOTO_RULES.maxBytes) bad('每张图片不能超过 30 MiB');
  if (kind !== 'avatar' && crop !== undefined) bad('仅头像支持方形裁剪');
  const format = extension === 'jpg' ? 'jpeg' : extension === 'tif' ? 'tiff' : extension;
  if (!['jpeg', 'png', 'webp', 'gif', 'bmp', 'tiff', 'avif', 'mpo'].includes(format))
    bad('不支持此图片扩展名');

  return withPhotoSlot(async () => {
    try {
      if (profile) return await profileImage(input, kind === 'avatar', format, crop);
      const photo = await processPhoto(input, 'image.' + extension, { timeoutSeconds });
      if (photo.mime !== 'image/' + format) bad('文件扩展名与图片格式不符');
      return photo;
    } catch (error) {
      if (error instanceof AccountError) throw error;
      return bad('图片解码失败或暂不支持此编码');
    }
  });
}
