'use client';

import { Button, Input, Select, ConfigProvider } from 'antd';
import { useEffect, useId, useRef, useState } from 'react';
import { useHydrated } from '../../../components/account/use-hydrated';
import DiscardDraftModal from '../discard-draft-modal';
import PaperModal from '../../../components/ui/paper-modal';
import home from '../home/home-preview.module.css';
import { usePreviewAccount } from '../profile/preview-account';
import { apiRead, apiWrite, useAstra, errorDetail } from '../client';
import { createImageBatch } from '../media-client';
import { wishChanged, type Wish } from './wish-session';
import { useOffline, offlineDraft } from '../use-offline';
import { PreviewCoverInput, readPreviewImage } from '../preview-cover-input';
import activity from '../activities/create-activity-dialog.module.css';
import { usePaperViewport, phoneSheet } from './use-paper-viewport';
import styles from './wish-board.module.css';

const categories = ['坐骑收集', '高难挑战', '生产采集', '探索冒险', '成就收集', '其他心愿'];
export default function WishComposer({
  onCancel,
  onSaved,
  formRef,
  initial
}: {
  onCancel(): void;
  onSaved(wish: Wish): void | Promise<void>;
  formRef?: React.Ref<HTMLFormElement>;
  initial?: Wish;
}) {
  const {
    access: { accountId }
  } = usePreviewAccount();
  const upload = useRef<ReturnType<typeof createImageBatch> | undefined>(undefined);
  const submission = useRef<{ key: string; requestId: string; saved?: string } | undefined>(undefined);
  const pending = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pending.current?.abort(), []);
  const [posted, setPosted] = useState(false);
  const [draftVersion, setDraftVersion] = useState(0);
  const [category, setCategory] = useState(initial?.category ?? '坐骑收集');
  const [cover, setCover] = useState(initial?.coverUrl ?? '');
  const [error, setError] = useState('');
  const offline = useOffline();
  const [sending, setSending] = useState(false);
  const submitting = useRef(false);
  const [sendError, setSendError] = useState('');
  const [reading, setReading] = useState(false);
  const rev = useRef(0);
  const id = useId();
  const editor = useRef<HTMLElement>(null);
  usePaperViewport(editor);
  return (
    <section
      className="wb-sheet wb-compose-paper"
      ref={editor}
      data-editor
      data-surface="vellum"
      role={initial ? 'group' : 'dialog'}
      aria-modal={initial ? undefined : true}
      aria-labelledby={id}
    >
      <div>
        <h2 id={id}>{initial ? '编辑心愿单' : '添加心愿单'}</h2>
        <form
          ref={formRef}
          data-wish-form
          data-changed={
            initial && !posted && (category !== initial.category || cover !== (initial.coverUrl ?? ''))
          }
          autoComplete="off"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const data = new FormData(form);
            const get = (name: string) => String(data.get(name) ?? '').trim();
            // Native maxlength counts UTF-16 units and can cut off a valid final character.
            for (const [name, limit] of Object.entries({ title: 100, time: 120, body: 1000 })) {
              const value = get(name);
              if (!value || Array.from(value).length > limit) {
                const field = form.elements.namedItem(name) as HTMLInputElement | HTMLTextAreaElement;
                field.setCustomValidity(value ? '请填写不超过 ' + limit + ' 个字符。' : '请填写这项内容');
                field.reportValidity();
                return;
              }
            }
            if (reading || offline || submitting.current) return;
            setSendError('');
            submitting.current = true;
            setSending(true);
            const controller = new AbortController();
            pending.current = controller;
            const { signal } = controller;
            try {
              let ticket = submission.current;
              if (!ticket?.saved) {
                const coverUrl = upload.current
                  ? (await upload.current.run(accountId, { signal }))[0]!.preview
                  : cover;
                signal.throwIfAborted();
                const input = {
                  expectedViewer: accountId,
                  title: get('title'),
                  body: get('body'),
                  time: get('time'),
                  category,
                  coverUrl,
                  ...(initial && { id: initial.id, version: initial.version })
                };
                const key = JSON.stringify(input);
                if (ticket?.key !== key)
                  submission.current = ticket = { key, requestId: crypto.randomUUID() };
                const committed = await apiWrite<{ id: string }>(
                  initial ? 'wishes/edit' : 'wishes/publish',
                  input,
                  ticket.requestId
                );
                ticket.saved = committed.id;
                if (signal.aborted) {
                  window.dispatchEvent(new Event(wishChanged));
                  return;
                }
                setPosted(true);
              }
              const fresh = await apiRead<Wish>('wishes/detail?id=' + ticket.saved, signal);
              if (signal.aborted) return;
              if (initial) window.dispatchEvent(new Event(wishChanged));
              await onSaved(fresh);
              if (signal.aborted) return;
              submission.current = undefined;
              upload.current = undefined;
              setPosted(false);
              setDraftVersion((version) => version + 1);
              setCategory('坐骑收集');
              setCover('');
              setError('');
            } catch (cause) {
              if (!signal.aborted)
                setSendError(
                  submission.current?.saved
                    ? '已保存，暂时无法读取。请重新加载。'
                    : errorDetail(cause).message
                );
            } finally {
              submitting.current = false;
              if (!signal.aborted) setSending(false);
            }
          }}
          onInput={(event) => {
            const field = event.target;
            if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
              field.setCustomValidity('');
          }}
        >
          <div className="wb-compose-fields" key={draftVersion} inert={sending || posted}>
            <div className="wb-compose-field wb-compose-wide">
              <label htmlFor={id + 'title'}>心愿名称</label>
              <Input
                id={id + 'title'}
                name="title"
                defaultValue={initial?.title}
                required
                placeholder="例如 周末一起挖宝"
              />
            </div>
            <div className="wb-compose-field">
              <label htmlFor={id + 'category'}>分类</label>
              <Select
                id={id + 'category'}
                value={category}
                options={categories.map((value) => ({ value, label: value }))}
                onChange={setCategory}
              />
            </div>
            <div className="wb-compose-field">
              <label htmlFor={id + 'time'}>方便时间</label>
              <Input
                id={id + 'time'}
                name="time"
                defaultValue={initial?.time}
                required
                placeholder="比如周六晚饭后"
              />
            </div>
            <div className="wb-compose-field wb-compose-wide">
              <label htmlFor={id + 'body'}>心愿说明</label>
              <Input.TextArea id={id + 'body'} name="body" defaultValue={initial?.body} rows={3} required />
            </div>
          </div>
          <div className="wb-compose-aside">
            <div className="wb-compose-field">
              <span>配图（选填）</span>
              <div className={styles.cover + ' ' + activity.cover} data-filled={Boolean(cover)}>
                {cover && (
                  <div
                    role="img"
                    aria-label="配图预览"
                    className={activity.coverImage}
                    style={{ backgroundImage: 'url("' + cover + '")' }}
                  />
                )}
                <PreviewCoverInput
                  disabled={sending || posted}
                  label={reading ? '正在读取图片' : cover ? '更换图片' : '添加图片'}
                  errorId={error ? id + 'err' : undefined}
                  onChange={async (e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (!file) return;
                    const selection = ++rev.current;
                    setReading(true);
                    setError('');
                    try {
                      const batch = createImageBatch(accountId, [file], 'wish');
                      const url = await readPreviewImage(file);
                      if (selection === rev.current) {
                        upload.current = batch;
                        setCover(url);
                      }
                    } catch (cause) {
                      if (selection === rev.current)
                        setError(
                          errorDetail(cause).code === 'VALIDATION_ERROR'
                            ? errorDetail(cause).message
                            : '无法读取图片，请重新选择'
                        );
                    } finally {
                      if (selection === rev.current) setReading(false);
                    }
                  }}
                />
              </div>
              {error && (
                <span id={id + 'err'} role="alert">
                  {error}
                </span>
              )}
              {cover && (
                <Button
                  type="text"
                  disabled={sending || posted}
                  onClick={() => {
                    rev.current++;
                    upload.current = undefined;
                    setCover('');
                    setError('');
                    setReading(false);
                  }}
                >
                  移除图片
                </Button>
              )}
            </div>
            {(offline || sendError) && <p role="alert">{offline ? offlineDraft : sendError}</p>}
            {sending && <p role="status">{posted ? '正在读取心愿…' : '正在保存心愿…'}</p>}
            <div className="wb-compose-actions">
              <Button shape="round" disabled={sending} onClick={onCancel}>
                {posted ? '关闭' : '取消'}
              </Button>
              <Button shape="round" type="primary" htmlType="submit" disabled={offline || sending || reading}>
                {posted ? '重新加载' : initial ? '保存修改' : '贴上心愿板'}
              </Button>
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}

