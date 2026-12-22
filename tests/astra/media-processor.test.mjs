import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { deflateSync } from 'node:zlib';
import { AccountError } from '@artzoo/domain';
import { processImage } from '../../packages/media/src/astra/processor.ts';
import { withPhotoSlot } from '../../packages/media/src/photo-processor.ts';
import { bmp } from '../media/support/bitmap-fixtures.mjs';
import { dirtyJpeg, dirtyPng, dirtyWebp, SECRET, pngChunk } from '../media/support/metadata-fixtures.mjs';

const sharp = createRequire(new URL('../../packages/media/package.json', import.meta.url))('sharp');
const picture = (width = 24, height = 16) =>
  sharp({ create: { width, height, channels: 3, background: '#125541' } });

function rejected(...args) {
  return assert.rejects(
    processImage(...args),
    (e) => e instanceof AccountError && e.code === 'VALIDATION_ERROR' && e.status === 400
  );
}

async function checkWebp(buffer, width, height) {
  const meta = await sharp(buffer).metadata();
  assert.equal(meta.format, 'webp');
  assert.deepEqual([meta.width, meta.height], [width, height]);
  for (const field of ['exif', 'orientation', 'xmp', 'iptc']) assert.equal(meta[field], undefined);
}

test('头像先纠正方向再按像素裁剪，保留的是净化后的完整原件', async () => {
  const pixels = Buffer.alloc(80 * 40 * 3);
  for (let i = 0; i < 80 * 40; i++) pixels[3 * i + (i % 80 < 40 ? 0 : 2)] = 255;
  const source = sharp(pixels, { raw: { width: 80, height: 40, channels: 3 } });
  const input = dirtyJpeg(await source.jpeg({ quality: 100 }).toBuffer());
  const crop = { left: 0, top: 40, size: 40 };
  const image = await processImage(input, 'avatar', 'jpg', crop);
  assert.deepEqual([image.width, image.height, image.frames], [40, 80, 1]);
  assert.equal(image.mime, 'image/jpeg');
  assert.deepEqual(image.crop, crop);
  assert.ok(input.includes(SECRET));
  assert.ok(!image.original.includes(SECRET));
  const meta = await sharp(image.original).metadata();
  assert.deepEqual([meta.width, meta.height, meta.orientation], [80, 40, 6]);
  assert.equal(meta.exif.length, 32);
  for (const derived of [image.preview, image.thumbnail]) {
    await checkWebp(derived, 40, 40);
    const { channels } = await sharp(derived).stats();
    assert.ok(channels[2].mean > 200 && channels[0].mean < 30);
  }
});

test('缺省头像居中取最大方框，两档 WebP 保留透明度', async () => {
  const input = await sharp({
    create: { width: 621, height: 800, channels: 4, background: { r: 10, g: 160, b: 20, alpha: 0.4 } }
  })
    .png()
    .toBuffer();
  const result = await processImage(input, 'avatar', 'png');
  assert.deepEqual(result.crop, { left: 0, top: 89, size: 621 });
  await checkWebp(result.preview, 512, 512);
  await checkWebp(result.thumbnail, 128, 128);
  const { data, info } = await sharp(result.preview).raw().toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 4);
  assert.ok(data[3] > 95 && data[3] < 110);
});

test('头像的裁剪数据拒绝非整数、负数、越界及多余参数，其他用途拒收方裁', async () => {
  const input = await picture().webp().toBuffer();
  const box = { left: 8, top: 0, size: 16 };
  assert.deepEqual((await processImage(input, 'avatar', 'webp', box)).crop, box);
  for (const crop of [
    null,
    [],
    {},
    { ...box, left: -1 },
    { ...box, left: 0.5 },
    { ...box, size: 0 },
    { ...box, left: 9 },
    { ...box, top: 1 },
    { ...box, top: Infinity },
    { ...box, extra: 1 }
  ])
    await rejected(input, 'avatar', 'webp', crop);
  for (const kind of ['cover', 'daily', 'album']) await rejected(input, kind, 'webp', box);
});

test('封面保留宽高比，两档长边 2048 和 480，清除 PNG、WebP 隐私信息', async () => {
  for (const [extension, dirty] of [
    ['png', dirtyPng],
    ['webp', dirtyWebp]
  ]) {
    const source = await picture(2400, 600).withMetadata().toFormat(extension).toBuffer();
    const input = dirty(source, 1);
    const out = await processImage(input, 'cover', extension);
    assert.equal(out.crop, undefined);
    assert.deepEqual([out.width, out.height], [2400, 600]);
    assert.ok(input.includes(SECRET));
    for (const bytes of [out.original, out.preview, out.thumbnail]) assert.ok(!bytes.includes(SECRET));
    assert.equal((await sharp(out.original).metadata()).exif, undefined);
    await checkWebp(out.preview, 2048, 512);
    await checkWebp(out.thumbnail, 480, 120);
  }
});

