'use client';

import { closeDetail, openDetail } from '../list-navigation';
import { useListTransition } from '../use-list-transition';
import { useListState } from '../list-history';
import { ConfigProvider } from 'antd';
import PreviewImage from '../preview-image';
import { usePathname, useSearchParams } from 'next/navigation';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { CollectionSearch, CollectionTabs, ListPagination } from '../../../components/collection-controls';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { useHydrated } from '../../../components/account/use-hydrated';
import { isMemberId } from '@artzoo/domain';
import daily from '../daily/daily-preview.module.css';
import creation from '../activities/create-activity-dialog.module.css';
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
  const appliedQuery = query.trim();
  const [searchOpen, setSearchOpen] = useState(!!appliedQuery);
  const searchId = useId();
  const searchToggle = useRef<HTMLButtonElement>(null);
  const searchBox = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (searchOpen && searchToggle.current === document.activeElement)
      searchBox.current?.querySelector('input')?.focus({ preventScroll: true });
  }, [searchOpen]);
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
  const catalogTitle = useRef<HTMLHeadingElement>(null);
  const [origin, remember] = useListState<{ id?: string; top: number } | null>('origin', null);
  const previous = useRef(albumId);
  function reset() {
    setCategory('全部');
    setQuery('');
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
    if (albumId) return;
    const trigger = origin?.id
      ? root.current?.querySelector<HTMLButtonElement>('[data-album-card="' + CSS.escape(origin.id) + '"]')
      : root.current?.querySelector<HTMLButtonElement>('search button[aria-haspopup="dialog"]');
    (trigger ?? catalogTitle.current)?.focus({ preventScroll: true });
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
        <ConfigProvider>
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
              <div className={styles.categoryLine}>
                <CollectionTabs
                  variant="secondary"
                  className={styles.categories + ' ' + home.headingTabs}
                  tabs={categories}
                  activeKey={category}
                  onTabChange={(next) => {
                    beforeSwitch();
                    setCategory(next);
                    turn(1);
                  }}
                />
              </div>
              <button
                ref={searchToggle}
                className={styles.searchToggle}
                type="button"
                aria-label={searchOpen ? '收起搜索' : '展开搜索'}
                aria-controls={searchId}
                aria-expanded={searchOpen}
                data-filtered={!!appliedQuery || undefined}
                onClick={() => setSearchOpen(!searchOpen)}
              >
                <svg
                  viewBox="0 0 24 24"
                  width="19"
                  height="19"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path
                    d={searchOpen ? 'M5 5l14 14M19 5L5 19' : 'M17 17l5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0'}
                  />
                </svg>
              </button>
              <search
                ref={searchBox}
                id={searchId}
                data-open={searchOpen || undefined}
                onKeyDown={(event) => {
                  if (event.key === 'Escape' && searchToggle.current?.offsetWidth) {
                    setSearchOpen(false);
                    searchToggle.current.focus();
                  }
                }}
                className={daily.shareSearch + ' ' + styles.tools + ' ' + creation.createTools}
                aria-label="相册"
              >
                <CollectionSearch
                  className={daily.searchField}
                  query={query}
                  onSearch={(value) => {
                    setQuery(value);
                    turn(1);
                  }}
                  onClear={() => {
                    setQuery('');
                    turn(1);
                  }}
                  searchLabel="搜索相册"
                  placeholder="搜索相册"
                />
                {access.signed && (
                  <NewButton onClick={() => edit({ account: access.accountId })}>
                    <span className={styles.createLabel}>创建相册</span>
                  </NewButton>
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
                    aria-label={'打开相册：' + item.name + ' ' + item.date + ' ' + item.count + '张'}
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
                      <strong title={item.name}>{item.name}</strong>{' '}
                      <span className={styles.meta}>
                        {item.date}{' '}
                        <span className={styles.quantity}>
                          <span className={styles.separator}> · </span>
                          <svg
                            aria-hidden="true"
                            width="15"
                            height="15"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="1.8"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="M6 4h15v14H6zM3 8v13h14M6 14l5-5 5 5 2-2 3 3" />
                          </svg>
                          {item.count}张
                        </span>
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
        <ConfigProvider>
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
            onBack={() => closeDetail('/album')}
          />
        </ConfigProvider>
      )}
    </div>
  );
}
