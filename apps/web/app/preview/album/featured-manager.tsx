'use client';

import { Button, ConfigProvider, Select } from 'antd';
import Image from 'next/image';
import { useLayoutEffect, useRef, useState } from 'react';
import { CollectionTabs, CollectionSearch, ListPagination } from '../../../components/collection-controls';
import { artzooTheme } from '../../../components/astra-theme';
import PaperModal from '../../../components/ui/paper-modal';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { profileDialog } from '../profile/profile-dialog';
import { usePreviewAccount } from '../profile/preview-account';
import { useListTransition, useTabWait } from '../use-list-transition';
import { useAstra } from '../client';
import MenuIcon from '../profile/menu-icon';
import { usePreviewAlbums } from './preview-albums';
import type { AlbumPage, PhotoPage } from './album-preview-data';
import {
  samePhoto,
  publicAlbumsPath,
  publicPhotosPath,
  selectableAlbums,
  selectablePhotos,
  type FeatureAction,
  type PhotoRef
} from './featured';
import s from './album-preview.module.css';
import styles from './featured-manager.module.css';

const tabs = [
  { key: 'order', label: '展示顺序' },
  { key: 'pick', label: '选择照片' }
];

type Selection = { input: string; query: string; page: number; id?: string; photoPage: number };
const initial: Selection = { input: '', query: '', page: 1, photoPage: 1 };

function Retry({ error, retry }: { error: string; retry(): void }) {
  return (
    <p role="alert">
      {error}{' '}
      <Button type="link" onClick={retry}>
        重试
      </Button>
    </p>
  );
}

