// Real Astra codecs, synthetic images only. No uploads, disk fixtures or database.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import test from 'node:test';
import { deflateSync } from 'node:zlib';
import { AccountError } from '@artzoo/domain';
import { readBytes } from '../../apps/web/server/astra/request-body.ts';
import { withUploadSlot } from '../../apps/web/server/media/upload-gate.ts';
import { processImage } from '../../packages/media/src/astra/processor.ts';
import { processPhoto, withPhotoSlot } from '../../packages/media/src/photo-processor.ts';
import { bmp } from '../media/support/bitmap-fixtures.mjs';
import {
  dirtyJpeg,
  dirtyPng,
  jpegHeaders,
  pngChunk,
  pngChunks,
  riff,
  webpChunks,
  SECRET
} from '../media/support/metadata-fixtures.mjs';

const sharp = createRequire(new URL('../../packages/media/package.json', import.meta.url))('sharp');
const red = [232, 20, 20],
  green = [20, 232, 20],
  yellow = [232, 232, 20],
  blue = [20, 20, 232];
function blocks(width = 48, height = 32) {
  return sharp(Buffer.from([...red, ...green, ...yellow, ...blue]), {
    raw: { width: 2, height: 2, channels: 3 }
  }).resize(width, height, { fit: 'fill', kernel: 'nearest' });
}
function invalid(reason) {
  return (e) =>
    e instanceof AccountError &&
    e.code === 'VALIDATION_ERROR' &&
    e.status === 400 &&
    !e.message.includes(SECRET) &&
    reason.test(e.message);
}
function color(data, offset, expected) {
  for (let i = 0; i < 3; i++) assert.ok(Math.abs(data[offset + i] - expected[i]) < 30);
}
async function corners(bytes, width, height, expected) {
  const { data, info } = await sharp(bytes).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  assert.deepEqual([info.width, info.height, info.channels], [width, height, 3]);
  const indexes = [0, width - 1, width * (height - 1), width * height - 1];
  indexes.forEach((index, i) => color(data, 3 * index, expected[i]));
}

test('大幅日常 JPG 旋转后两档按正确长边缩放，原件保留压缩像素和色彩，三份均去除定位与相机记录', async () => {
  const input = dirtyJpeg(await blocks(4096, 2730).withMetadata().jpeg({ quality: 95 }).toBuffer(), 6);
  const out = await processImage(input, 'daily', 'jpg');
  assert.deepEqual([out.width, out.height], [2730, 4096]);
  const scan = (buffer) => {
    const start = jpegHeaders(buffer).at(-1);
    assert.equal(start.marker, 0xda);
    return buffer.subarray(buffer.indexOf(start.bytes));
  };
  assert.ok(scan(input).equals(scan(out.original)));
  const before = await sharp(input).metadata();
  const after = await sharp(out.original).metadata();
  assert.ok(before.icc?.length && before.icc.equals(after.icc));
  assert.equal(after.orientation, 6);
  assert.equal(after.exif.length, 32);
  assert.ok(input.includes(SECRET));
  for (const bytes of [out.original, out.preview, out.thumbnail]) {
    assert.ok(!bytes.includes(SECRET));
    const meta = await sharp(bytes).metadata();
    assert.equal(meta.xmp, undefined);
    assert.equal(meta.iptc, undefined);
    if (bytes !== out.original) assert.equal(meta.exif, undefined);
  }
  const rotated = [yellow, red, blue, green];
  await corners(out.preview, 1365, 2048, rotated);
  await corners(out.thumbnail, 320, 480, rotated);
});

test('镜像头像在纠正后的右下边界方裁，两个非零偏移和两档裁剪结果一致', async () => {
  const input = dirtyPng(await blocks(1000, 800).png().toBuffer(), 2);
  const crop = { left: 680, top: 480, size: 320 };
  const out = await processImage(input, 'avatar', 'png', crop);
  assert.deepEqual(out.crop, crop);
  await corners(out.preview, 320, 320, Array(4).fill(yellow));
  await corners(out.thumbnail, 128, 128, Array(4).fill(yellow));
  await corners(out.original, 1000, 800, [red, green, yellow, blue]);
});

