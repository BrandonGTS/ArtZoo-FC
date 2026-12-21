import { Button } from 'antd';
import { useRef, useState } from 'react';
import { formatPreviewDateTime } from '../preview-format';
import { usePanelReady } from './tab-panels';
import type { usePreviewAccount } from '../profile/preview-account';
import AnnouncementDialog from './announcement-dialog';
import { Chevron, Dialog, Explanation, NewButton, Records, SectionIcon, Tag, usePanel } from './controls';
import { announcementError, type Announcement } from './desk';
import s from './management.module.css';

type Selection = 'create' | { item: Announcement; confirm?: boolean };

type Props = Pick<ReturnType<typeof usePreviewAccount>, 'management'>;
export default function Announcements({ management }: Props) {
  const { current, announcements, announcementLoading, announcementVersion } = management;
  usePanelReady(announcementLoading && announcementVersion === undefined && !management.announcementError);
  const { selected, open, success, failure, contextHolder } = usePanel<Selection>();
  const [text, change] = useState('');
  const error = announcementError(text);
  const [busy, wait] = useState(false);
  const attempt = useRef<{ signature: string; requestId: string }>(null);
  const [version, expect] = useState<number>();
  const [stopping, stop] = useState(false);
  const close = () => {
    if (!busy) open(undefined);
  };
  function prepare(value: Selection, active = false) {
    if (management.announcementVersion === undefined) return failure('公告尚未加载，请稍后重试。');
    expect(management.announcementVersion);
    attempt.current = null;
    stop(active);
    open(value);
  }
  async function submit(item?: Announcement) {
    if (busy || version === undefined) return;
    const body = item ? { id: stopping ? null : item.id } : { text };
    const signature = JSON.stringify({ version, body });
    if (attempt.current?.signature !== signature)
      attempt.current = { signature, requestId: crypto.randomUUID() };
    wait(true);
    try {
      const problem = await management.announcement(
        item ? 'display' : 'publish',
        body,
        version,
        attempt.current.requestId
      );
      if (problem) return failure(problem);
      open(undefined);
      success(item ? (stopping ? '公告已停止展示' : '公告已重新展示') : '公告已发布');
    } finally {
      wait(false);
    }
  }
  const changed = management.announcementVersion !== undefined && management.announcementVersion !== version;
  const active = (item: Announcement) => current?.id === item.id;
  const status = (item: Announcement) => (
    <Tag tone={active(item) ? 'good' : 'muted'}>{active(item) ? '展示中' : '已结束'}</Tag>
  );
  const action = (item: Announcement) => (active(item) ? '停止展示' : '重新展示');
  const toggle = (item: Announcement, read = false) => (
    <Button
      shape="round"
      type={read ? 'primary' : 'default'}
      aria-haspopup="dialog"
      aria-label={action(item) + ' · ' + Array.from(item.text).slice(0, 22).join('')}
      onClick={() => prepare({ item, confirm: true }, active(item))}
    >
      {action(item)}
    </Button>
  );
  return (
    <>
      {contextHolder}
      <div className={s.tools}>
        <div className={s.line}>
          <h2>发布历史</h2>
          <small>
            {management.announcementVersion === undefined
              ? management.announcementLoading
                ? '正在读取…'
                : '暂不可用'
              : '共 ' + management.announcementPages.total + ' 条'}
          </small>
        </div>
        <NewButton
          onClick={() => {
            change('');
            prepare('create');
          }}
        >
          创建公告
        </NewButton>
      </div>
      <Records
        items={announcements}
        remote={management.announcementPages}
        label="发布历史"
        empty={management.announcementVersion !== undefined ? '暂无公告' : undefined}
      >
        {(item) => (
          <article key={item.id} className={s.row + ' ' + s.article}>
            <button className={s.details} type="button" aria-haspopup="dialog" onClick={() => open({ item })}>
              <SectionIcon name="bell" />
              <span className={s.text}>
                <strong className={s.clamp}>{item.text}</strong>
                <small>
                  {item.author} · {formatPreviewDateTime(item.createdAt).label} 发布
                </small>
              </span>
              <Chevron />
            </button>
            {status(item)}
            {toggle(item)}
          </article>
        )}
      </Records>
      {selected === 'create' ? (
        <Dialog
          title="创建公告"
          covered={busy}
          close={close}
          actions={
            <>
              <Button disabled={busy} onClick={close}>
                取消
              </Button>
              <Button
                type="primary"
                loading={busy}
                disabled={!!error || changed || management.announcementVersion === undefined}
                onClick={() => submit()}
              >
                发布公告
              </Button>
            </>
          }
        >
          {changed && (
            <p role="alert">
              其他管理员已更新公告。当前展示为「
              {current ? Array.from(current.text).slice(0, 45).join('') : '暂无公告'}」。
              <Button onClick={() => expect(management.announcementVersion)}>保留草稿并确认最新状态</Button>
            </p>
          )}
          <Explanation
            label="公告内容"
            value={text}
            limit={2000}
            change={(value) => {
              if (!busy) change(value);
            }}
            placeholder="写下想告诉大家的事…"
            error={text ? error : undefined}
          />
          <p>
            {current
              ? '发布后，顶部只展示这条新公告。原公告保留在发布历史里。'
              : '发布后，这条公告将显示在网站顶部。'}
          </p>
          {text.trim() && (
            <section className={s.note}>
              <strong>公告</strong>
              <p>{text.trim()}</p>
            </section>
          )}
        </Dialog>
      ) : (
        selected &&
        (selected.confirm ? (
          <Dialog
            title={(stopping ? '停止展示' : '重新展示') + '这条公告？'}
            covered={busy}
            close={close}
            actions={
              <>
                <Button disabled={busy} onClick={close}>
                  取消
                </Button>
                <Button
                  type="primary"
                  danger={stopping}
                  loading={busy}
                  disabled={changed || management.announcementVersion === undefined}
                  onClick={() => submit(selected.item)}
                >
                  确认{stopping ? '停止展示' : '重新展示'}
                </Button>
              </>
            }
          >
            <p className={s.note}>{selected.item.text}</p>
            {changed && <p role="alert">公告已更新，请关闭后重新选择。</p>}
            <p>
              {stopping
                ? '网站顶部将显示「暂无公告」。这条公告会保留在发布历史里。'
                : current
                  ? '这条公告将替换当前展示的公告，两条记录都会保留。'
                  : '这条公告将重新显示在网站顶部。'}
            </p>
          </Dialog>
        ) : (
          <AnnouncementDialog
            item={selected.item}
            close={close}
            status={status(selected.item)}
            actions={
              <>
                <Button onClick={close}>关闭</Button>
                {toggle(selected.item, true)}
              </>
            }
          />
        ))
      )}
    </>
  );
}
