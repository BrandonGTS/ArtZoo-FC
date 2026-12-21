'use client';

import { closeDetail, openDetail } from '../list-navigation';
import { useListTransition } from '../use-list-transition';
import { useListState } from '../list-history';
import { ConfigProvider } from 'antd';
import PreviewImage from '../preview-image';
import { usePathname, useSearchParams } from 'next/navigation';
import { useLayoutEffect, useRef, useState } from 'react';
import { CollectionSearch, CollectionTabs, ListPagination } from '../../../components/collection-controls';
import { artzooTheme } from '../../../components/astra-theme';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { useHydrated } from '../../../components/account/use-hydrated';
import { isMemberId } from '@artzoo/domain';
import daily from '../daily/daily-preview.module.css';
import home from '../home/home-preview.module.css';
import { NewButton } from '../management/controls';
import PreviewHeader from '../preview-header';
import { usePreviewAccount } from '../profile/preview-account';
import AlbumEditor from './album-editor';
import { useAlbumRead } from './use-album-read';
import FeaturedManager from './featured-manager';
import { categories, type Album, type AlbumPage } from './album-preview-data';
import { EmptyList, MissingState, LoadingState, ErrorState } from '../page-state';
import AlbumPreviewDetail from './album-preview-detail';
import styles from './album-preview.module.css';

export default function AlbumPreviewContent() {
  const path = usePathname();
  const [category, setCategory] = useListState('category', '全部');
  const [query, setQuery] = useListState('query', '');
  const [appliedQuery, setAppliedQuery] = useListState('appliedQuery', '');
  const params = useSearchParams();
  const [page, turn] = useListState('albumPage', 1);
  const { access } = usePreviewAccount();
  const hydrated = useHydrated();
  const { notify, contextHolder } = useFeedbackMessage();
  const albumId = path.startsWith('/album/') ? path.slice('/album/'.length) : undefined;
  const [editing, edit] = useState<{ account: string; id?: string }>();
  const selected = useAlbumRead<Album>(albumId && isMemberId(albumId) ? 'albums/detail?id=' + albumId : null);
  const search = new URLSearchParams({ category, page: String(page), q: appliedQuery });
  const catalog = useAlbumRead<AlbumPage>(albumId ? null : 'albums?' + search);
  const album = selected.data;
  const { display, holding, beforeSwitch } = useListTransition(
    { data: catalog.data, filtered: category !== '全部' || !!appliedQuery },
    !!catalog.data,
    !catalog.data && catalog.loading && !catalog.error && !albumId,
    access.accountId
  );
  const { data: visible, filtered } = display;
  const matches = visible?.items ?? [];
  const showFeaturedAlbum = !filtered && visible?.page === 1;
  const root = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  const catalogTitle = useRef<HTMLHeadingElement>(null);
  const [origin, remember] = useListState<{ id?: string; top: number } | null>('origin', null);
  const previous = useRef(albumId);
  function reset() {
    setCategory('全部');
    setQuery('');
    setAppliedQuery('');
    turn(1);
  }
  function saved(id: string) {
    edit(undefined);
    if (!albumId) {
      reset();
      remember({ id, top: 0 });
      openDetail('/album/' + id);
    }
    notify('success', albumId ? '相册已更新' : '相册已创建');
  }
  useLayoutEffect(() => {
    if (previous.current === albumId || (albumId ? !album : !catalog.data)) return;
    previous.current = albumId;
    const screen = root.current?.closest('[data-preview-page]');
    screen?.scrollTo({ top: albumId ? 0 : (origin?.top ?? 0) });
    const trigger = origin?.id
      ? root.current?.querySelector<HTMLButtonElement>('[data-album-card="' + CSS.escape(origin.id) + '"]')
      : root.current?.querySelector<HTMLButtonElement>('search button[aria-haspopup="dialog"]');
    (albumId ? back.current : (trigger ?? catalogTitle.current))?.focus({ preventScroll: true });
  }, [albumId, origin, album, catalog.data]);

  if (albumId && !album) {
    if (selected.loading) return <LoadingState />;
    if (selected.error && selected.code !== 'NOT_FOUND') return <ErrorState reset={selected.refresh} />;
    return <MissingState target="相册" back={() => closeDetail('/album')} />;
  }

  return (
    <div ref={root} className={daily.daily}>
      {contextHolder}
      {editing?.account === access.accountId &&
        editing.id === albumId &&
        access.signed &&
        (!album || album.canEdit) && (
          <AlbumEditor album={album} close={() => edit(undefined)} saved={saved} />
        )}
      {hydrated && access.admin && !albumId && params.get('manage') === 'featured' && (
        <FeaturedManager close={() => closeDetail('/album')} />
      )}
      <div hidden={album !== undefined}>
        <ConfigProvider theme={artzooTheme}>
          <PreviewHeader>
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
                  onTabChange={(next) => {
                    beforeSwitch();
                    setCategory(next);
                    turn(1);
                  }}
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
                  onSearch={(value) => {
                    setAppliedQuery(value.trim());
                    turn(1);
                  }}
                  onClear={() => {
                    setQuery('');
                    setAppliedQuery('');
                    turn(1);
                  }}
                  searchLabel="搜索相册"
                  placeholder="搜索相册"
                />
                {access.signed && (
                  <NewButton onClick={() => edit({ account: access.accountId })}>创建相册</NewButton>
                )}
              </search>
            </div>
          </PreviewHeader>
        </ConfigProvider>
        {catalog.error && (
          <p role="alert">
            {catalog.error}{' '}
            <button type="button" onClick={catalog.refresh}>
              重试
            </button>
          </p>
        )}
        {!visible ? (
          catalog.loading && !albumId && <p role="status">正在读取相册…</p>
        ) : matches.length ? (
          <ul inert={holding} aria-busy={holding} className={styles.catalog} aria-label="相册目录">
            {matches.map((item, index) => {
              const cover = item.coverUrl;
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
                    <span aria-hidden="true" className={styles.cover} style={{ backgroundColor: item.color }}>
                      {cover ? (
                        <PreviewImage
                          src={cover}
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
                        {item.date} · {item.count}张
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        ) : (
          <EmptyList inert={holding} clear={filtered ? reset : undefined}>
            {filtered
              ? '没有找到相册，试试其他分类或关键词。'
              : access.signed
                ? '这里还没有相册。'
                : '暂时没有公开的相册。'}
          </EmptyList>
        )}
        {visible && (
          <ListPagination
            label="相册目录分页"
            loading={holding}
            numbered
            page={visible.page}
            totalPages={visible.totalPages}
            onPageChange={turn}
            getScrollContainer={(nav) => nav.closest<HTMLElement>('[data-preview-page]')}
          />
        )}
      </div>
      {album && (
        <ConfigProvider theme={artzooTheme}>
          {selected.error && (
            <p role="alert">
              {selected.error}{' '}
              <button type="button" onClick={selected.refresh}>
                重试
              </button>
            </p>
          )}
          <AlbumPreviewDetail
            key={album.id + access.accountId + String(access.admin)}
            album={album}
            onEdit={() => edit({ account: access.accountId, id: album.id })}
            back={back}
            onBack={() => closeDetail('/album')}
          />
        </ConfigProvider>
      )}
    </div>
  );
}
