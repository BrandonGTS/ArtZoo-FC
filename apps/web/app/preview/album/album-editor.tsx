import { useOffline, offlineDraft } from '../use-offline';
import { Button, Input, Switch, type InputRef } from 'antd';
import { useRef, useState } from 'react';
import { Choices, Dialog } from '../management/controls';
import { formatPreviewDateTime } from '../preview-format';
import { usePreviewAccount } from '../profile/preview-account';
import type { PreviewActivity } from '../activities/activities-preview-data';
import {
  albumCategories,
  linkableActivities,
  saveAlbum,
  type Album,
  type AlbumDraft
} from './album-preview-data';
import { usePreviewAlbums } from './preview-albums';
import s from './album-preview.module.css';

export default function AlbumEditor({
  album,
  activities,
  close,
  done
}: {
  album?: Album;
  activities: PreviewActivity[];
  close(): void;
  done(next: Album): void;
}) {
  const { access, viewer } = usePreviewAccount();
  const { albums } = usePreviewAlbums();
  const [draft, change] = useState<AlbumDraft>(
    album ?? {
      name: '',
      description: '',
      category: '日常',
      visibility: 'MEMBERS',
      uploadMode: 'creator',
      uploadsClosed: false
    }
  );
  const offline = useOffline();
  const saved = useRef(false);
  const [error, fail] = useState('');
  const nameInput = useRef<InputRef>(null);
  function patch(fields: Partial<AlbumDraft>) {
    change({ ...draft, ...fields });
    fail('');
  }
  function save() {
    if (offline || saved.current) return;
    const result = saveAlbum(albums, access, viewer.name, draft, activities, Date.now(), album?.id);
    if (typeof result === 'string') {
      fail(result);
      nameInput.current?.focus();
    } else {
      saved.current = true;
      done(result);
    }
  }
  const options = linkableActivities(activities, albums, access);
  const linked = activities.find((a) => a.id === draft.activityId);
  return (
    <Dialog
      title={album ? '编辑相册' : '创建相册'}
      close={close}
      actions={
        <>
          <Button onClick={close}>取消</Button>
          <Button type="primary" disabled={offline || !draft.name.trim()} onClick={save}>
            {album ? '保存' : '创建相册'}
          </Button>
        </>
      }
    >
      <section>
        <label htmlFor="album-name">
          <strong>相册名称</strong>
        </label>
        <Input
          ref={nameInput}
          id="album-name"
          aria-invalid={!!error}
          autoComplete="off"
          value={draft.name}
          maxLength={100}
          onChange={(e) => patch({ name: e.target.value })}
          placeholder="给相册起个名字"
        />
        {offline && <p role="status">{offlineDraft}</p>}
        {error && <p role="alert">{error}</p>}
      </section>
      <section>
        <strong>相册分类</strong>
        {draft.activityId ? (
          <p>
            {linked?.scene === 'OFFLINE' ? '线下' : '活动'} · {linked?.title}
          </p>
        ) : (
          <div className={s.choices}>
            <Choices
              label="相册分类"
              options={albumCategories}
              value={draft.category}
              choose={(category) => patch({ category })}
            />
          </div>
        )}
        {!album && options.length > 0 && (
          <select
            className={s.link}
            aria-label="关联活动"
            value={draft.activityId ?? ''}
            onChange={(e) => patch({ activityId: e.target.value || undefined })}
          >
            <option value="">不关联活动</option>
            {options.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title} · {formatPreviewDateTime(a.startsAt).date}
              </option>
            ))}
          </select>
        )}
      </section>
      <section>
        <label htmlFor="album-description">
          <strong>相册说明</strong>
          <span>{draft.description.length} / 2000</span>
        </label>
        <Input.TextArea
          id="album-description"
          autoComplete="off"
          rows={3}
          maxLength={2000}
          value={draft.description}
          onChange={(e) => patch({ description: e.target.value })}
          placeholder="写一段说明（选填）"
        />
      </section>
      <section>
        <strong>可见范围</strong>
        <Choices
          label="可见范围"
          options={['仅成员可见', '公开可见']}
          value={draft.visibility === 'MEMBERS' ? '仅成员可见' : '公开可见'}
          choose={(v) => patch({ visibility: v === '公开可见' ? 'PUBLIC' : 'MEMBERS' })}
        />
        {draft.visibility === 'PUBLIC' && <p>访客也可以查看和保存相册中的照片。</p>}
      </section>
      <section>
        <strong>上传权限</strong>
        {draft.activityId ? (
          <p>有效报名参与者上传</p>
        ) : (
          <Choices
            label="上传权限"
            options={['仅创建者上传', '成员与朋友共同上传']}
            value={draft.uploadMode === 'creator' ? '仅创建者上传' : '成员与朋友共同上传'}
            choose={(v) => patch({ uploadMode: v === '仅创建者上传' ? 'creator' : 'community' })}
          />
        )}
        {album && (
          <label>
            暂停上传
            <Switch
              aria-label="暂停上传"
              checked={draft.uploadsClosed}
              onChange={(uploadsClosed) => patch({ uploadsClosed })}
            />
          </label>
        )}
      </section>
    </Dialog>
  );
}
