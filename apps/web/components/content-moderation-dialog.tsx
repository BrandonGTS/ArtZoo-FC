'use client';
import { ConfigProvider, Input } from 'antd';
import { useId, useState } from 'react';
import { usePreviewAccount } from '../app/preview/profile/preview-account';
import OperationMenu from './operation-menu';
import PaperModal from './ui/paper-modal';
import { artzooTheme } from './astra-theme';
import PreviewOperationIcon from '../app/preview/preview-operation-icon';
import homeStyles from '../app/preview/home/home-preview.module.css';
import styles from '../app/preview/daily/daily-preview.module.css';
const previewMenuItems = [
  { key: 'delete', label: '删除', danger: true, className: styles.dangerMenuAction },
  { key: 'moderate', label: '违规删除', danger: true, className: styles.dangerMenuAction }
];

export function PreviewManagementMenu({
  label,
  edit,
  onRequestDelete,
  menuDisabled,
  canDelete,
  canModerate
}: {
  label: string;
  edit?: { label: string; open(): void };
  onRequestDelete(reason?: string): void;
  menuDisabled: boolean;
  canDelete: boolean;
  canModerate?: boolean;
}) {
  const { access, viewer } = usePreviewAccount();
  const [moderating, setModerating] = useState<typeof viewer>();
  const moderate = !canDelete && access.admin && (canModerate ?? true);
  if (moderating && (!moderate || moderating !== viewer)) setModerating(undefined);
  if (!access.signed || (!canDelete && !moderate)) return null;
  return (
    <ConfigProvider
      theme={artzooTheme}
      button={{ autoInsertSpace: false }}
      getPopupContainer={(trigger) => trigger?.closest<HTMLElement>('.ant-modal-container') ?? document.body}
    >
      <OperationMenu
        label={label}
        items={[
          ...(canDelete && edit ? [{ key: 'edit', label: edit.label }] : []),
          ...previewMenuItems.filter((item) => (item.key === 'delete' ? canDelete : moderate))
        ]}
        icon={<PreviewOperationIcon />}
        compositeKeyboard
        onAction={(key) => {
          if (key === 'edit') edit?.open();
          else if (key === 'moderate') setModerating(viewer);
          else onRequestDelete();
        }}
        disabled={menuDisabled}
      />
      {moderate && moderating && (
        <PreviewModerationReason onClose={() => setModerating(undefined)} onNext={onRequestDelete} />
      )}
    </ConfigProvider>
  );
}

export function PreviewModerationReason({
  onClose,
  onNext,
  limit = 1000
}: {
  onClose(): void;
  onNext(reason: string): void;
  limit?: number;
}) {
  const [reason, setReason] = useState('');
  const overLimit = Array.from(reason.trim()).length > limit;
  const errorId = useId();
  return (
    <PaperModal
      title="违规删除"
      open
      width={440}
      zIndex={1100}
      onCancel={onClose}
      className={homeStyles.previewDialog}
      styles={{ container: { background: 'var(--cream)' } }}
      okButtonProps={{ disabled: !reason.trim() || overLimit }}
      okText="下一步"
      cancelText="取消"
      onOk={() => {
        if (!reason.trim() || overLimit) return;
        onClose();
        onNext(reason.trim());
      }}
    >
      <Input.TextArea
        autoFocus
        rows={3}
        aria-label="处理原因"
        placeholder="请填写处理原因"
        aria-invalid={overLimit || undefined}
        aria-describedby={overLimit ? errorId : undefined}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      {overLimit && (
        <p role="alert" id={errorId}>
          处理原因不能超过 {limit} 字。
        </p>
      )}
    </PaperModal>
  );
}

export function PreviewDeleteDialog({
  kind,
  open,
  onCancel,
  onConfirm,
  busy = false,
  afterClose
}: {
  kind: '心愿' | '分享' | '回复';
  open: boolean;
  onCancel(): void;
  onConfirm(): void;
  busy?: boolean;
  afterClose?(): void;
}) {
  return (
    <PaperModal
      title={'删除' + kind}
      width={440}
      zIndex={1100}
      open={open}
      confirmLoading={busy}
      closable={!busy}
      keyboard={!busy}
      onCancel={() => {
        if (!busy) onCancel();
      }}
      onOk={onConfirm}
      afterClose={afterClose}
      focusable={{ focusTriggerAfterClose: false }}
      cancelText="取消"
      cancelButtonProps={{ autoFocus: true, disabled: busy }}
      okText="删除"
      okButtonProps={{ danger: true, className: styles.confirmDeleteButton }}
      destroyOnHidden
      className={homeStyles.previewDialog}
      styles={{ container: { background: 'var(--cream)' } }}
    >
      <p>{kind === '回复' ? '这条回复及其跟帖将移除。' : '这条' + kind + '及其回复将移除。'}</p>
    </PaperModal>
  );
}
