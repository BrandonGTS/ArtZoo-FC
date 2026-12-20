'use client';

import { ConfigProvider, Switch } from 'antd';
import Image from 'next/image';
import { useLayoutEffect, useRef, useState } from 'react';
import { CollectionTabs, ListPagination } from '../../../components/collection-controls';
import OperationMenu from '../../../components/operation-menu';
import PaperModal from '../../../components/ui/paper-modal';
import PreviewHeader from '../preview-header';
import { formatPreviewDateTime } from '../preview-format';
import { lotteryTheme } from '../lotteries/preview-tickets';
import { GreetingPicker } from '../profile/greeting';
import {
  ContactStatus,
  Icon,
  InboxProblem,
  NoticePhoto,
  useInbox,
  usePreviewAccount
} from '../profile/preview-account';
import { categories, initialView, types, type Notice } from './inbox';
import { focusInboxRow } from './inbox-client';
import album from '../album/album-preview.module.css';
import home from '../home/home-preview.module.css';
import members from '../members/members.module.css';
import account from '../profile/account.module.css';
import s from './messages.module.css';

export default function MessagesPage() {
  const { access } = usePreviewAccount();
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <div className={[home.pageContent, members.page, lotteryTheme.cssVar.key, s.center].join(' ')}>
        <PreviewHeader />
        {access.signed ? <Inbox key={access.accountId} /> : <p>请先登录后再查看消息。</p>}
      </div>
    </ConfigProvider>
  );
}

function Inbox() {
  const {
    now,
    rows,
    data,
    open,
    mark,
    readAll,
    view,
    select,
    replyId,
    pick,
    busy,
    offline,
    loading,
    failure,
    dismiss
  } = useInbox();
  const { category, type, only } = view,
    sub = types[category],
    all = category === '全部';
  const [deleting, remove] = useState<Notice>();
  const greeting = rows.find((m) => m.id === replyId);
  const { page = 1, totalPages = 0, scopeUnread = 0, unread = 0 } = data ?? {};
  const count = data
    ? unread
      ? unread + ' 条未读'
      : '共 ' + data.total + ' 条'
    : loading && !offline
      ? '正在加载消息…'
      : '';
  const focus = useRef<{ id: string; index: number }>(null);
  useLayoutEffect(() => {
    const last = focus.current;
    if (!data || !last || rows.some((item) => item.id === last.id)) return;
    focus.current = null;
    if (document.activeElement === document.body && !new URL(location.href).searchParams.has('notice'))
      focusInboxRow(last.id, last.index);
  }, [data, rows]);

  function row(m: Notice) {
    const thumb = m.icon === 'ticket' ? s.gift : s.thumb;
    function activate() {
      if (busy) return;
      open(m);
      if (m.respond) pick(m.id);
    }
    return (
      <article
        key={m.id}
        className={s.row}
        data-unread={m.fresh || undefined}
        onFocus={() => {
          focus.current = { id: m.id, index: rows.indexOf(m) };
        }}
      >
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
          disabled={busy}
          label={m.name + '的消息操作'}
          items={[
            { key: 'read', label: m.fresh ? '标为已读' : '标为未读' },
            { key: 'delete', label: '删除消息', danger: true }
          ]}
          onAction={(action) => {
            if (action === 'delete') {
              dismiss();
              remove(m);
            } else void mark(m.id, m.fresh ? 'read' : 'unread');
          }}
        />
      </article>
    );
  }
  const emptyScope = '暂无' + (all ? '' : type || category) + '消息';
  const empty = only ? (all ? '没有未读消息' : '这类消息都已读完') : emptyScope;
  return (
    <>
      <div className={members.toolbar + ' ' + s.bar}>
        <div className={members.heading}>
          <h1 tabIndex={-1} data-inbox-heading="">
            消息中心
          </h1>
          <span role="status">{count}</span>
        </div>
        <CollectionTabs
          variant="secondary"
          className={album.categories + ' ' + members.filters}
          tabs={categories.map((key) => {
            const dot = key !== '全部' && !!data?.categories[key];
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
          <button
            className={s.read}
            disabled={!scopeUnread || busy || offline}
            onClick={() => readAll()}
            type="button"
          >
            <Icon name="check" />
            {data && !scopeUnread ? '已全部阅读' : all ? '全部已读' : '本类已读'}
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
      {!deleting && <InboxProblem />}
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
      {data && !rows.length && !loading && (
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
              send={async (item) => {
                await greeting.respond?.(item);
                pick(undefined);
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
          okButtonProps={{ danger: true, disabled: offline, style: { boxShadow: 'none' } }}
          confirmLoading={busy}
          cancelButtonProps={{ disabled: busy }}
          onCancel={() => {
            if (!busy) {
              dismiss();
              remove(undefined);
            }
          }}
          onOk={async () => {
            if (await mark(deleting.id, 'deleted')) remove(undefined);
          }}
        >
          确认删除这条消息？删除后无法恢复，原内容会保留。
          {(failure || offline) && <p role="alert">{offline ? '网络已断开，请联网后重试。' : failure}</p>}
        </PaperModal>
      )}
    </>
  );
}