test('仅取左上小块头像仍需完整解码，尾部损坏的像素流不会被清理成可用原件', async () => {
  const good = dirtyPng(await blocks(128, 128).png().toBuffer(), 1);
  const chunks = pngChunks(good);
  const last = chunks.findLast((c) => c.type === 'IDAT');
  const payload = Buffer.from(last.payload);
  payload[payload.length - 1] ^= 255;
  const damaged = Buffer.concat([
    good.subarray(0, 8),
    ...chunks.map((c) => (c === last ? pngChunk('IDAT', payload) : c.bytes))
  ]);
  assert.equal((await sharp(damaged).metadata()).width, 128);
  await assert.rejects(
    processImage(damaged, 'avatar', 'png', { left: 0, top: 0, size: 8 }),
    invalid(/解码|图片/)
  );
});

test('相册 BMP 上下两种行序都不把保留字节当透明度，去除尾部记录后两档颜色方向一致', async () => {
  const width = 32,
    height = 24;
  for (const topDown of [true, false]) {
    const { input } = bmp({ width, height, topDown, bits: 32 });
    for (let row = 0; row < height; row++) {
      const visualRow = topDown ? row : height - 1 - row;
      const [r, g, b] = visualRow < height / 2 ? red : blue;
      for (let x = 0; x < width; x++)
        input.set([b, g, r, visualRow < height / 2 ? 0 : 255], 54 + (row * width + x) * 4);
    }
    input.writeUInt32LE(width * height * 4, 34);
    const dirty = Buffer.concat([input, Buffer.from(SECRET)]);
    dirty.writeUInt32LE(dirty.length, 2);
    dirty.write('GPS!', 6);
    const out = await processImage(dirty, 'album', 'bmp');
    assert.ok(out.original.equals(input));
    for (const bytes of [out.preview, out.thumbnail]) {
      assert.equal((await sharp(bytes).metadata()).hasAlpha, false);
      await corners(bytes, width, height, [red, red, blue, blue]);
    }
  }
});

const side = 8;
function frames(pages) {
  const bytes = Buffer.alloc(side * side * 3 * pages);
  for (let i = 0; i < pages; i++) {
    const first = i * side * side * 3;
    bytes.fill(Buffer.from(i % 2 ? blue : red), first, first + side * side * 3);
  }
  return sharp(bytes, { raw: { width: side, height: side * pages, channels: 3, pageHeight: side } });
}

test('恰好 300 帧的 GIF 去除私有注释后，原件和两档动图直到末帧都保留像素、帧序及节奏', async () => {
  const delay = Array.from({ length: 300 }, (_, i) => (i % 2 ? 80 : 40));
  const encoded = await frames(300).gif({ loop: 3, delay, effort: 1 }).toBuffer();
  const input = Buffer.concat([
    encoded.subarray(0, -1),
    Buffer.from([0x21, 0xfe, SECRET.length]),
    Buffer.from(SECRET),
    Buffer.from([0, 0x3b])
  ]);
  const out = await processImage(input, 'daily', 'gif');
  assert.deepEqual([out.frames, out.width, out.height], [300, side, side]);
  assert.ok(out.original.equals(encoded));
  for (const bytes of [out.original, out.preview, out.thumbnail]) {
    assert.ok(!bytes.includes(SECRET));
    const photo = sharp(bytes, { animated: true });
    const meta = await photo.metadata();
    assert.deepEqual([meta.pages, meta.pageHeight, meta.loop], [300, side, 3]);
    assert.deepEqual(meta.delay, delay);
    const pixels = await photo.removeAlpha().raw().toBuffer();
    assert.equal(pixels.length, side * side * 300 * 3);
    for (let i = 0; i < 300; i++) color(pixels, side * side * 3 * i, i % 2 ? blue : red);
  }
});

