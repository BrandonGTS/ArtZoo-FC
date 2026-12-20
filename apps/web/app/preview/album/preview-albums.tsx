'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { usePreviewAccount } from '../profile/preview-account';
import { visibleAlbums, type Album } from './album-preview-data';
import { featuredSlides, type FeatureAction, type PhotoRef } from './featured';

type Catalog = {
  albums: Album[];
  featured: PhotoRef[];
  feature?: (photo: PhotoRef, action: FeatureAction) => boolean;
};
const empty: Catalog = { albums: [], featured: [] };
const Albums = createContext<Catalog>(empty);

export function PreviewAlbums({ children, catalog = empty }: { children: ReactNode; catalog?: Catalog }) {
  return <Albums.Provider value={catalog}>{children}</Albums.Provider>;
}

export function usePreviewAlbums() {
  const { access } = usePreviewAccount();
  const catalog = useContext(Albums);
  const albums = visibleAlbums(catalog.albums, access.signed);
  return { albums, feature: catalog.feature, slides: featuredSlides(albums, catalog.featured) };
}
