'use client';

import { shareDraft } from './share-draft';
import { dailyDraft, type DailyPreviewSubmission } from './daily-publish';
import { errorDetail, useAstra } from '../client';
import { useOffline, offlineDraft } from '../use-offline';
import dynamic from 'next/dynamic';
import { useEffect, useLayoutEffect, useId, useRef, useState } from 'react';
import Image from 'next/image';
import PreviewImage from '../preview-image';
import { PHOTO_RULES } from '@artzoo/media/photo-contract';
import { CollectionSearch, ListPagination } from '../../../components/collection-controls';
import { usePreviewAccount } from '../profile/preview-account';
import { useLocalPhotos, type LocalPhoto } from '../preview-photos';
import { mentionOptions, type DailyMember } from './daily-session';
import DailyToolbarIcon from '../../../components/daily/daily-toolbar-icon';
import type { InlineStickerInputRef } from '../../../components/stickers/inline-sticker-input';
import StickerPicker from '../../../components/stickers/sticker-picker';
import { profileDialog } from '../profile/profile-dialog';
import PaperModal from '../../../components/ui/paper-modal';
import styles from './daily-preview.module.css';

const InlineStickerInput = dynamic(() => import('../../../components/stickers/inline-sticker-input'), {
  loading: () => (
    <div className={styles.publisherInputPlaceholder} data-input-placeholder aria-hidden="true" />
  )
});

type Attachment = LocalPhoto & { file: File; ready: boolean };
const photoTypes = '.jpg,.jpeg,.png,.webp,.bmp,.gif,.tif,.tiff,.avif,.mpo';

export type { DailyPreviewSubmission } from './daily-publish';

function MemberPicker({ choose }: { choose: (id: string, label: string) => void }) {
  const { access } = usePreviewAccount();
  const [query, setQuery] = useState('');
  const [page, change] = useState(1);
  const [term, search] = useState('');
  function type(value: string) {
    setQuery(value);
    change(1);
  }
  const path =
    'members/candidates?' +
    new URLSearchParams({
      picker: '1',
      expectedViewer: access.accountId,
      q: term,
      page: String(page)
    });
  const delaying = term !== query.trim();
  const result = useAstra<{ page: number; totalPages: number; items: Omit<DailyMember, 'active'>[] }>(
    access.signed && !delaying ? path : null,
    access.accountId
  );
  const options = mentionOptions((result.data?.items ?? []).map((item) => ({ ...item, active: true })));
  return (
    <div className={styles.mentionPicker} data-pause-page-wheel="">
      <CollectionSearch
        autoFocus
        className={styles.searchField}
        searchLabel="搜索要提及的成员"
        placeholder="搜索昵称或服务器"
        maxLength={80}
        query={query}
        onQueryChange={type}
        onSearch={(value) => search(value.trim())}
        onClear={() => {
          type('');
          search('');
        }}
      />
      <div className={styles.mentionResults} key={path}>
        <ul className={styles.mentionList}>
          {options.map((p) => (
            <li key={p.id}>
              <button type="button" onClick={() => choose(p.id, p.label)}>
                <PreviewImage avatarSize={44} src={p.avatar} alt="" />
                <span>
                  <strong>{p.name}</strong>
                  <small>{p.location}</small>
                </span>
              </button>
            </li>
          ))}
        </ul>
        {result.error ? (
          <p role="alert">
            无法读取成员。
            <button type="button" onClick={result.refresh}>
              重试
            </button>
          </p>
        ) : result.loading || delaying ? (
          <p role="status">正在查找成员…</p>
        ) : (
          !options.length && <p role="status">没有找到匹配的成员</p>
        )}
      </div>
      <div className={styles.mentionPages}>
        {result.data && (
          <ListPagination
            label="提及成员分页"
            page={result.data.page}
            totalPages={result.data.totalPages}
            onPageChange={change}
          />
        )}
      </div>
    </div>
  );
}

