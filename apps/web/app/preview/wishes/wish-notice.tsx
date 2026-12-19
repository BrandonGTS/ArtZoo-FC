'use client';

import { ConfigProvider } from 'antd';
import { usePathname } from 'next/navigation';
import { useRef, type CSSProperties } from 'react';
import { artzooTheme } from '../../../components/providers';
import PaperModal from '../../../components/ui/paper-modal';
import home from '../home/home-preview.module.css';
import { inboxPath, usePreviewAccount } from '../profile/preview-account';
import { profileDialog } from '../profile/profile-dialog';
import WishDetail from './wish-detail';
import styles from './wish-board.module.css';

export default function WishNotice({ id, replyId, close }: { id: string; replyId?: string; close(): void }) {
  const { wishes, access } = usePreviewAccount();
  const fromInbox = usePathname() === inboxPath;
  const pane = useRef<HTMLDivElement>(null);
  const located = useRef(false);
  const wish = wishes.list().find((w) => w.id === id);
  if (!wish)
    return (
      <PaperModal {...profileDialog} open title="心愿已删除" footer={null} onCancel={close}>
        这张心愿单已无法查看。
      </PaperModal>
    );
  const discussion = wishes.discussion(id);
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
              onChange={(value) => wishes.update(id, value)}
              onClose={close}
              onDelete={() => {
                close();
                wishes.remove(id);
              }}
            />
          </div>
        </section>
      </PaperModal>
    </ConfigProvider>
  );
}
