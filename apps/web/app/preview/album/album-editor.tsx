import { useOffline, offlineDraft } from '../use-offline';
import { Button, Input, Switch } from 'antd';
import { useCallback, useRef, useState } from 'react';
import { Dialog, Choices } from '../management/controls';
import { apiWrite, errorDetail, useAstra } from '../client';
import { usePreviewAccount } from '../profile/preview-account';
import { albumCategories, albumChanged, type Album, type AlbumDraft } from './album-preview-data';
import {
  activityLabel,
  activityOptionsPath,
  albumActivity,
  albumFields,
  albumNameTooLong,
  automaticName,
  readActivityOptions,
  type ActivityOptions,
  type LinkableActivity
} from './album-activity';
import s from './album-preview.module.css';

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
  const enabled = !album && access.canHost;
  const [previous, keep] = useState<ActivityOptions>();
  const [choice, setChoice] = useState<LinkableActivity>();
  const [expired, expire] = useState(false);
  const read = useCallback(
    (path: string, signal: AbortSignal) => readActivityOptions(path, signal, previous),
    [previous]
  );
  const { data, error, loading, refresh } = useAstra(
    enabled ? activityOptionsPath(previous) : null,
    access.accountId,
    0,
    read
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
  const options = enabled ? (data?.items ?? previous?.items ?? []) : [];
  const linked = album ? albumActivity(album) : choice;
  const fields = albumFields(draft, choice, album);
  const tooLong = albumNameTooLong(fields.name, choice, album);
  const lost = !!choice && (!enabled || expired);
  const descriptionLength = Array.from(draft.description.trim()).length;
  const overLimit = descriptionLength > 2000;
  const blocked = offline || conflict || tooLong || overLimit || lost || !fields.name;

  function selectActivity(item?: LinkableActivity) {
    const automatic = !draft.name.trim() || (choice && draft.name === automaticName(choice));
    if (automatic) change({ ...draft, name: item ? automaticName(item) : '' });
    setChoice(item);
    expire(false);
    report('');
  }
  function reload() {
    // A rejected link must not silently turn the next submission into a regular album.
    if (choice) expire(true);
    keep(undefined);
    refresh();
  }
  async function submit() {
    if (pending.current || blocked) return;
    const body = { ...fields, expectedViewer: access.accountId, ...(album && { id: album.id, version }) };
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
      if (choice && ['CONFLICT', 'NOT_FOUND', 'FORBIDDEN'].includes(detail.code)) reload();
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
          <Button type="primary" loading={sending} onClick={submit} disabled={blocked}>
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
          aria-invalid={tooLong || undefined}
          maxLength={214}
          onChange={(e) => patch({ name: e.target.value })}
          placeholder={choice ? automaticName(choice) : '给相册起个名字'}
        />
        {tooLong && <p role="alert">自定义相册名称不能超过 100 字。</p>}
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
        {fields.activityId ? (
          <p>
            {fields.category} · {linked ? activityLabel(linked) : album?.activityTitle}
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
        {lost && (
          <p role="alert">
            请重新选择活动，或取消关联后创建普通相册。
            <Button onClick={() => selectActivity()}>取消关联</Button>
          </p>
        )}
        {enabled && options.length > 0 && (
          <>
            <select
              className={s.link}
              aria-label="关联活动"
              disabled={sending || loading}
              value={lost ? '' : (choice?.id ?? '')}
              onChange={(e) => selectActivity(options.find((item) => item.id === e.target.value))}
            >
              <option value="">不关联活动</option>
              {options.map((item) => (
                <option key={item.id} value={item.id}>
                  {activityLabel(item)}
                </option>
              ))}
            </select>
            <p>按北京时间显示。创建后不能更换关联场次。</p>
          </>
        )}
        {data?.next && (
          <Button disabled={sending} loading={loading} onClick={() => keep(data)}>
            加载更多活动
          </Button>
        )}
        {loading && <p role="status">正在读取可关联的活动…</p>}
        {error && (
          <p role="alert">
            {error}{' '}
            <Button disabled={sending} onClick={reload}>
              重新读取活动
            </Button>
          </p>
        )}
      </section>
      <section>
        <label htmlFor="album-description">
          <strong>相册说明</strong>
          <span>{descriptionLength} / 2000</span>
        </label>
        <Input.TextArea
          id="album-description"
          autoComplete="off"
          rows={3}
          aria-invalid={overLimit || undefined}
          aria-describedby={overLimit ? 'album-description-error' : undefined}
          value={draft.description}
          onChange={(e) => patch({ description: e.target.value })}
          placeholder="写一段说明（选填）"
        />
        {overLimit && (
          <p id="album-description-error" role="alert">
            相册说明不能超过 2000 字。
          </p>
        )}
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
        {fields.activityId ? (
          <p>仅本期有效报名者可上传。发起人也需要报名。</p>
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
