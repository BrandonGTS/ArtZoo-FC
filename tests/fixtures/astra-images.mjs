import { createRequire } from 'node:module';
const sharp = createRequire(new URL('../../packages/media/package.json', import.meta.url))('sharp');

export function imageSample(format = 'png', width = 64, height = 80, background = '#225b72') {
  return sharp({ create: { width, height, channels: 3, background } })
    .toFormat(format)
    .toBuffer();
}
