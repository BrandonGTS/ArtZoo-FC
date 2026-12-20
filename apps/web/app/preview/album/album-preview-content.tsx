'use client';

import { closeDetail, openDetail } from '../list-navigation';
import { useListState } from '../list-history';
import { ConfigProvider } from 'antd';
import PreviewImage from '../preview-image';
import { usePathname } from 'next/navigation';
import { useLayoutEffect, useRef, useState } from 'react';
import { CollectionSearch, CollectionTabs } from '../../../components/collection-controls';
import { artzooTheme } from '../../../components/astra-theme';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { usePersonalActivities } from '../activities/preview-activity-registrations';
import daily from '../daily/daily-preview.module.css';
import home from '../home/home-preview.module.css';
import { NewButton } from '../management/controls';
import PreviewHeader from '../preview-header';
import { usePreviewAccount } from '../profile/preview-account';
import AlbumEditor from './album-editor';
import { usePreviewAlbums } from './preview-albums';
import { categories, albumActivity, albumForViewer } from './album-preview-data';
import { EmptyList, MissingState } from '../page-state';
import AlbumPreviewDetail from './album-preview-detail';
import styles from './album-preview.module.css';

export default function AlbumPreviewContent() {
  const path = usePathname();
  const [category, setCategory] = useListState('category', '全部');
  const [query, setQuery] = useListState('query', '');
  const [appliedQuery, setAppliedQuery] = useListState('appliedQuery', '');
  const { albums } = usePreviewAlbums();
  const { access, names } = usePreviewAccount();
  const { notify, contextHolder } = useFeedbackMessage();
  function unavailable() {
    notify('error', '暂时无法修改相册，请稍后再试。');
    return false;
  }
  const [editing, edit] = useState<string>();
  if (editing && editing !== access.accountId) edit(undefined);
  const albumId = path.startsWith('/album/') ? path.slice('/album/'.length) : undefined;
  const root = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const catalogTitle = useRef<HTMLHeadingElement>(null);
  const [origin, remember] = useListState<{ id?: string; top: number } | null>('origin', null);
  const previous = useRef(albumId);
  const selected = albums.find((item) => item.id === albumId);
  const activities = usePersonalActivities(selected?.activityId);
  const { activityTitle, registered } = albumActivity(activities, selected?.activityId);
  const album = selected && albumForViewer(selected, access, registered);
  const showFeaturedAlbum = category === '全部' && appliedQuery === '';
  const matches = albums.filter(
    (item) => (category === '全部' || item.category === category) && item.name.includes(appliedQuery)
  );

  useLayoutEffect(() => {
    if (previous.current === albumId) return;
    previous.current = albumId;
    const screen = root.current?.closest('[data-preview-page]');
    screen?.scrollTo({ top: albumId ? 0 : (origin?.top ?? 0) });
    const trigger = origin?.id
      ? root.current?.querySelector<HTMLButtonElement>('[data-album-card="' + CSS.escape(origin.id) + '"]')
      : root.current?.querySelector<HTMLButtonElement>('search button[aria-haspopup="dialog"]');
    (albumId ? back.current : (trigger ?? catalogTitle.current))?.focus({ preventScroll: true });
  }, [albumId, origin]);

  if (albumId && !album) return <MissingState target="相册" back={() => closeDetail('/album')} />;

  return (
    <div ref={root} className={daily.daily}>
      {contextHolder}
      {editing === access.accountId && access.signed && (
        <AlbumEditor
          album={selected}
          activities={activities.map(({ activity }) => activity)}
          close={() => edit(undefined)}
        />
      )}
      <div hidden={album !== undefined}>
        <ConfigProvider theme={artzooTheme}>
          <PreviewHeader announcement="暂无公告">
            <div
              className={
                home.hero +
                ' ' +
                daily.hero +
                ' ' +
                styles.albumHero +
                (access.signed ? ' ' + styles.writable : '')
              }
            >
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
                className={daily.shareSearch + ' ' + styles.tools}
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
                {access.signed && <NewButton onClick={() => edit(access.accountId)}>创建相册</NewButton>}
              </search>
            </div>
          </PreviewHeader>
        </ConfigProvider>
        {matches.length ? (
          <ul className={styles.catalog} aria-label="相册目录">
            {matches.map((item, index) => {
              const cover = item.photos.find((photo) => photo.id === item.coverPhotoId);
              return (
                <li key={item.id} className={showFeaturedAlbum && index === 0 ? styles.feature : undefined}>
                  <button
                    type="button"
                    className={styles.albumCard}
                    aria-label={'打开相册：' + item.name}
                    data-album-card={item.id}
                    onClick={() => {
                      remember({
                        id: item.id,
                        top: root.current?.closest('[data-preview-page]')?.scrollTop ?? 0
                      });
                      openDetail('/album/' + encodeURIComponent(item.id));
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className={styles.cover}
                      style={{ backgroundColor: cover && 'color' in cover ? cover.color : item.color }}
                    >
                      {cover && 'url' in cover ? (
                        <PreviewImage
                          src={cover.url}
                          alt=""
                          loading={index === 0 && !album ? 'eager' : 'lazy'}
                          fill
                        />
                      ) : (
                        <span className={styles.coverPlaceholder}>
                          <span>{item.category}</span>
                        </span>
                      )}
                    </span>
                    <span className={styles.caption}>
                      <strong title={item.name}>{item.name}</strong>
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
          <EmptyList
            clear={
              albums.length
                ? () => {
                    setCategory('全部');
                    setQuery('');
                    setAppliedQuery('');
                  }
                : undefined
            }
          >
            {albums.length
              ? '没有找到相册，试试其他分类或关键词。'
              : access.signed
                ? '这里还没有相册。'
                : '暂时没有公开的相册。'}
          </EmptyList>
        )}
      </div>
      {album ? (
        <ConfigProvider theme={artzooTheme}>
          <AlbumPreviewDetail
            key={album.id + access.accountId + String(access.admin)}
            activityTitle={activityTitle}
            album={{
              ...album,
              creator: album.creatorId ? (names[album.creatorId] ?? album.creator) : album.creator
            }}
            onEdit={() => edit(access.accountId)}
            back={back}
            onBack={() => closeDetail('/album')}
            onUpload={unavailable}
            onSetCover={unavailable}
            onRemovePhotos={unavailable}
            onRemoveAlbum={unavailable}
          />
        </ConfigProvider>
      ) : null}
    </div>
  );
}
