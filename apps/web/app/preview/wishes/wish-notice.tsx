'use client';

import { ConfigProvider } from 'antd';
import { usePathname, useSearchParams } from 'next/navigation';
import { useState, type CSSProperties } from 'react';
import { useHydrated } from '../../../components/account/use-hydrated';
import { artzooTheme } from '../../../components/astra-theme';
import DetailModal from '../detail-modal';
import home from '../home/home-preview.module.css';
import { inboxPath } from '../profile/preview-account';
import WishDetail, { measureWishPane } from './wish-detail';
import type { Wish } from './wish-session';
import styles from './wish-board.module.css';

type Props = { id: string; replyId?: string; close(): void; onChange?(next: Wish | null): void };

export default function WishNotice({ id, replyId, close, onChange }: Props) {
  const path = usePathname();
  const fromMessage = !!useSearchParams().get('notice');
  const [ready, show] = useState(false);
  const [paper, describe] = useState<Pick<Wish, 'id' | 'title' | 'surface'> | null>();
  const hydrated = useHydrated();
  const current = paper?.id === id ? paper : undefined;
  if (!hydrated) return <p role="status">正在加载心愿…</p>;
  return (
    <ConfigProvider theme={artzooTheme} button={{ autoInsertSpace: false }}>
      <DetailModal
        open
        title={current?.title ?? '心愿详情'}
        footer={null}
        width="50rem"
        closable={false}
        onCancel={close}
        className={home.previewDialog + ' ' + styles.root}
        classNames={{ container: styles.notice, header: home.visuallyHidden }}
        afterOpenChange={show}
      >
        <section
          className="wb-sheet"
          data-detail
          data-surface={current?.surface}
          data-pause-page-wheel=""
          style={{ '--wb-red-ink': artzooTheme.token?.colorError } as CSSProperties}
        >
          <div ref={measureWishPane} className={'wb-detail-scroll ' + home.previewScrollbar}>
            <WishDetail
              id={id}
              replyId={replyId}
              ready={ready}
              backLabel={path === inboxPath ? '返回消息中心' : fromMessage ? '返回原页面' : '返回心愿板'}
              onClose={close}
              onChange={onChange}
              onRead={(next) => describe(next && { id: next.id, title: next.title, surface: next.surface })}
            />
          </div>
        </section>
      </DetailModal>
    </ConfigProvider>
  );
}
