'use client';

import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import { createImageBatch } from '../media-client';
import { errorDetail } from '../client';

type Cover = { preview: string; batch: ReturnType<typeof createImageBatch> };

export function useActivityCover(viewer: string) {
  const [selection, select] = useState<Cover>();
  const [reading, setReading] = useState(false);
  const [error, fail] = useState('');
  const revision = useRef(0);
  useEffect(
    () => () => {
      revision.current++;
    },
    []
  );
  useEffect(
    () => () => {
      if (selection?.preview) URL.revokeObjectURL(selection.preview);
    },
    [selection]
  );

  function clear() {
    revision.current++;
    select(undefined);
    setReading(false);
    fail('');
  }

  async function pick(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    const current = ++revision.current;
    setReading(true);
    fail('');
    let preview = '';
    try {
      const batch = createImageBatch(viewer, [file], 'activity');
      preview = URL.createObjectURL(file);
      const image = new Image();
      image.src = preview;
      try {
        await image.decode();
      } catch (error) {
        // The server decoder also accepts TIFF/MPO when the browser cannot preview them.
        if (!/\.(?:tiff?|mpo)$/i.test(file.name)) throw error;
        URL.revokeObjectURL(preview);
        preview = '';
      }
      if (revision.current === current) {
        select({ preview, batch });
        preview = '';
      }
    } catch (cause) {
      const detail = errorDetail(cause);
      if (revision.current === current)
        fail(detail.code === 'VALIDATION_ERROR' ? detail.message : '无法读取封面，请重新选择图片。');
    } finally {
      if (preview) URL.revokeObjectURL(preview);
      if (revision.current === current) setReading(false);
    }
  }

  return { selection, reading, error, clear, pick };
}
