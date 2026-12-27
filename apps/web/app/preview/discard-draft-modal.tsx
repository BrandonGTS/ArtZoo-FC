import PaperModal from '../../components/ui/paper-modal';

export default function DiscardDraftModal({
  open,
  title,
  onCancel,
  onDiscard
}: {
  open: boolean;
  title: string;
  onCancel(): void;
  onDiscard(): void;
}) {
  return (
    <PaperModal
      open={open}
      title={title}
      width={400}
      zIndex={1100}
      cancelText="继续编辑"
      okText="放弃修改"
      okButtonProps={{ danger: true }}
      onCancel={onCancel}
      onOk={onDiscard}
    >
      <p>退出后，未保存的内容将丢失，无法恢复。</p>
    </PaperModal>
  );
}
