import { useLayoutEffect, useRef, useState } from 'react';
import { useOffline, offlineDraft } from '../use-offline';
import { usePreviewAccount } from './preview-account';
import { editFailure, prepareProfile, type ProfileUpload, type SaveAttempt } from './profile-draft';
import s from './profile-editor.module.css';

type Phase = 'upload' | 'write' | 'refresh';

export function useProfileEdit(close: () => void) {
  const { person, logged, viewerId, setPerson, setCover, refreshPerson } = usePreviewAccount();
  const [initial] = useState(person);
  const [open, setOpen] = useState(true);
  const [error, fail] = useState<ReturnType<typeof editFailure>>();
  const [conflict, markConflict] = useState(false);
  const [phase, setPhase] = useState<Phase>();
  const attempt = useRef<SaveAttempt>(undefined);
  const active = useRef<AbortController>(null);
  const offline = useOffline();
  const stale =
    !logged || viewerId !== initial.id || initial.version === undefined || person.version !== initial.version;
  const blocked = offline || stale || conflict || !!phase || !open;
  const committing = phase === 'write' || phase === 'refresh';

  useLayoutEffect(
    () => () => {
      active.current?.abort();
      active.current = null;
    },
    []
  );
  useLayoutEffect(() => {
    if (stale && phase === 'upload') active.current?.abort();
  }, [stale, phase]);

  async function save(draft: Parameters<typeof prepareProfile>[1], image?: ProfileUpload) {
    if (active.current || blocked) return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    fail(undefined);
    setPhase(image ? 'upload' : 'write');
    let writing = false;
    try {
      const submission = await prepareProfile(initial, draft, image, attempt.current, signal);
      signal.throwIfAborted();
      attempt.current = submission.attempt;
      const {
        next,
        attempt: { requestId }
      } = submission;
      setPhase('write');
      writing = true;
      if ('avatar' in next) await setPerson(next, requestId);
      else await setCover(next, requestId);
      if (!signal.aborted) setOpen(false);
    } catch (e) {
      if (signal.aborted) return;
      const detail = editFailure(e, writing);
      if (detail.conflict) markConflict(true);
      else fail(detail);
    } finally {
      if (active.current === controller) {
        active.current = null;
        setPhase(undefined);
      }
    }
  }

  async function refresh() {
    if (active.current || offline || phase) return;
    setPhase('refresh');
    fail(undefined);
    try {
      await refreshPerson();
      setOpen(false);
    } catch (e) {
      fail(editFailure(e, false));
    } finally {
      setPhase(undefined);
    }
  }
  return {
    initial,
    save,
    blocked,
    busy: !!phase,
    error,
    clearError: () => fail(undefined),
    dialog: {
      open,
      afterClose: close,
      onCancel() {
        if (committing) return;
        active.current?.abort();
        setOpen(false);
      },
      confirmLoading: phase === 'upload' || phase === 'write',
      cancelButtonProps: { disabled: committing },
      closable: !committing,
      cancelText: '取消',
      okText: '保存'
    },
    notice: (
      <>
        {offline && (
          <p className={s.error} role="status">
            {offlineDraft}
          </p>
        )}
        {phase === 'upload' && <p role="status">正在上传图片…</p>}
        {(conflict || stale) && !committing && open && (
          <p role="alert" className={s.error}>
            资料已更新，请刷新后重新编辑。{' '}
            <button type="button" disabled={offline || !!phase} onClick={refresh}>
              放弃修改并刷新
            </button>
          </p>
        )}
        {error?.field === 'form' && (
          <p className={s.error} role="alert">
            {error.message}
          </p>
        )}
      </>
    )
  };
}
