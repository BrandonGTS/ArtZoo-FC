'use client';

import { createPortal } from 'react-dom';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import DailyPreviewEditor, { type DailyPreviewSubmission } from './daily-preview-editor';
import { shareDraft } from './share-draft';
import styles from './daily-preview.module.css';

export default function DailyPreviewComposer({
  publishSlot,
  active = true,
  onPublish,
  imageKind,
  variant = 'share'
}: {
  publishSlot?: HTMLElement | null;
  active?: boolean;
  onPublish?(submission: DailyPreviewSubmission): Promise<void>;
  imageKind?: 'wish-reply' | 'album-reply';
  variant?: 'share' | 'reply';
}) {
  const { logged, hintLogin } = usePreviewIdentity();
  const { access } = usePreviewAccount();
  const [expanded, setExpanded] = useState(false);
  const [draft, setDraft] = useState<number | null>(null);
  const nextDraft = useRef(0);
  const keepDraft = useRef(false);
  const returnFocus = useRef(true);
  const containerRef = useRef<HTMLDivElement>(null);
  const mobilePrompt = useRef<HTMLButtonElement>(null);
  const promptRef = useRef<HTMLButtonElement>(null);
  const editorPanelRef = useRef<HTMLDivElement>(null);
  const editorPress = useRef<PointerEvent | null>(null);
  const editorId = useId();
  const isReply = variant === 'reply';
  const hasDraft = logged && !isReply && !expanded && shareDraft.forOwner(access.accountId);
  if (!logged && expanded) {
    setDraft(null);
    setExpanded(false);
  }

  function open() {
    if (expanded) return;
    if (!keepDraft.current) setDraft(++nextDraft.current);
    setExpanded(true);
  }

  function discardAndClose() {
    keepDraft.current = false;
    returnFocus.current = true;
    setExpanded(false);
  }

  async function publish(submission: DailyPreviewSubmission) {
    if (!onPublish) return;
    await onPublish(submission);
    discardAndClose();
  }

  useEffect(() => {
    if (!active || !expanded) return;

    const container = containerRef.current;
    if (!container) return;

    const ownerDocument = container.ownerDocument;
    let outsidePress: PointerEvent | null = null;

    const trackOutsidePress = (event: PointerEvent) => {
      outsidePress = event.button === 0 && !event.composedPath().includes(container) ? event : null;
    };

    const closeOnOutside = (event: MouseEvent) => {
      if (container.querySelector('form[aria-busy=true]')) return;
      const press = outsidePress;
      outsidePress = null;
      if (
        event.detail === 0 ||
        !press ||
        press === editorPress.current ||
        event.composedPath().includes(container)
      ) {
        return;
      }

      keepDraft.current = true;
      returnFocus.current = container.contains(ownerDocument.activeElement);
      setExpanded(false);
    };

    ownerDocument.addEventListener('pointerdown', trackOutsidePress, true);
    ownerDocument.addEventListener('click', closeOnOutside, true);
    return () => {
      ownerDocument.removeEventListener('pointerdown', trackOutsidePress, true);
      ownerDocument.removeEventListener('click', closeOnOutside, true);
    };
  }, [active, expanded]);

  useLayoutEffect(() => {
    if (expanded || draft === null) return;
    if (returnFocus.current) {
      const prompt = mobilePrompt.current?.offsetWidth ? mobilePrompt.current : promptRef.current;
      prompt?.focus({ preventScroll: true });
    }
    if (keepDraft.current) return;

    const transitions = editorPanelRef.current?.getAnimations() ?? [];
    let reopened = false;
    void Promise.allSettled(transitions.map((transition) => transition.finished)).then(() => {
      if (!reopened) setDraft(null);
    });

    return () => {
      reopened = true;
    };
  }, [expanded, draft]);

  return (
    <div
      ref={containerRef}
      className={isReply ? styles.replyComposer : styles.publisher}
      data-expanded={expanded ? '' : undefined}
      onPointerDownCapture={(event) => {
        // React also captures presses in the editor's portaled pickers here.
        editorPress.current = event.nativeEvent;
      }}
    >
      {publishSlot &&
        !expanded &&
        createPortal(
          <button
            ref={mobilePrompt}
            type="button"
            className={styles.mobilePublish}
            aria-controls={editorId}
            onClick={open}
          >
            <svg
              width="17"
              height="17"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M4 16L17 3l4 4L8 20l-5 1zM14 6l4 4" />
            </svg>
            {hasDraft ? '继续编辑' : '发日常'}
          </button>,
          publishSlot
        )}
      <div className={styles.publisherPanel} data-visible={!expanded ? '' : undefined} inert={expanded}>
        <div className={styles.publisherPanelContent}>
          <button
            className={styles.publisherPrompt}
            data-reply-prompt={isReply ? '' : undefined}
            type="button"
            aria-controls={editorId}
            aria-expanded={expanded}
            onClick={logged ? open : () => hintLogin('回复日常')}
            ref={promptRef}
          >
            {!logged ? '登录后回复' : isReply ? '写下回复…' : hasDraft ? '继续编辑草稿…' : '说点什么…'}
          </button>
        </div>
      </div>

      <div
        id={editorId}
        className={styles.publisherPanel}
        data-visible={expanded ? '' : undefined}
        inert={!expanded}
        ref={editorPanelRef}
      >
        <div className={styles.publisherPanelContent}>
          {logged && draft !== null && (
            <DailyPreviewEditor
              key={access.accountId + ':' + draft}
              active={active && expanded}
              variant={variant}
              imageKind={imageKind}
              onCancel={discardAndClose}
              onPublish={onPublish ? publish : undefined}
            />
          )}
        </div>
      </div>
    </div>
  );
}