test('相册、日常、心愿、奖品和活动封面沿用照片格式与净化器，小图不放大', async () => {
  for (const [kind, extension, format] of [
    ['album', 'jpeg', 'jpeg'],
    ['daily', 'png', 'png'],
    ['wish', 'tif', 'tiff'],
    ['prize', 'avif', 'avif'],
    ['activity', 'bmp', 'bmp']
  ]) {
    const input =
      format === 'bmp'
        ? bmp({ width: 24, height: 16 }).input
        : await picture()
            .withExif({ IFD0: { Make: SECRET } })
            .toFormat(format)
            .toBuffer();
    const out = await processImage(input, kind, extension);
    assert.equal(out.mime, 'image/' + format);
    assert.deepEqual([out.width, out.height, out.frames], [24, 16, 1]);
    assert.ok(!out.original.includes(SECRET));
    await checkWebp(out.preview, 24, 16);
    await checkWebp(out.thumbnail, 24, 16);
  }
});

async function animation(format, frames = 2) {
  const bytes = Buffer.alloc(4 * 4 * 3 * frames);
  for (let i = 1; i < frames; i += 2) bytes.fill(220, i * 48, (i + 1) * 48);
  return sharp(bytes, { raw: { width: 4, height: 4 * frames, channels: 3, pageHeight: 4 } })
    .toFormat(format, { loop: 3, delay: Array.from({ length: frames }, (_, i) => (i % 2 ? 200 : 100)) })
    .toBuffer();
}

for (const format of ['gif', 'webp'])
  test(format + ' 动画保留帧、时长及循环，头像与个人封面拒绝动态内容', async () => {
    const input = await animation(format);
    const photo = await processImage(input, 'daily', format);
    assert.equal(photo.frames, 2);
    for (const part of [photo.original, photo.preview, photo.thumbnail]) {
      const meta = await sharp(part, { animated: true }).metadata();
      assert.equal(meta.pages, 2);
      assert.deepEqual(meta.delay, [100, 200]);
      assert.equal(meta.loop, 3);
    }
    for (const kind of ['avatar', 'cover']) await rejected(input, kind, format);
  });

test('错误的扩展名、伪装文件头、截断容器、SVG 和 APNG 均被拒绝', async () => {
  const png = await picture().png().toBuffer();
  const apng = Buffer.concat([
    png.subarray(0, 33),
    pngChunk('acTL', Buffer.from([0, 0, 0, 2, 0, 0, 0, 0])),
    png.subarray(33)
  ]);
  for (const kind of ['avatar', 'cover', 'daily']) {
    for (const ext of ['jpg', 'svg', 'PNG', '.png', '../png', 'a.png', '']) await rejected(png, kind, ext);
    for (const input of [Buffer.alloc(0), Buffer.from('<svg/>'), png.subarray(0, -6), apng])
      await rejected(input, kind, 'png');
    await rejected(Buffer.from([255, 216, 255, 0]), kind, 'jpg');
  }
  await rejected(await picture().jpeg().toBuffer(), 'album', 'mpo');
});

// Valid one-bit grayscale PNGs keep the large-dimension tests small in memory.
function monochrome(width, height) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 1;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.alloc((Math.ceil(width / 8) + 1) * height))),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

test('10 和 30 MiB 边界接受有效 WebP，超出一个字节即拒绝', async () => {
  const webp = await picture().webp().toBuffer();
  for (const [kind, limit] of [
    ['avatar', 10],
    ['cover', 10],
    ['album', 30]
  ]) {
    const size = limit * 1024 ** 2;
    const input = Buffer.alloc(size + 1);
    webp.copy(input);
    input.writeUInt32LE(size - 8, 4);
    input.write('PRIV', webp.length);
    input.writeUInt32LE(size - webp.length - 8, webp.length + 4);
    const exact = await processImage(input.subarray(0, size), kind, 'webp');
    assert.deepEqual(exact.original, webp);
    await assert.rejects(
      processImage(input, kind, 'webp'),
      (e) => e instanceof AccountError && e.message.includes(limit + ' MiB')
    );
  }
});

test('动图各帧未超限但累计像素超过 8000 万时拒绝', async () => {
  // Keep the three tiny frames intact and enlarge the VP8X canvas.
  const input = await animation('webp', 3);
  assert.equal(input.toString('ascii', 12, 16), 'VP8X');
  input.writeUIntLE(5499, 24, 3);
  input.writeUIntLE(4999, 27, 3);
  const meta = await sharp(input, { animated: true }).metadata();
  assert.deepEqual([meta.width, meta.pageHeight, meta.pages], [5500, 5000, 3]);
  await rejected(input, 'album', 'webp');
});

test('像素、单边和动画帧数各自受限', async () => {
  for (const kind of ['avatar', 'cover']) {
    await rejected(monochrome(8193, 1), kind, 'png');
    await rejected(monochrome(5001, 4800), kind, 'png');
  }
  const edge = await processImage(monochrome(8192, 8), 'cover', 'png');
  assert.equal(edge.width, 8192);
  await rejected(monochrome(8001, 5000), 'album', 'png');
  await rejected(await animation('gif', 301), 'album', 'gif');
});

test('头像和照片共用两个解码名额，失败也归还名额', async () => {
  const input = await picture().png().toBuffer();
  await withPhotoSlot(async () => {
    await withPhotoSlot(async () => {
      for (const kind of ['avatar', 'cover', 'album'])
        await assert.rejects(
          processImage(input, kind, 'png'),
          (e) => e instanceof AccountError && e.code === 'SERVICE_UNAVAILABLE' && e.status === 503
        );
    });
    await rejected(input.subarray(0, 23), 'avatar', 'png');
    await processImage(input, 'album', 'png');
  });
});