function Picker({
  wait,
  selection,
  choose,
  apply,
  broken
}: {
  wait(value: boolean): void;
  selection: Selection;
  choose(next: Selection): void;
  apply(ref: PhotoRef, action: FeatureAction): void;
  broken(): void;
}) {
  const { feature, slides, loading, scope, refresh } = usePreviewAlbums();
  const { input, query, page, id, photoPage } = selection;
  const albums = useAstra<AlbumPage>(publicAlbumsPath(query, page), scope, 30000);
  const options = selectableAlbums(albums.data?.items ?? []);
  const album = options.find((item) => item.id === id) ?? options[0];
  const photos = useAstra<PhotoPage>(album ? publicPhotosPath(album.id, photoPage) : null, scope, 30000);
  const reading = !photos.data && photos.loading && !photos.error;
  const pending = (!albums.data && albums.loading && !albums.error) || reading;
  useLayoutEffect(() => {
    if (!pending) wait(false);
  }, [pending, wait]);
  const pageData = { data: photos.data, album };
  const { display, beforeSwitch, holding } = useListTransition(pageData, !!photos.data, reading, scope);
  const items = display.album ? selectablePhotos(display.data?.items ?? [], display.album.id) : [];
  const waiting = loading || !feature || albums.loading || photos.loading;
  return (
    <>
      <div className={styles.search}>
        <CollectionSearch
          query={input}
          onQueryChange={(value) => choose({ ...selection, input: value })}
          onSearch={(value) => choose({ ...initial, query: value, input: value })}
          onClear={() => choose(initial)}
          maxLength={100}
          placeholder="搜索公开相册"
          searchLabel="搜索公开相册"
        />
      </div>
      {albums.error ? (
        <Retry error={albums.error} retry={albums.refresh} />
      ) : !albums.data ? (
        <p role="status">正在读取公开相册…</p>
      ) : !album ? (
        <p className={s.empty} role="status">
          {query ? '没有符合条件的公开相册' : '公开相册中还没有可选照片'}
        </p>
      ) : (
        <>
          <Select
            aria-label="公开相册"
            value={album.id}
            onChange={(value) => {
              beforeSwitch();
              choose({ ...selection, id: value, photoPage: 1 });
            }}
            options={options.map((a) => ({ value: a.id, label: a.name }))}
          />
          <ListPagination
            page={albums.data.page}
            totalPages={albums.data.totalPages}
            label="公开相册分页"
            loading={albums.loading}
            onPageChange={(next) => choose({ ...initial, input, query, page: next })}
          />
          <p>只展示公开相册中的照片，点选后立即更新首页。</p>
          {photos.error ? (
            <Retry error={photos.error} retry={refresh} />
          ) : !display.data ? (
            <p role="status">正在读取照片…</p>
          ) : !items.length ? (
            <Retry error="这本相册已没有可选的公开照片。" retry={refresh} />
          ) : (
            <>
              <ul aria-label="选择首页精选" className={s.photos} inert={holding} aria-busy={waiting}>
                {items.map((photo) => {
                  const ref = { albumId: photo.albumId, photoId: photo.id };
                  const index = slides.findIndex((item) => samePhoto(ref, item));
                  return (
                    <li key={photo.id}>
                      <button
                        type="button"
                        className={s.photoTile}
                        aria-label={photo.name}
                        aria-pressed={index >= 0}
                        aria-disabled={waiting}
                        onClick={() => {
                          if (!waiting) apply(ref, index >= 0 ? 'remove' : 'add');
                        }}
                      >
                        <Image unoptimized fill src={photo.thumbnail} alt="" onError={broken} />
                        {index >= 0 && <span className={s.photoPosition}>✓ {index + 1}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
              <ListPagination
                page={display.data.page}
                totalPages={display.data.totalPages}
                label="相册照片分页"
                loading={photos.loading}
                onPageChange={(next) => choose({ ...selection, id: album.id, photoPage: next })}
              />
            </>
          )}
        </>
      )}
    </>
  );
}

export default function FeaturedManager({ close }: { close(): void }) {
  const { slides, feature, loading, error, refresh } = usePreviewAlbums();
  const { access } = usePreviewAccount();
  const { contextHolder, notify } = useFeedbackMessage();
  const [open, setOpen] = useState(true);
  const [tab, setTab] = useState('order');
  // Picking waits for the album list followed by its photos.
  const [waiting, wait] = useTabWait(340);
  function select(next: string) {
    wait(next === 'pick');
    setTab(next);
  }
  const [selection, choose] = useState(initial);
  const [failed, fail] = useState(false);
  const order = useRef<HTMLOListElement>(null);
  const resume = useRef<{ id: string; action: FeatureAction } | null>(null);
  const broken = () => fail(true);
  const blocked = loading || !feature;

  useLayoutEffect(() => {
    if (loading || !resume.current) return;
    const { id, action } = resume.current;
    resume.current = null;
    const row = order.current?.querySelector('[data-photo="' + CSS.escape(id) + '"]');
    const button = row?.querySelector<HTMLButtonElement>('[data-action="' + action + '"]');
    const target =
      button && !button.disabled ? button : row?.querySelector<HTMLButtonElement>('button:enabled');
    target?.focus({ preventScroll: true });
  }, [loading, slides]);

  async function apply(photo: PhotoRef, action: FeatureAction) {
    if (blocked || !feature) return;
    const index = slides.findIndex((item) => samePhoto(photo, item));
    const target = action === 'remove' ? (slides[index + 1] ?? slides[index - 1]) : photo;
    if (!(await feature(photo, action))) return;
    if (order.current && target) resume.current = { id: target.photoId, action };
    notify(
      'success',
      action === 'add' ? '已加入首页精选' : action === 'remove' ? '已取消首页精选' : '已更新展示顺序'
    );
  }
  if (!access.admin) return null;
  return (
    <ConfigProvider theme={artzooTheme} button={{ autoInsertSpace: false }}>
      <PaperModal
        {...profileDialog}
        open={open}
        title="管理首页精选"
        footer={null}
        width={660}
        onCancel={() => setOpen(false)}
        afterClose={close}
      >
        {contextHolder}
        <div data-pause-page-wheel="" className={s.manager}>
          <CollectionTabs tabs={tabs} activeKey={tab} onTabChange={select} className={s.categories} />
          {failed && (
            <Retry
              error="部分缩略图暂时无法显示。"
              retry={() => {
                fail(false);
                refresh();
              }}
            />
          )}
          {error ? (
            <Retry error={error} retry={refresh} />
          ) : !feature && loading ? (
            <p role="status">正在读取精选照片…</p>
          ) : tab === 'order' || waiting ? (
            slides.length ? (
              <ol aria-label="首页展示顺序" ref={order} inert={waiting} aria-busy={waiting || loading}>
                {slides.map((item, i) => (
                  <li key={item.key} data-photo={item.photoId}>
                    <span>{i + 1}</span>
                    <Image unoptimized width={76} height={52} alt="" src={item.thumbnail} onError={broken} />
                    <div>
                      <strong>{item.name}</strong>
                      <small>{item.caption}</small>
                    </div>
                    <Button
                      type="text"
                      data-action="up"
                      disabled={!i}
                      aria-disabled={blocked || !i}
                      aria-label={'上移第 ' + (i + 1) + ' 张'}
                      onClick={() => apply(item, 'up')}
                    >
                      <MenuIcon name="down" />
                    </Button>
                    <Button
                      type="text"
                      data-action="down"
                      disabled={i === slides.length - 1}
                      aria-disabled={blocked || i === slides.length - 1}
                      aria-label={'下移第 ' + (i + 1) + ' 张'}
                      onClick={() => apply(item, 'down')}
                    >
                      <MenuIcon name="down" />
                    </Button>
                    <Button
                      type="text"
                      data-action="remove"
                      aria-disabled={blocked}
                      aria-label={'取消第 ' + (i + 1) + ' 张精选'}
                      onClick={() => apply(item, 'remove')}
                    >
                      取消精选
                    </Button>
                  </li>
                ))}
              </ol>
            ) : (
              <div className={s.empty} inert={waiting} aria-busy={waiting}>
                暂无精选照片{' '}
                <Button type="link" onClick={() => select('pick')}>
                  去选择
                </Button>
              </div>
            )
          ) : null}
          {tab === 'pick' && !error && (feature || !loading) && (
            <div hidden={waiting}>
              <Picker wait={wait} selection={selection} choose={choose} apply={apply} broken={broken} />
            </div>
          )}
        </div>
      </PaperModal>
    </ConfigProvider>
  );
}
