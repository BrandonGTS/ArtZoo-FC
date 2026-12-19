import { useEffect, useRef } from 'react';

export type LocalPhoto = { id: string; url: string; name: string };

// The browser owns the files. A draft, a published feed and an album each release their own URLs.
export function useLocalPhotos() {
  const owned = useRef(new Set<string>());
  useEffect(() => {
    const urls = owned.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);
  function create(file: File): LocalPhoto {
    const url = URL.createObjectURL(file);
    owned.current.add(url);
    return { id: url, url, name: file.name };
  }
  function release(photos: readonly { id: string }[]) {
    for (const { id } of photos) if (owned.current.delete(id)) URL.revokeObjectURL(id);
  }
  return { create, release };
}
