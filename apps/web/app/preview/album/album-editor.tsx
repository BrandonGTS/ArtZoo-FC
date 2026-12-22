import { useOffline, offlineDraft } from '../use-offline';
import { Button, Input, Select, Switch } from 'antd';
import { useCallback, useRef, useState } from 'react';
import { Choices } from '../creation-controls';
import { previewIcons } from '../home/preview-sidebar';
import PreviewImage from '../preview-image';
import home from '../home/home-preview.module.css';
import create from '../activities/create-activity-dialog.module.css';
import detail from '../activities/activity-detail-dialog.module.css';
import AlbumDialog from './album-dialog';
import styles from './album-dialog.module.css';
import { apiWrite, errorDetail, useAstra } from '../client';
import { usePreviewAccount } from '../profile/preview-account';
import { albumCategories, albumChanged, type Album, type AlbumDraft } from './album-preview-data';
import {
  activityLabel,
  activityOptionsPath,
  albumAccessLabel,
  albumActivity,
  albumFields,
  albumNameTooLong,
  automaticName,
  readActivityOptions,
  type ActivityOptions,
  type LinkableActivity
} from './album-activity';
import s from './album-preview.module.css';

const icons = {
  活动: previewIcons.activities,
  摄影: previewIcons.album,
  日常: previewIcons.daily,
  线下: 'M19 10c0 5-7 10-7 10S5 15 5 10a7 7 0 1 1 14 0zm-5 0a2 2 0 1 1-4 0 2 2 0 1 1 4 0z'
};
const categories = albumCategories.map((value) => ({ value, label: value, icon: icons[value] }));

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
    <AlbumDialog
      title={album ? '编辑相册' : '创建相册'}
      busy={sending}
      close={() => {
        if (!pending.current) close();
      }}
    >
      <form
        className={create.grid + ' ' + styles.form}
        data-pause-page-wheel=""
        aria-busy={sending}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className={create.formContent} inert={sending}>
          <section className={create.section}>
            <div className={create.kindField + ' ' + create.field}>
              {fields.activityId ? (
                <>
                  <h2>相册分类</h2>
                  <p>
                    {fields.category} · {linked ? activityLabel(linked) : album?.activityTitle}
                  </p>
                </>
              ) : (
                <Choices
                  label="相册分类"
                  wide
                  options={categories}
                  value={draft.category}
                  onChange={(category) => patch({ category })}
                />
              )}
              {lost && (
                <p role="alert">
                  请重新选择活动，或取消关联后创建普通相册。
                  <Button onClick={() => selectActivity()}>取消关联</Button>
                </p>
              )}
              {enabled && options.length > 0 && (
                <>
                  <div className={create.field}>
                    <label htmlFor="album-activity">关联活动</label>
                    <Select
                      id="album-activity"
                      aria-label="关联活动"
                      disabled={sending || loading}
                      value={lost ? '' : (choice?.id ?? '')}
                      onChange={(id) => selectActivity(options.find((item) => item.id === id))}
                      options={[
                        { label: '不关联活动', value: '' },
                        ...options.map((item) => ({ value: item.id, label: activityLabel(item) }))
                      ]}
                    />
                  </div>
                  <p className={create.caption}>按北京时间显示。创建后不能更换关联场次。</p>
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
            </div>
          </section>
          <section className={create.section}>
            <h2>基本信息</h2>
            <div className={create.field}>
              <label htmlFor="album-name">相册名称</label>
              <Input
                id="album-name"
                autoComplete="off"
                value={draft.name}
                aria-invalid={tooLong || undefined}
                aria-describedby={tooLong ? 'album-name-error' : undefined}
                maxLength={214}
                onChange={(e) => patch({ name: e.target.value })}
                placeholder={choice ? automaticName(choice) : '给相册起个名字'}
              />
              {tooLong && (
                <p id="album-name-error" role="alert">
                  自定义相册名称不能超过 100 字。
                </p>
              )}
            </div>
            <div className={create.field}>
              <label className={styles.line} htmlFor="album-description">
                相册说明<span>{descriptionLength} / 2000</span>
              </label>
              <Input.TextArea
                id="album-description"
                autoComplete="off"
                classNames={{ textarea: home.previewScrollbar }}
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
            </div>
          </section>
          <section className={create.section}>
            <h2>查看与上传</h2>
            <Choices
              label="可见范围"
              options={
                [
                  { value: 'MEMBERS', label: '仅成员可见' },
                  { value: 'PUBLIC', label: '公开可见' }
                ] as const
              }
              value={draft.visibility}
              onChange={(visibility) => patch({ visibility })}
            />
            {draft.visibility === 'PUBLIC' && (
              <p className={create.caption}>访客可查看和保存预览图，已保存的副本无法追回。</p>
            )}
            <div className={create.field + ' ' + styles.uploadOptions}>
              {fields.activityId ? (
                <>
                  <h3>上传权限</h3>
                  <p>仅本期有效报名者可上传。发起人也需要报名。</p>
                </>
              ) : (
                <Choices
                  label="上传权限"
                  options={
                    [
                      { value: 'creator', label: '仅创建者上传' },
                      { value: 'community', label: '成员与朋友共同上传' }
                    ] as const
                  }
                  value={draft.uploadMode}
                  onChange={(uploadMode) => patch({ uploadMode })}
                />
              )}
              {album && (
                <label className={styles.line}>
                  暂停上传
                  <Switch
                    aria-label="暂停上传"
                    checked={draft.uploadsClosed}
                    onChange={(uploadsClosed) => patch({ uploadsClosed })}
                  />
                </label>
              )}
            </div>
          </section>
        </div>
        <aside className={create.preview} aria-label="相册预览">
          <article className={styles.summary}>
            <div className={s.cover} aria-hidden="true">
              {album?.coverUrl ? (
                <PreviewImage src={album.coverUrl} fill alt="" />
              ) : (
                <span className={s.coverPlaceholder}>
                  <span>{fields.category}</span>
                </span>
              )}
            </div>
            <div className={s.caption}>
              <strong>{fields.name || '相册名称'}</strong>
              <span className={s.meta}>
                {fields.category} · {album ? album.count + ' 张照片' : '首张照片将成为封面'}
              </span>
            </div>
            {fields.description.trim() && <p>{fields.description.trim()}</p>}
            <small>{albumAccessLabel(fields)}</small>
          </article>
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

          <button
            className={detail.register + ' ' + create.publish}
            type="submit"
            disabled={sending || blocked}
          >
            {album ? '保存' : '创建相册'}
          </button>
          <Button type="text" disabled={sending} onClick={close}>
            取消
          </Button>
        </aside>
      </form>
    </AlbumDialog>
  );
}
