'use client';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { usePreviewAccount } from '../profile/preview-account';
import { createPreviewAlbums, visibleAlbums, type Album } from './album-preview-data';
import {
  changeFeature,
  featuredSlides,
  initialFeatures,
  retainFeatures,
  type FeatureAction,
  type PhotoRef
} from './featured';
import { useLocalPhotos } from '../preview-photos';

function useAlbumSession() {
  const { access } = usePreviewAccount();
  const [{ all, picks }, update] = useState(() => {
    const all = createPreviewAlbums();
    return { all, picks: initialFeatures(all) };
  });
  const media = useLocalPhotos();
  const albums = visibleAlbums(all, access.signed);
  function setAlbums(change: (current: Album[]) => Album[]) {
    update(({ all, picks }) => {
      const next = change(all);
      return { all: next, picks: retainFeatures(next, picks) };
    });
  }
  function feature(photo: PhotoRef, action: FeatureAction) {
    update(({ all, picks }) => ({ all, picks: changeFeature(all, picks, access, photo, action) }));
  }
  return { albums, setAlbums, media, slides: featuredSlides(albums, picks), feature };
}

const Albums = createContext<ReturnType<typeof useAlbumSession> | null>(null);
export function PreviewAlbums({ children }: { children: ReactNode }) {
  return <Albums.Provider value={useAlbumSession()}>{children}</Albums.Provider>;
}
export function usePreviewAlbums() {
  return useContext(Albums)!;
}
