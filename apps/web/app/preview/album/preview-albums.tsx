'use client';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { usePreviewAccount } from '../profile/preview-account';
import { createPreviewAlbums, visibleAlbums, type PreviewPhoto } from './album-preview-data';

function useAlbumSession() {
  const { access } = usePreviewAccount();
  const [all, setAlbums] = useState(createPreviewAlbums);
  const uploads = useRef(new Set<string>());
  useEffect(() => {
    const urls = uploads.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);
  function releaseUploads(photos: PreviewPhoto[]) {
    photos.forEach((photo) => {
      if ('url' in photo && uploads.current.delete(photo.url)) URL.revokeObjectURL(photo.url);
    });
  }
  return { albums: visibleAlbums(all, access.signed), setAlbums, uploads, releaseUploads };
}

const Albums = createContext<ReturnType<typeof useAlbumSession> | null>(null);
export function PreviewAlbums({ children }: { children: ReactNode }) {
  return <Albums.Provider value={useAlbumSession()}>{children}</Albums.Provider>;
}
export function usePreviewAlbums() {
  return useContext(Albums)!;
}
