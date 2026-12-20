'use client';

import { useOffline, offlineDraft } from '../use-offline';
import dynamic from 'next/dynamic';
import { useEffect, useId, useRef, useState } from 'react';
import Image from 'next/image';
import PreviewImage from '../preview-image';
import { PHOTO_RULES } from '@artzoo/media/photo-contract';
import { CollectionSearch } from '../../../components/collection-controls';
import { usePreviewAccount } from '../profile/preview-account';
import { useLocalPhotos, type LocalPhoto } from '../preview-photos';
import { mentionOptions } from './daily-session';
import DailyToolbarIcon from '../../../components/daily/daily-toolbar-icon';
import type { InlineStickerInputRef } from '../../../components/stickers/inline-sticker-input';
import StickerPicker from '../../../components/stickers/sticker-picker';
import PaperModal from '../../../components/ui/paper-modal';
import styles from './daily-preview.module.css';

const InlineStickerInput = dynamic(() => import('../../../components/stickers/inline-sticker-input'), {
  loading: () => <div className={styles.publisherInputPlaceholder} aria-hidden="true" />
});

type Attachment = LocalPhoto & { file: File; ready: boolean };
const photoTypes = '.jpg,.jpeg,.png,.webp,.bmp,.gif,.tif,.tiff,.avif,.mpo';

export type DailyPreviewSubmission = { body: string; files: File[]; mentions: string[] };

function MemberPicker({ choose }: { choose: (id: string, label: string) => void }) {
  const { community, access } = usePreviewAccount();
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const options = mentionOptions(community).filter(
    (p) => p.id !== access.accountId && (p.name + ' ' + p.location).toLowerCase().includes(term)
  );
  return (
    <div data-pause-page-wheel="">
      <CollectionSearch
        className={styles.searchField}
        searchLabel="搜索要提及的成员"
        placeholder="搜索昵称或服务器"
        query={query}
        onQueryChange={setQuery}
        onSearch={setQuery}
        onClear={() => setQuery('')}
      />
      <ul className={styles.mentionList}>
        {options.map((p) => (
          <li key={p.id}>
            <button type="button" onClick={() => choose(p.id, p.label)}>
              <PreviewImage avatarSize={36} src={p.avatar} alt="" />
              <span>
                {p.name}
                <small>{p.location}</small>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {!options.length && <p role="status">没有找到匹配的成员</p>}
    </div>
  );
}

export default function DailyPreviewEditor({
  active,
  onCancel,
  onPublish,
  variant = 'share'
}: {
  active: boolean;
  variant?: 'share' | 'reply';
  onCancel(): void;
  onPublish?(submission: DailyPreviewSubmission): void;
}) {
  const [body, setBody] = useState('');
  const offline = useOffline();
  const published = useRef(false);
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [error, setError] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  const media = useLocalPhotos();
  const attachmentFeedbackId = useId();
  const [mentionOpen, setMentionOpen] = useState(false);
  const editorRef = useRef<InlineStickerInputRef>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const isReply = variant === 'reply';
  const ready = attachments.every((photo) => photo.ready);
  const canPublish = !!onPublish && ready && Boolean(body.trim() || attachments.length);

  useEffect(() => {
    if (active) editorRef.current?.focus();
  }, [active]);

  function publish() {
    if (!onPublish || !active || !ready || offline || published.current) return;
    const content = editorRef.current ? editorRef.current.read() : body;
    if (content === null) return;
    const hasText = Boolean(content.trim());
    if (!hasText && !attachments.length) return;
    published.current = true;
    try {
      onPublish({
        body: hasText ? content : '',
        mentions,
        files: attachments.map((attachment) => attachment.file)
      });
    } catch {
      published.current = false;
      setError('发布失败，内容已保留。请重试。');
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
      onSubmit={(event) => {
        event.preventDefault();
        publish();
      }}
    >
      <div className={styles.publisherField}>
        <InlineStickerInput
          ref={editorRef}
          aria-label={isReply ? '回复内容' : '分享内容'}
          autoFocus={active}
          disabled={!active}
          value={body}
          onChange={setBody}
          maxLength={Number.POSITIVE_INFINITY}
          minRows={isReply ? 3 : 5}
        />
        <p id={attachmentFeedbackId} className={styles.attachmentFeedback} role="status">
          {offline ? offlineDraft : error || (!onPublish && '暂时无法发布，草稿仅保留在当前页面。')}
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
            accept={photoTypes}
            multiple
            hidden
            onChange={({ currentTarget }) => addPictures(currentTarget)}
          />
          <button
            className={styles.publisherTool}
            type="button"
            aria-label="添加图片"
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
            aria-haspopup="dialog"
            aria-expanded={mentionOpen && active}
            onClick={() => setMentionOpen(true)}
          >
            <DailyToolbarIcon kind="mention" />
          </button>
          <StickerPicker
            className={styles.publisherTool}
            compact
            disabled={!active}
            onSelect={(id) => editorRef.current?.insertSticker(id) ?? false}
            onClosed={restoreEditorFocus}
          />
        </div>
        <div className={styles.publisherActions}>
          <button className={styles.cancelButton} type="button" onClick={onCancel}>
            取消
          </button>
          <button className={styles.publishButton} type="submit" disabled={!active || !canPublish || offline}>
            发布
          </button>
        </div>
      </div>

      <PaperModal
        title="选择要 @ 的成员"
        width={400}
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
              setMentions((current) => (current.includes(id) ? current : [...current, id]));
              setMentionOpen(false);
            }
          }}
        />
      </PaperModal>
    </form>
  );
}
