'use client';

import { ConfigProvider } from 'antd';
import Image from 'next/image';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CollectionSearch, CollectionTabs } from '../../../components/collection-controls';
import { artzooTheme } from '../../../components/providers';
import daily from '../daily/daily-preview.module.css';
import home from '../home/home-preview.module.css';
import PreviewHeader from '../preview-header';
import { categories, createPreviewAlbums, type PreviewPhoto } from './album-preview-data';
import AlbumPreviewDetail from './album-preview-detail';
import styles from './album-preview.module.css';

export default function AlbumPreviewContent({ initialAlbum }: { initialAlbum?: string }) {
  const [category, setCategory] = useState('全部');
  const [query, setQuery] = useState('');
  const [appliedQuery, setAppliedQuery] = useState('');
  const [albums, setAlbums] = useState(createPreviewAlbums);
  const [albumName, setAlbumName] = useState<string | null>(initialAlbum ?? null);
  const root = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const catalogTitle = useRef<HTMLHeadingElement>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const catalogScroll = useRef(0);
  const uploadedUrls = useRef(new Set<string>());
  const album = albums.find((item) => item.name === albumName);
  const showFeaturedAlbum = category === '全部' && appliedQuery === '';
  const matches = albums.filter(
    (item) => (category === '全部' || item.category === category) && item.name.includes(appliedQuery)
  );

  useLayoutEffect(() => {
    if (!opener.current) return;
    const screen = root.current?.closest('[data-preview-page]');
    screen?.scrollTo({ top: albumName ? 0 : catalogScroll.current });
    const catalogTarget = opener.current.isConnected ? opener.current : catalogTitle.current;
    (albumName ? back.current : catalogTarget)?.focus({ preventScroll: true });
  }, [albumName]);

  useEffect(() => {
    const urls = uploadedUrls.current;
    return () => {
      urls.forEach((url) => URL.revokeObjectURL(url));
      urls.clear();
    };
  }, []);

  function releaseUploads(photos: PreviewPhoto[]) {
    photos.forEach((photo) => {
      if ('url' in photo && uploadedUrls.current.delete(photo.url)) URL.revokeObjectURL(photo.url);
    });
  }

  return (
    <div ref={root} className={daily.daily}>
      <div hidden={album !== undefined}>
        <ConfigProvider theme={artzooTheme}>
          <PreviewHeader announcement="本周六 20:00 公会团本开荒，记得提前上线集合。">
            <div className={home.hero + ' ' + daily.hero + ' ' + styles.albumHero}>
              {!album && (
                <h1 ref={catalogTitle} tabIndex={-1} className={home.visuallyHidden}>
                  公会相册
                </h1>
              )}
              <div className={home.title + ' ' + daily.title} lang="en" aria-hidden="true">
                Guild <em>Album</em>
              </div>
              <div className={styles.categoryLine}>
                <CollectionTabs
                  variant="secondary"
                  className={styles.categories}
                  tabs={categories}
                  activeKey={category}
                  onTabChange={setCategory}
                />
              </div>
              <search
                className={daily.shareSearch}
                aria-label="相册"
                onKeyDownCapture={(event) => {
                  if (event.key === 'Enter' && event.nativeEvent.keyCode === 229) event.stopPropagation();
                }}
              >
                <CollectionSearch
                  className={daily.searchField}
                  query={query}
                  onQueryChange={setQuery}
                  onSearch={(value) => setAppliedQuery(value.trim())}
                  onClear={() => {
                    setQuery('');
                    setAppliedQuery('');
                  }}
                  searchLabel="搜索相册"
                  placeholder="搜索相册"
                />
              </search>
            </div>
          </PreviewHeader>
        </ConfigProvider>
        {matches.length ? (
          <ul className={styles.catalog} aria-label="相册目录">
            {matches.map((item, index) => {
              const cover = item.photos.find((photo) => photo.id === item.coverPhotoId);
              return (
                <li key={item.name} className={showFeaturedAlbum && index === 0 ? styles.feature : undefined}>
                  <button
                    type="button"
                    className={styles.albumCard}
                    aria-label={'打开相册：' + item.name}
                    onClick={(event) => {
                      opener.current = event.currentTarget;
                      catalogScroll.current = root.current?.closest('[data-preview-page]')?.scrollTop ?? 0;
                      setAlbumName(item.name);
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className={styles.cover}
                      style={{ backgroundColor: cover && 'color' in cover ? cover.color : item.color }}
                    >
                      {cover && 'url' in cover ? <Image src={cover.url} alt="" fill unoptimized /> : null}
                    </span>
                    <span className={styles.caption}>
                      <strong>{item.name}</strong>
                      <span className={styles.meta}>
                        {item.date} · {item.photos.length}张
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <p role="status" className={styles.empty}>
            没有找到相册，试试其他分类或关键词。
          </p>
        )}
      </div>
      {album ? (
        <ConfigProvider theme={artzooTheme}>
          <AlbumPreviewDetail
            album={album}
            back={back}
            onBack={() => {
              setAlbumName(null);
              if (initialAlbum) window.history.replaceState(null, '', '/preview/album');
            }}
            onUpload={(files) => {
              if (!album.canUpload) return;
              const photos = files.map((file) => {
                const url = URL.createObjectURL(file);
                uploadedUrls.current.add(url);
                return { id: url, url, name: file.name, canDelete: true };
              });
              setAlbums((current) =>
                current.map((item) =>
                  item.name === album.name ? { ...item, photos: [...item.photos, ...photos] } : item
                )
              );
            }}
            onSetCover={(coverPhotoId) =>
              setAlbums((current) =>
                current.map((item) => (item.name === album.name ? { ...item, coverPhotoId } : item))
              )
            }
            onRemovePhotos={(ids) => {
              releaseUploads(album.photos.filter((photo) => ids.has(photo.id)));
              setAlbums((current) =>
                current.map((item) =>
                  item.name === album.name
                    ? {
                        ...item,
                        photos: item.photos.filter((photo) => !ids.has(photo.id)),
                        coverPhotoId:
                          item.coverPhotoId && ids.has(item.coverPhotoId) ? null : item.coverPhotoId
                      }
                    : item
                )
              );
            }}
            onRemoveAlbum={() => {
              releaseUploads(album.photos);
              setAlbums((current) => current.filter((item) => item.name !== album.name));
              setAlbumName(null);
            }}
          />
        </ConfigProvider>
      ) : null}
    </div>
  );
}
