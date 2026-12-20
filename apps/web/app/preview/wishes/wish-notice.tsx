'use client';

import { ConfigProvider } from 'antd';
import { usePathname } from 'next/navigation';
import { useRef, type CSSProperties } from 'react';
import { artzooTheme } from '../../../components/astra-theme';
import PaperModal from '../../../components/ui/paper-modal';
import home from '../home/home-preview.module.css';
import { inboxPath, usePreviewAccount } from '../profile/preview-account';
import { profileDialog } from '../profile/profile-dialog';
import WishDetail from './wish-detail';
import { wishList } from './wish-session';
import styles from './wish-board.module.css';

export default function WishNotice({ id, replyId, close }: { id: string; replyId?: string; close(): void }) {
  const { access } = usePreviewAccount();
  const fromInbox = usePathname() === inboxPath;
  const pane = useRef<HTMLDivElement>(null);
  const located = useRef(false);
  const wish = wishList().find((w) => w.id === id);
  if (!wish)
    return (
      <PaperModal {...profileDialog} open title="心愿暂时无法查看" footer={null} onCancel={close}>
        这张心愿单已无法查看。
      </PaperModal>
    );
  const discussion = wish.discussion;
  return (
    <ConfigProvider theme={artzooTheme} button={{ autoInsertSpace: false }}>
      <PaperModal
        open
        title={wish.title}
        footer={null}
        width="40rem"
        closable={false}
        onCancel={close}
        className={home.previewDialog + ' ' + styles.root}
        classNames={{ container: styles.notice, header: home.visuallyHidden }}
        afterOpenChange={(open) => {
          if (!open || !replyId || located.current) return;
          located.current = true;
          const reply = pane.current?.querySelector<HTMLElement>('[data-located]');
          if (reply && pane.current) pane.current.scrollTop = reply.offsetTop - pane.current.clientHeight / 4;
        }}
      >
        <section
          className="wb-sheet"
          data-detail
          data-surface={wish.surface}
          data-pause-page-wheel=""
          style={{ '--wb-red-ink': artzooTheme.token?.colorError } as CSSProperties}
        >
          <div className="wb-detail-scroll" ref={pane}>
            <WishDetail
              wish={wish}
              discussion={discussion}
              canModerate={access.superAdmin}
              backLabel={fromInbox ? '返回消息中心' : '返回原页面'}
              replyId={replyId}
              onClose={close}
            />
          </div>
        </section>
      </PaperModal>
    </ConfigProvider>
  );
}
