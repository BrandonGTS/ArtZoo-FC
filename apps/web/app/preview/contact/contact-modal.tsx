import { ConfigProvider } from 'antd';
import type { ReactNode } from 'react';
import PaperModal from '../../../components/ui/paper-modal';
import { lotteryTheme } from '../lotteries/preview-tickets';
import { profileDialog } from '../profile/profile-dialog';
import home from '../home/home-preview.module.css';
import account from '../account/account-settings.module.css';
import s from './contact.module.css';

function focusContent(panel: HTMLDivElement | null) {
  panel?.focus({ preventScroll: true });
}

function focusAction(footer: HTMLDivElement | null) {
  footer?.querySelector<HTMLButtonElement>('button:last-child')?.focus({ preventScroll: true });
}

type Props = {
  open?: boolean;
  busy?: boolean;
  focusPrimary?: boolean;
  title: ReactNode;
  children: ReactNode;
  actions: ReactNode;
  close(): void;
  afterClose?(): void;
};

export default function ContactModal({
  open = true,
  busy = false,
  focusPrimary,
  title,
  children,
  actions,
  close,
  afterClose
}: Props) {
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <PaperModal
        {...profileDialog}
        open={open}
        destroyOnHidden
        width={508}
        title={title}
        classNames={{
          ...profileDialog.classNames,
          wrapper: s.viewport,
          body: profileDialog.classNames.body + ' ' + home.previewScrollbar,
          container: profileDialog.classNames.container + ' ' + account.sheet + ' ' + s.panel,
          footer: s.footer
        }}
        closable={{ 'aria-label': '关闭', disabled: busy }}
        keyboard={!busy}
        mask={{ closable: !busy }}
        onCancel={close}
        afterClose={afterClose}
        footer={
          <div className={account.content + ' ' + s.actions} ref={focusPrimary ? focusAction : undefined}>
            {actions}
          </div>
        }
      >
        <div
          className={account.content + ' ' + s.content}
          data-pause-page-wheel=""
          tabIndex={-1}
          ref={focusContent}
        >
          {children}
        </div>
      </PaperModal>
    </ConfigProvider>
  );
}
