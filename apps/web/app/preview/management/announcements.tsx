import { Button } from 'antd';
import { useState } from 'react';
import { formatPreviewDateTime } from '../preview-format';
import { usePreviewAccount } from '../profile/preview-account';
import AnnouncementDialog from './announcement-dialog';
import { Chevron, Dialog, Explanation, NewButton, Records, SectionIcon, Tag, usePanel } from './controls';
import { announcementError, type Announcement } from './desk';
import s from './management.module.css';

type Selection = 'create' | { item: Announcement; confirm?: boolean };

export default function Announcements() {
  const { management } = usePreviewAccount();
  const { current, announcements } = management;
  const { selected, open, success, failure, contextHolder } = usePanel<Selection>();
  const [text, change] = useState('');
  const error = announcementError(text);
  const close = () => open(undefined);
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
      onClick={() => open({ item, confirm: true })}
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
          <small>共 {announcements.length} 条</small>
        </div>
        <NewButton
          onClick={() => {
            change('');
            open('create');
          }}
        >
          创建公告
        </NewButton>
      </div>
      <Records items={announcements} key={announcements.length} label="发布历史">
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
          close={close}
          actions={
            <>
              <Button onClick={close}>取消</Button>
              <Button
                type="primary"
                disabled={!!error}
                onClick={async () => {
                  const problem = await management.publish(text);
                  if (problem) return failure(problem);
                  close();
                  success('公告已发布');
                }}
              >
                发布公告
              </Button>
            </>
          }
        >
          <Explanation
            label="公告内容"
            value={text}
            limit={2000}
            change={change}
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
            title={action(selected.item) + '这条公告？'}
            close={close}
            actions={
              <>
                <Button onClick={close}>取消</Button>
                <Button
                  type="primary"
                  danger={active(selected.item)}
                  onClick={async () => {
                    const problem = await management.display(active(selected.item) ? null : selected.item.id);
                    if (problem) return failure(problem);
                    close();
                    success(active(selected.item) ? '公告已停止展示' : '公告已重新展示');
                  }}
                >
                  确认{action(selected.item)}
                </Button>
              </>
            }
          >
            <p className={s.note}>{selected.item.text}</p>
            <p>
              {active(selected.item)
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