test('带动画标记的 WebP 即使只剩一个有效帧也不能用作静态头像或个人封面', async () => {
  const video = await frames(2)
    .webp({ loop: 1, delay: [100, 200] })
    .toBuffer();
  const chunks = webpChunks(video);
  const last = chunks.findLast((c) => c.type === 'ANMF');
  assert.ok(last);
  const input = riff(chunks.filter((c) => c !== last).map((c) => c.bytes));
  assert.equal((await sharp(input, { animated: true }).metadata()).pages ?? 1, 1);
  for (const kind of ['avatar', 'cover'])
    await assert.rejects(processImage(input, kind, 'webp'), invalid(/静态/));
});

test('多页 TIFF 和混入序列或 HEIC 品牌的 AVIF 不能降级成静态照片', async () => {
  const tiff = await frames(2).tiff().toBuffer();
  assert.equal((await sharp(tiff, { pages: -1 }).metadata()).pages, 2);
  await assert.rejects(processImage(tiff, 'daily', 'tif'), invalid(/多页/));
  const avif = await blocks().avif().toBuffer();
  assert.equal(avif.toString('ascii', 4, 12), 'ftypavif');
  assert.ok(avif.readUInt32BE(0) >= 20);
  for (const brand of ['avis', 'heic', 'heix', 'hevc', 'hevx']) {
    const input = Buffer.from(avif);
    input.write(brand, 16);
    await assert.rejects(processImage(input, 'album', 'avif'), invalid(/静态AVIF/));
  }
});

test('小于 64 KiB 的单色 PNG 仍不能越过解码器总像素上限', async () => {
  // A valid one-bit grayscale image keeps the fixture small even before compression.
  const width = 9000,
    height = 9000;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 1;
  const input = Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(Buffer.alloc((1 + width / 8) * height))),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
  assert.ok(input.length < 65536);
  await assert.rejects(processImage(input, 'album', 'png'), invalid(/解码失败/));
});

test('处理器拒绝界外时限，净化在 20 秒边界过期也不能交付或占住最后一个解码名额', async (t) => {
  const input = dirtyPng(await blocks().png().toBuffer(), 1);
  for (const timeoutSeconds of [0, -1, 1.5, 21, Infinity, NaN])
    await assert.rejects(processPhoto(input, 'fixture.png', { timeoutSeconds }), invalid(/时限/));
  await withPhotoSlot(async () => {
    let elapsed = 0;
    const clock = t.mock.method(Date, 'now', () => {
      elapsed += 20000;
      return elapsed;
    });
    try {
      await assert.rejects(processImage(input, 'daily', 'png'), invalid(/净化超时/));
    } finally {
      clock.mock.restore();
    }
    const next = await processImage(input, 'album', 'png');
    assert.ok(!next.original.includes(SECRET));
    await corners(next.preview, 48, 32, [red, green, yellow, blue]);
  });
});

test('慢请求占满读取名额时仍可使用两个照片解码名额，取消后可处理下一张', async (t) => {
  const stop = new AbortController();
  const input = await blocks().png().toBuffer();
  const blocked = new Request('http://localhost/', {
    method: 'POST',
    duplex: 'half',
    signal: stop.signal,
    body: new ReadableStream({})
  });
  process.env.ARTZOO_UPLOAD_CONCURRENCY = '1';
  t.after(() => {
    delete process.env.ARTZOO_UPLOAD_CONCURRENCY;
  });
  const waiting = withUploadSlot(() => readBytes(blocked, 1024));
  try {
    assert.equal(blocked.body.locked, true);
    await assert.rejects(
      withUploadSlot(async () => {}),
      (e) => e.code === 'SERVICE_UNAVAILABLE' && e.status === 503
    );
    const [album, wish] = await Promise.all(
      ['album', 'wish'].map((kind) => processImage(input, kind, 'png'))
    );
    assert.ok(album.preview.equals(wish.preview));
    assert.ok(blocked.body.locked);
  } finally {
    stop.abort();
    await assert.rejects(waiting, invalid(/取消/));
  }
  assert.equal(blocked.body.locked, false);
  const next = await withUploadSlot(() => processImage(input, 'daily', 'png'));
  await corners(next.thumbnail, 48, 32, [red, green, yellow, blue]);
});
