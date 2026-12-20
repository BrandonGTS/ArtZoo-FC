import { Button, ConfigProvider, Select } from 'antd';
import Image from 'next/image';
import { useState } from 'react';
import { CollectionTabs } from '../../../components/collection-controls';
import { artzooTheme } from '../../../components/astra-theme';
import PaperModal from '../../../components/ui/paper-modal';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { profileDialog } from '../profile/profile-dialog';
import MenuIcon from '../profile/menu-icon';
import { usePreviewAlbums } from './preview-albums';
import { samePhoto, type FeatureAction, type PhotoRef } from './featured';
import s from './album-preview.module.css';

const tabs = [
  { key: 'order', label: '展示顺序' },
  { key: 'pick', label: '选择照片' }
];

export default function FeaturedManager({ close }: { close(): void }) {
  const { slides, albums, feature } = usePreviewAlbums();
  const { contextHolder, notify } = useFeedbackMessage();
  const [open, setOpen] = useState(true);
  const [tab, select] = useState('order');
  const [id, choose] = useState<string>();
  const options = albums.filter((a) => a.visibility === 'PUBLIC' && a.photos.some((p) => 'url' in p));
  const album = options.find((a) => a.id === id) ?? options[0];

  function apply(photo: PhotoRef, action: FeatureAction) {
    if (!feature?.(photo, action)) return notify('error', '暂时无法更新精选照片，请稍后再试。');
    notify(
      'success',
      action === 'add' ? '已加入首页精选' : action === 'remove' ? '已取消首页精选' : '已更新展示顺序'
    );
  }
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
          {tab === 'order' ? (
            slides.length ? (
              <ol aria-label="首页展示顺序">
                {slides.map((item, i) => (
                  <li key={item.key}>
                    <span>{i + 1}</span>
                    <Image unoptimized width={76} height={52} alt="" src={item.artwork} />
                    <div>
                      <strong>{item.name}</strong>
                      <small>{item.followCover ? '相册封面' : item.caption}</small>
                    </div>
                    <Button
                      type="text"
                      disabled={!feature || !i}
                      aria-label={'上移第 ' + (i + 1) + ' 张'}
                      onClick={() => apply(item, 'up')}
                    >
                      <MenuIcon name="down" />
                    </Button>
                    <Button
                      type="text"
                      disabled={!feature || i === slides.length - 1}
                      aria-label={'下移第 ' + (i + 1) + ' 张'}
                      onClick={() => apply(item, 'down')}
                    >
                      <MenuIcon name="down" />
                    </Button>
                    <Button type="text" disabled={!feature} onClick={() => apply(item, 'remove')}>
                      取消精选
                    </Button>
                  </li>
                ))}
              </ol>
            ) : (
              <div className={s.empty}>
                暂无精选照片{' '}
                <Button type="link" onClick={() => select('pick')}>
                  去选择
                </Button>
              </div>
            )
          ) : album ? (
            <>
              <Select
                aria-label="公开相册"
                value={album.id}
                onChange={choose}
                options={options.map((a) => ({ value: a.id, label: a.name }))}
              />
              <p>
                {feature
                  ? '只展示公开相册中的照片，点选后立即更新首页。'
                  : '精选照片暂时无法修改，请稍后再试。'}
              </p>
              <ul aria-label="选择首页精选" className={s.photos}>
                {album.photos.map((photo) => {
                  if (!('url' in photo)) return null;
                  const ref = { albumId: album.id, photoId: photo.id };
                  const index = slides.findIndex((item) => samePhoto(ref, item));
                  return (
                    <li key={photo.id}>
                      <button
                        type="button"
                        className={s.photoTile}
                        aria-label={photo.name}
                        aria-pressed={index >= 0}
                        disabled={!feature}
                        onClick={() => apply(ref, index >= 0 ? 'remove' : 'add')}
                      >
                        <Image unoptimized fill src={photo.url} alt="" />
                        {index >= 0 && <span className={s.photoPosition}>✓ {index + 1}</span>}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <p className={s.empty}>公开相册中还没有可选照片</p>
          )}
        </div>
      </PaperModal>
    </ConfigProvider>
  );
}
