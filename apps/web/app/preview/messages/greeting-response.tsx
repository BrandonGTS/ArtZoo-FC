import PaperModal from '../../../components/ui/paper-modal';
import { GreetingPicker } from '../profile/greeting';
import { staleGreeting } from '../profile/greeting-client';
import { useInbox } from '../profile/preview-account';
import account from '../profile/account.module.css';
import home from '../home/home-preview.module.css';
import type { Notice } from './inbox';

export default function GreetingResponse({
  notice,
  close,
  refresh
}: {
  notice: Notice;
  close(): void;
  refresh?(): void;
}) {
  const { respond } = useInbox();
  return (
    <PaperModal
      open
      className={home.previewDialog}
      width={420}
      footer={null}
      closable={false}
      title={'回复' + notice.name}
      classNames={{ header: home.visuallyHidden }}
      styles={{ container: { padding: 0, background: 'var(--activities-paper)' } }}
      onCancel={close}
    >
      <div className={account.popup}>
        <GreetingPicker
          dialog
          reply
          name={notice.name}
          close={close}
          send={async (item) => {
            try {
              await respond(notice, item);
            } catch (error) {
              if (staleGreeting(error)) refresh?.();
              throw error;
            }
          }}
        />
      </div>
    </PaperModal>
  );
}
