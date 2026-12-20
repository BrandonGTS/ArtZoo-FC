'use client';

import { ConfigProvider, Switch } from 'antd';
import Image from 'next/image';
import { useState } from 'react';
import { CollectionTabs, ListPagination } from '../../../components/collection-controls';
import OperationMenu from '../../../components/operation-menu';
import PaperModal from '../../../components/ui/paper-modal';
import PreviewHeader from '../preview-header';
import { formatPreviewDateTime } from '../preview-format';
import { lotteryTheme } from '../lotteries/preview-tickets';
import { GreetingPicker } from '../profile/greeting';
import { ContactStatus, Icon, NoticePhoto, useInbox, usePreviewAccount } from '../profile/preview-account';
import { belongs, categories, inboxPage, initialView, types, type Notice } from './inbox';
import album from '../album/album-preview.module.css';
import home from '../home/home-preview.module.css';
import members from '../members/members.module.css';
import account from '../profile/account.module.css';
import s from './messages.module.css';

export default function MessagesPage() {
  const { logged } = usePreviewAccount();
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <div className={[home.pageContent, members.page, lotteryTheme.cssVar.key, s.center].join(' ')}>
        <PreviewHeader announcement="部队相册欢迎投稿，带上你旅途中最喜欢的一帧。" />
        {logged ? <Inbox /> : <p>请先登录后再查看消息。</p>}
      </div>
    </ConfigProvider>
  );
}

function Inbox() {
  const { now, messages, unread, open, mark, readAll, feedback, view: selection, pinned } = useInbox();
  const { notify, contextHolder } = feedback;
  const [view, select] = selection;
  const { category, type, only } = view,
    sub = types[category],
    all = category === '全部';
  const [deleting, remove] = useState<Notice>();
  const [replyId, pick] = useState<string>();
  const greeting = messages.find((m) => m.id === replyId);
  const { rows, page, totalPages, unread: batch } = inboxPage(messages, view, pinned ?? replyId);
  const count = unread.length ? unread.length + ' 条未读' : '共 ' + messages.length + ' 条';

  function row(m: Notice) {
    const thumb = m.icon === 'ticket' ? s.gift : s.thumb;
    function activate() {
      open(m);
      if (m.respond) pick(m.id);
    }
    return (
      <article key={m.id} className={s.row} data-unread={m.fresh || undefined}>
        <button className={s.open} type="button" data-message={m.id} onClick={activate}>
          {m.fresh && <span className={home.visuallyHidden}>未读，</span>}
          <NoticePhoto item={m} />
          <span className={s.copy}>
            <strong>{m.name}</strong> {m.text}
            {m.sticker && (
              <Image unoptimized src={m.sticker.url} alt={m.sticker.label} width={40} height={48} />
            )}
            {m.summary && <span title={m.summary}>{m.summary}</span>}
          </span>
          {m.picture && <Image unoptimized className={thumb} width={86} height={54} src={m.picture} alt="" />}
          <ContactStatus processed={m.processed} />
          <small>{m.time}</small>
        </button>
        {m.respond ? (
          <button type="button" className={s.reply} onClick={activate}>
            回个招呼
          </button>
        ) : (
          m.answer && (
            <span className={s.answered}>
              <Icon name="check" />
              {m.answer}
            </span>
          )
        )}
        <OperationMenu
          label={m.name + '的消息操作'}
          items={[
            { key: 'read', label: m.fresh ? '标为已读' : '标为未读' },
            { key: 'delete', label: '删除消息', danger: true }
          ]}
          onAction={(action) => {
            if (action === 'delete') remove(m);
            else mark([m], m.fresh ? 'read' : 'unread');
          }}
        />
      </article>
    );
  }
  const emptyScope = '暂无' + (all ? '' : type || category) + '消息';
  const empty = only ? (all ? '没有未读消息' : '这类消息都已读完') : emptyScope;
  return (
    <>
      {contextHolder}
      <div className={members.toolbar + ' ' + s.bar}>
        <div className={members.heading}>
          <h1>消息中心</h1>
          <span role="status">{count}</span>
        </div>
        <CollectionTabs
          variant="secondary"
          className={album.categories + ' ' + members.filters}
          tabs={categories.map((key) => {
            const dot = key !== '全部' && unread.some((m) => belongs(m, key));
            const label = (
              <span className={s.tab} data-dot={dot || undefined}>
                {key}
              </span>
            );
            return { key, label };
          })}
          activeKey={category}
          onTabChange={(category) => select({ ...initialView, category, only })}
        />
        <div className={s.actions}>
          <label>
            只看未读{' '}
            <Switch
              size="small"
              aria-label="只看未读"
              checked={only}
              onChange={(only) => select({ ...view, only, page: 1 })}
            />
          </label>
          <button className={s.read} disabled={!batch.length} onClick={() => readAll(batch)} type="button">
            <Icon name="check" />
            {!batch.length ? '已全部阅读' : all ? '全部已读' : '本类已读'}
          </button>
        </div>
        {sub && (
          <div className={s.sub} role="group" aria-label="细分类型">
            {sub.map((label, index) => (
              <button
                key={label}
                type="button"
                aria-pressed={index ? type === label : !type}
                onClick={() => select({ ...view, type: index ? label : '', page: 1 })}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
      {['今天', '昨天', '更早'].map((title, i) => {
        const items = rows.filter((m) => m.day === i);
        if (!items.length) return null;
        return (
          <section key={title} className={s.group}>
            <h2>
              {title}
              {i < 2 && <small>{formatPreviewDateTime(now - i * 86400000).date}</small>}
            </h2>
            <div className={s.sheet}>{items.map(row)}</div>
          </section>
        );
      })}
      {!rows.length && (
        <div className={members.empty} role="status">
          <Image unoptimized src="/artzoo/preview/profile/album.webp" width={88} height={88} alt="" />
          <h2>{empty}</h2>
          {(only || !all) && (
            <button onClick={() => select(only ? { ...view, only: false, page: 1 } : initialView)}>
              查看{only && !all ? '本类' : '全部'}消息
            </button>
          )}
        </div>
      )}
      <ListPagination
        numbered
        getScrollContainer={(el) => el.closest<HTMLElement>('[data-preview-page]')}
        label="消息分页"
        page={page}
        totalPages={totalPages}
        onPageChange={(page) => select({ ...view, page })}
      />
      {greeting?.respond && (
        <PaperModal
          open
          className={home.previewDialog}
          width={420}
          footer={null}
          closable={false}
          title={'回复' + greeting.name}
          classNames={{ header: home.visuallyHidden }}
          styles={{ container: { padding: 0, background: 'var(--activities-paper)' } }}
          onCancel={() => pick(undefined)}
        >
          <div className={account.popup}>
            <GreetingPicker
              dialog
              reply
              name={greeting.name}
              close={() => pick(undefined)}
              send={(item) => {
                greeting.respond?.(item);
                pick(undefined);
                notify('success', '已回应' + greeting.name + ' · ' + item.label);
              }}
            />
          </div>
        </PaperModal>
      )}
      {deleting && (
        <PaperModal
          open
          title="删除消息"
          okText="确认删除"
          cancelText="取消"
          okButtonProps={{ danger: true, style: { boxShadow: 'none' } }}
          onCancel={() => remove(undefined)}
          onOk={() => {
            mark([deleting], 'deleted');
            remove(undefined);
            notify('success', '消息已删除');
          }}
        >
          确认删除这条消息？删除后无法恢复，原内容会保留。
        </PaperModal>
      )}
    </>
  );
}
