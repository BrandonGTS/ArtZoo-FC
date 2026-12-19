'use client';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { usePreviewAccount } from '../profile/preview-account';
import { createPreviewAlbums, visibleAlbums } from './album-preview-data';
import { useLocalPhotos } from '../preview-photos';

function useAlbumSession() {
  const { access } = usePreviewAccount();
  const [all, setAlbums] = useState(createPreviewAlbums);
  const media = useLocalPhotos();
  return { albums: visibleAlbums(all, access.signed), setAlbums, media };
}

const Albums = createContext<ReturnType<typeof useAlbumSession> | null>(null);
export function PreviewAlbums({ children }: { children: ReactNode }) {
  return <Albums.Provider value={useAlbumSession()}>{children}</Albums.Provider>;
}
export function usePreviewAlbums() {
  return useContext(Albums)!;
}