export function WishEdit({ id, close }: { id: string; close(): void }) {
  const { access } = usePreviewAccount();
  const hydrated = useHydrated();
  const { data, error, loading, refresh } = useAstra<Wish>(
    access.signed ? 'wishes/detail?id=' + encodeURIComponent(id) : null,
    access.accountId
  );
  const [discardOpen, setDiscardOpen] = useState(false);
  const editForm = useRef<HTMLFormElement>(null);
  function cancelEdit() {
    const form = editForm.current;
    if (form && data && matchMedia(phoneSheet).matches) {
      const fields = new FormData(form);
      const dirty =
        fields.get('title') !== data.title ||
        fields.get('time') !== data.time ||
        fields.get('body') !== data.body ||
        form.dataset.changed === 'true';
      if (dirty) return setDiscardOpen(true);
    }
    close();
  }
  if (!hydrated) return <p role="status">正在加载心愿…</p>;
  const ready = data?.mine && !error;
  return (
    <ConfigProvider button={{ autoInsertSpace: false }}>
      <PaperModal
        open
        title="编辑心愿单"
        keyboard={!discardOpen}
        mask={{ closable: !discardOpen }}
        focusable={{ trap: !discardOpen }}
        wrapProps={{ inert: discardOpen }}
        width="40rem"
        onCancel={cancelEdit}
        className={home.previewDialog + ' ' + styles.root + (ready ? ' ' + styles.editModal : '')}
        classNames={ready ? { container: styles.notice, header: home.visuallyHidden } : undefined}
        closable={!ready}
        footer={null}
      >
        {ready ? (
          <WishComposer
            key={data.id}
            formRef={editForm}
            initial={data}
            onCancel={cancelEdit}
            onSaved={close}
          />
        ) : loading ? (
          <p role="status">正在读取…</p>
        ) : error ? (
          <p role="alert">
            {error} <Button onClick={refresh}>重试</Button>
          </p>
        ) : (
          <p>只有作者能修改这张心愿单。</p>
        )}
      </PaperModal>
      <DiscardDraftModal
        open={discardOpen}
        title="放弃心愿修改？"
        onCancel={() => setDiscardOpen(false)}
        onDiscard={close}
      />
    </ConfigProvider>
  );
}
