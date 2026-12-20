'use client';

import Image, { type ImageProps } from 'next/image';
import { useState } from 'react';
import s from './page-state.module.css';

type PreviewImageProps = ImageProps & { hasBackdrop?: boolean; avatarSize?: number };

export default function PreviewImage({ hasBackdrop, avatarSize, ...props }: PreviewImageProps) {
  const [failed, fail] = useState<ImageProps['src']>();
  const unavailable = failed === props.src;
  if (unavailable && !avatarSize)
    return hasBackdrop ? null : <span className={s.unavailable} role="img" aria-label="图片暂时无法显示" />;
  const inset = unavailable && avatarSize ? avatarSize * 0.15 : 0;
  return (
    <Image
      unoptimized
      {...props}
      src={unavailable ? '/artzoo/icons/user-round.svg' : props.src}
      width={avatarSize ?? props.width}
      height={avatarSize ?? props.height}
      alt={props.alt}
      style={inset ? { ...props.style, background: 'var(--cream)', padding: inset } : props.style}
      onError={() => fail(props.src)}
    />
  );
}
