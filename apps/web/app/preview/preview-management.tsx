'use client';
import { ConfigProvider } from 'antd';
import OperationMenu from '../../components/operation-menu';
import PaperModal from '../../components/ui/paper-modal';
import { artzooTheme } from '../../components/providers';
import PreviewOperationIcon from './preview-operation-icon';
import homeStyles from './home/home-preview.module.css';
import styles from './daily/daily-preview.module.css';
const previewMenuItems = [
  { key: 'delete', label: '删除', danger: true, className: styles.dangerMenuAction },
  { key: 'moderate', label: '违规删除', danger: true, className: styles.dangerMenuAction }
];

export function PreviewManagementMenu({
  label,
  onRequestDelete,
  menuDisabled,
  canDelete = true,
  canModerate = true
}: {
  label: string;
  onRequestDelete(): void;
  menuDisabled: boolean;
  canDelete?: boolean;
  canModerate?: boolean;
}) {
  if (!canDelete && !canModerate) return null;
  return (
    <ConfigProvider
      theme={artzooTheme}
      button={{ autoInsertSpace: false }}
      getPopupContainer={(trigger) => trigger?.closest<HTMLElement>('.ant-modal-container') ?? document.body}
    >
      <OperationMenu
        label={label}
        items={previewMenuItems.filter((item) => (item.key === 'delete' ? canDelete : canModerate))}
        icon={<PreviewOperationIcon />}
        compositeKeyboard
        onAction={() => onRequestDelete()}
        disabled={menuDisabled}
      />
    </ConfigProvider>
  );
}

export function PreviewDeleteDialog({
  kind,
  open,
  onCancel,
  onConfirm,
  afterClose
}: {
  kind: '心愿' | '分享' | '回复';
  open: boolean;
  onCancel(): void;
  onConfirm(): void;
  afterClose?(): void;
}) {
  return (
    <PaperModal
      title={'删除' + kind}
      width={440}
      zIndex={1100}
      open={open}
      onCancel={onCancel}
      onOk={onConfirm}
      afterClose={afterClose}
      focusable={{ focusTriggerAfterClose: false }}
      cancelText="取消"
      cancelButtonProps={{ autoFocus: true }}
      okText="删除"
      okButtonProps={{ danger: true, className: styles.confirmDeleteButton }}
      destroyOnHidden
      className={homeStyles.previewDialog}
      styles={{ container: { background: 'var(--cream)' } }}
    >
      <p>
        {kind === '回复'
          ? '这条回复及其跟帖将从当前预览中移除。'
          : '这条' + kind + '及其回复将从当前预览中移除。'}
      </p>
    </PaperModal>
  );
}
