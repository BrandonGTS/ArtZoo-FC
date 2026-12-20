import { useOffline, offlineDraft } from '../use-offline';
import { Button, Input, Switch } from 'antd';
import { useRef, useState } from 'react';
import { Dialog, Choices } from '../management/controls';
import { apiWrite, errorDetail, useAstra } from '../client';
import { usePreviewAccount } from '../profile/preview-account';
import { albumCategories, albumChanged, type Album, type AlbumDraft } from './album-preview-data';
import s from './album-preview.module.css';

type Activity = { id: string; title: string; scene?: string };
function form(album?: Album): AlbumDraft {
  if (!album)
    return {
      name: '',
      description: '',
      category: '日常',
      visibility: 'MEMBERS',
      uploadMode: 'creator',
      uploadsClosed: false
    };
  const { name, description, category, visibility, uploadMode, uploadsClosed, activityId } = album;
  return { name, description, category, visibility, uploadMode, uploadsClosed, activityId };
}

export default function AlbumEditor({
  album,
  close,
  saved
}: {
  album?: Album;
  close(): void;
  saved(id: string): void;
}) {
  const { access } = usePreviewAccount();
  const { data, error, refresh } = useAstra<{ items: Activity[] }>(
    !album && access.canHost ? 'albums/linkable' : null,
    access.accountId
  );
  const [draft, change] = useState<AlbumDraft>(() => form(album));
  const [version, revise] = useState(album?.version);
  const [sending, send] = useState(false);
  const [problem, report] = useState('');
  const [conflict, warn] = useState(false);
  const offline = useOffline();
  const pending = useRef(false);
  const request = useRef<{ key: string; id: string } | undefined>(undefined);
  function patch(fields: Partial<AlbumDraft>) {
    if (!pending.current) change({ ...draft, ...fields });
  }
  const options = data?.items ?? [];
  const linked = options.find((item) => item.id === draft.activityId);
  async function submit() {
    if (pending.current || offline || conflict) return;
    if (!draft.name.trim()) {
      report('请填写相册名称。');
      return;
    }
    const body = { ...draft, name: draft.name.trim(), ...(album && { id: album.id, version }) };
    const key = JSON.stringify(body);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    pending.current = true;
    send(true);
    report('');
    try {
      const result = await apiWrite<{ id: string }>(
        album ? 'albums/edit' : 'albums/create',
        body,
        request.current.id
      );
      window.dispatchEvent(new Event(albumChanged));
      saved(result.id);
    } catch (cause) {
      const detail = errorDetail(cause);
      if (detail.code === 'CONFLICT' && album) {
        warn(true);
        window.dispatchEvent(new Event(albumChanged));
      }
      report(detail.message);
    } finally {
      pending.current = false;
      send(false);
    }
  }
  return (
    <Dialog
      title={album ? '编辑相册' : '创建相册'}
      close={() => {
        if (!pending.current) close();
      }}
      covered={sending}
      actions={
        <>
          <Button onClick={close} disabled={sending}>
            取消
          </Button>
          <Button
            type="primary"
            loading={sending}
            onClick={submit}
            disabled={offline || conflict || !draft.name.trim()}
          >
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
          id="album-name"
          autoComplete="off"
          value={draft.name}
          maxLength={100}
          onChange={(e) => patch({ name: e.target.value })}
          placeholder="给相册起个名字"
        />
        {offline && <p role="status">{offlineDraft}</p>}
        {problem && <p role="alert">{problem}</p>}
        {conflict && album && (
          <Button
            disabled={version === album.version}
            onClick={() => {
              change(form(album));
              revise(album.version);
              warn(false);
              report('');
            }}
          >
            重新载入最新相册
          </Button>
        )}
      </section>
      <section>
        <strong>相册分类</strong>
        {draft.activityId ? (
          <p>
            {draft.category} · {linked?.title ?? album?.activityTitle}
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
        {error && (
          <p role="alert">
            {error}
            <Button onClick={refresh}>重试</Button>
          </p>
        )}
        {!album && options.length > 0 && (
          <select
            className={s.link}
            aria-label="关联活动"
            value={draft.activityId ?? ''}
            onChange={(e) => {
              const item = options.find((x) => x.id === e.target.value);
              patch({
                activityId: item?.id,
                category: item?.scene === 'OFFLINE' ? '线下' : '活动',
                uploadMode: item ? 'activity' : 'creator'
              });
            }}
          >
            <option value="">不关联活动</option>
            {options.map((a) => (
              <option key={a.id} value={a.id}>
                {a.title}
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
        {draft.visibility === 'PUBLIC' && <p>访客可查看和保存预览图，已保存的副本无法追回。</p>}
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
