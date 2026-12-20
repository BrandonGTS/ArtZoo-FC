import { ConfigProvider } from 'antd';
import { useState } from 'react';
import { CollectionSearch } from '../../../components/collection-controls';
import PaperModal from '../../../components/ui/paper-modal';
import { profileDialog } from '../profile/profile-dialog';
import MenuIcon from '../profile/menu-icon';
import { lotteryTheme } from '../lotteries/preview-tickets';
import daily from '../daily/daily-preview.module.css';
import { usePreviewAccount } from '../profile/preview-account';
import { helpTopics, helpTopicId, type Lesson } from './lessons';
import Walkthrough from './walkthrough';
import s from './handbook.module.css';

export default function Handbook({ current, close }: { current?: string; close(): void }) {
  const [selection, select] = useState<Lesson>();
  const [query, search] = useState('');
  const [expanded, expand] = useState(false);
  const [closing, hide] = useState(false);
  const { role } = usePreviewAccount();
  const { featured, rows } = helpTopics(helpTopicId(current ?? '/'), query, expanded, role);
  const searching = !!query.trim();

  function leave() {
    select(undefined);
  }
  function dismiss() {
    leave();
    hide(true);
  }
  function filter(value: string) {
    leave();
    search(value);
  }
  function entry(lesson: Lesson) {
    return { type: 'button' as const, onClick: () => select(lesson) };
  }

  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <PaperModal
        {...profileDialog}
        classNames={{
          ...profileDialog.classNames,
          container: profileDialog.classNames.container + ' ' + s.sheet
        }}
        width={710}
        title="帮助与引导"
        closable={{ 'aria-label': '关闭' }}
        footer={null}
        open={!closing}
        keyboard={!selection}
        onCancel={dismiss}
        afterClose={close}
      >
        <div className={s.book}>
          <button {...entry(featured)} className={s.cover} data-page={featured.page}>
            <small>本页推荐</small>
            <strong>{featured.title}</strong>
            <span>
              开始引导
              <MenuIcon name="down" />
            </span>
          </button>
          <div className={s.tools}>
            <strong aria-live="polite">{searching ? '搜索结果' : expanded ? '全部主题' : '常用主题'}</strong>
            <CollectionSearch
              className={daily.searchField}
              query={query}
              onQueryChange={filter}
              onClear={() => filter('')}
              onSearch={filter}
              placeholder="搜索教程"
              searchLabel="搜索教程"
            />
          </div>
          <div className={s.list}>
            {rows.map((topic) => (
              <button key={topic.id} {...entry(topic)}>
                <MenuIcon name={topic.icon} />
                {topic.title}
                <small>
                  <MenuIcon name="down" />
                </small>
              </button>
            ))}
          </div>
          {!rows.length && <p role="status">没有找到相关教程，试试「报名」或「心愿」。</p>}
          {!searching && (
            <button
              type="button"
              className={s.more}
              aria-expanded={expanded}
              onClick={() => {
                leave();
                expand(!expanded);
              }}
            >
              {expanded ? '收起' : '更多主题'}
              <MenuIcon name="down" />
            </button>
          )}
        </div>
      </PaperModal>
      {selection && <Walkthrough key={selection.id} lesson={selection} back={leave} exit={dismiss} />}
    </ConfigProvider>
  );
}