export default function DailyPreviewEditor({
  active,
  onCancel,
  onPublish,
  imageKind,
  variant = 'share'
}: {
  active: boolean;
  imageKind?: 'wish-reply' | 'album-reply';
  variant?: 'share' | 'reply';
  onCancel(): void;
  onPublish?(submission: DailyPreviewSubmission): Promise<void>;
}) {
  const { access } = usePreviewAccount();
  const ownerId = access.accountId;
  const isReply = variant === 'reply';
  const [text, setText] = useState(
    () =>
      (!isReply && shareDraft.forOwner(ownerId)) || {
        owner: ownerId,
        body: '',
        mentions: {} as Record<string, string>
      }
  );
  const { body, mentions } = text;
  const latest = useRef(text);
  useLayoutEffect(() => {
    latest.current = text;
    if (!isReply) shareDraft.save(text);
  }, [isReply, text]);
  const offline = useOffline();
  const published = useRef(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [error, setError] = useState('');
  const media = useLocalPhotos();
  const attachmentFeedbackId = useId();
  const [mentionOpen, setMentionOpen] = useState(false);
  const editorRef = useRef<InlineStickerInputRef>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [prepare] = useState(() => dailyDraft(ownerId, isReply, undefined, imageKind));
  const [sending, stage] = useState('');
  const busy = !!sending;
  const operation = useRef<AbortController>(null);
  useEffect(() => () => operation.current?.abort(), [ownerId]);
  const ready = !busy && attachments.every((photo) => photo.ready);
  const canPublish = !!onPublish && ready && Boolean(body.trim() || attachments.length);

  useEffect(() => {
    if (active) editorRef.current?.focus();
  }, [active]);

  async function publish() {
    if (!onPublish || !active || !ready || offline || published.current) return;
    const content = editorRef.current ? editorRef.current.read() : body;
    if (content === null || (!content.trim() && !attachments.length)) return;
    const limit = isReply ? 2000 : 5000;
    if (Array.from(content.trim()).length > limit)
      return setError((isReply ? '回复' : '分享') + '最多 ' + limit + ' 字。');
    const selected = Object.keys(mentions).filter((id) => content.includes('@' + mentions[id]));
    if (selected.length > 20) return setError('一次最多提醒 20 位成员。');
    const controller = new AbortController();
    operation.current = controller;
    published.current = true;
    setError('');
    stage(attachments.length ? '正在上传图片…' : '正在发布…');
    try {
      const submission = await prepare(
        ownerId,
        content,
        selected,
        attachments.map((a) => a.file),
        controller.signal,
        (p) => {
          stage('已上传 ' + p.completed + ' / ' + p.count + ' 张图片');
        }
      );
      controller.signal.throwIfAborted();
      stage('正在发布…');
      await onPublish(submission);
      if (!isReply) shareDraft.discard(latest.current);
    } catch (reason) {
      if (!controller.signal.aborted) setError(errorDetail(reason).message + ' 内容已保留。');
    } finally {
      if (operation.current === controller) {
        published.current = false;
        operation.current = null;
        stage('');
      }
    }
  }

  function addPictures(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []);
    const images = files.filter(
      (file) =>
        (!file.type || file.type.startsWith('image/')) &&
        photoTypes.split(',').some((suffix) => file.name.toLowerCase().endsWith(suffix))
    );
    const valid = images.filter((file) => file.size > 0 && file.size <= PHOTO_RULES.maxBytes);
    const selected = valid
      .slice(0, PHOTO_RULES.maxBatch - attachments.length)
      .map((file) => ({ ...media.create(file), file, ready: false }));
    setError(
      images.length !== files.length
        ? '请选择图片文件'
        : valid.length !== images.length
          ? '请选择不超过 30 MiB 的非空图片'
          : valid.length !== selected.length
            ? '每次最多选择 10 张图片'
            : ''
    );
    if (selected.length) setAttachments((current) => [...current, ...selected]);
    input.value = '';
  }

  function removePicture(id: string, message = '') {
    media.release([{ id }]);
    setError(message);
    setAttachments((current) => current.filter((photo) => photo.id !== id));
  }

  function restoreEditorFocus() {
    if (active) editorRef.current?.focus();
  }

  return (
    <form
      className={isReply ? styles.publisherEditor + ' ' + styles.replyEditor : styles.publisherEditor}
      aria-label={isReply ? '发布回复' : '发布分享'}
      method="post"
      aria-busy={busy}
      onSubmit={(event) => {
        event.preventDefault();
        void publish();
      }}
    >
      <div className={styles.publisherField}>
        <InlineStickerInput
          ref={editorRef}
          aria-label={isReply ? '回复内容' : '分享内容'}
          autoFocus={active}
          disabled={!active || busy}
          value={body}
          onChange={(body) => setText((current) => (current.body === body ? current : { ...current, body }))}
          maxLength={Number.POSITIVE_INFINITY}
          minRows={isReply ? 3 : 5}
        />
        <p id={attachmentFeedbackId} className={styles.attachmentFeedback} role="status">
          {sending ||
            (offline ? offlineDraft : error || (!onPublish && '暂时无法发布，草稿仅保留在当前页面。'))}
        </p>
      </div>

      {attachments.length > 0 && (
        <ul className={styles.publisherAttachments} aria-label="已选图片">
          {attachments.map(({ id, file }) => (
            <li key={id}>
              <Image
                alt={file.name}
                unoptimized
                fill
                loading="eager"
                src={id}
                onError={() => removePicture(id, '无法预览这张图片，请重新选择')}
                onLoad={() =>
                  setAttachments((current) =>
                    current.map((photo) => (photo.id === id ? { ...photo, ready: true } : photo))
                  )
                }
              />
              <button
                className={styles.removeAttachment}
                disabled={busy}
                type="button"
                aria-label={'移除图片：' + file.name}
                onClick={() => removePicture(id)}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className={styles.publisherFooter}>
        <div className={styles.publisherTools} role="group" aria-label="分享编辑工具">
          <input
            ref={fileInputRef}
            type="file"
            disabled={busy}
            accept={photoTypes}
            multiple
            hidden
            onChange={({ currentTarget }) => addPictures(currentTarget)}
          />
          <button
            className={styles.publisherTool}
            type="button"
            aria-label="添加图片"
            disabled={busy}
            aria-describedby={error ? attachmentFeedbackId : undefined}
            onClick={() => {
              setError('');
              fileInputRef.current?.click();
            }}
          >
            <DailyToolbarIcon kind="photo" />
          </button>
          <button
            className={styles.publisherTool}
            type="button"
            aria-label="@ 用户"
            disabled={busy}
            aria-haspopup="dialog"
            aria-expanded={mentionOpen && active}
            onClick={() => setMentionOpen(true)}
          >
            <DailyToolbarIcon kind="mention" />
          </button>
          <StickerPicker
            className={styles.publisherTool}
            compact
            disabled={!active || busy}
            onSelect={(id) => editorRef.current?.insertSticker(id) ?? false}
            onClosed={restoreEditorFocus}
          />
        </div>
        <div className={styles.publisherActions}>
          <button
            className={styles.cancelButton}
            type="button"
            disabled={sending === '正在发布…'}
            onClick={() => {
              if (busy) operation.current?.abort();
              else {
                if (!isReply) shareDraft.discard(latest.current);
                onCancel();
              }
            }}
          >
            {busy && sending !== '正在发布…' ? '取消上传' : '取消'}
          </button>
          <button className={styles.publishButton} type="submit" disabled={!active || !canPublish || offline}>
            发布
          </button>
        </div>
      </div>

      <PaperModal
        {...profileDialog}
        title={
          <span className={styles.mentionTitle}>
            <span aria-hidden="true">@</span> 选择成员
          </span>
        }
        width={480}
        destroyOnHidden
        open={mentionOpen && active}
        footer={null}
        focusable={{ focusTriggerAfterClose: false }}
        afterClose={restoreEditorFocus}
        onCancel={() => setMentionOpen(false)}
      >
        <MemberPicker
          choose={(id, label) => {
            if (editorRef.current?.insertText('@' + label + ' ')) {
              setText((current) => ({ ...current, mentions: { ...current.mentions, [id]: label } }));
              setMentionOpen(false);
            }
          }}
        />
      </PaperModal>
    </form>
  );
}
