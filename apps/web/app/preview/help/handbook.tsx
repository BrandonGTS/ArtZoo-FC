import { ConfigProvider } from 'antd';
import { useCallback, useState } from 'react';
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
  const { role, access } = usePreviewAccount();
  const { featured, rows, canExpand } = helpTopics(
    helpTopicId(current ?? '/'),
    query,
    expanded,
    role,
    !access.signed ? 'guest' : access.canHost ? 'member' : 'friend'
  );
  const [starter, start] = useState(false);
  const path = access.signed ? ['home', 'daily', 'activities', 'album'] : ['home', 'visitor'];
  const next = starter && selection ? path[path.indexOf(selection.id) + 1] : undefined;
  const searching = !!query.trim();

  const leave = useCallback(() => {
    start(false);
    select(undefined);
  }, []);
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
              开始练习
              <MenuIcon name="down" />
            </span>
          </button>
          <p>
            使用虚拟数据练习，操作不会影响你的账号。
            <button
              type="button"
              onClick={() => {
                start(true);
                select(helpTopics('home', '', false, role, access.signed ? 'member' : 'guest').featured);
              }}
            >
              新手入门
            </button>
          </p>
          <div className={s.tools}>
            <strong aria-live="polite">
              {searching ? '搜索结果' : expanded || !canExpand ? '全部主题' : '常用主题'}
            </strong>
            <CollectionSearch
              className={daily.searchField}
              query={query}
              onClear={() => filter('')}
              onSearch={filter}
              placeholder={access.signed ? '搜索操作，如「报名」' : '搜索操作，如「相册」'}
              searchLabel="搜索教程"
            />
          </div>
          <div className={s.list}>
            {rows.map((topic) => (
              <button key={topic.id} {...entry(topic)}>
                <MenuIcon name={topic.icon} />
                {topic.title}
                <small>
                  {topic.steps.length} 步
                  <MenuIcon name="down" />
                </small>
              </button>
            ))}
          </div>
          {!rows.length && <p role="status">没有找到相关教程，试试「活动」或「心愿」。</p>}
          {!searching && canExpand && (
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
      {selection && (
        <Walkthrough
          key={selection.id}
          role={selection.id === 'visitor' || !access.signed ? 'GUEST' : access.canHost ? role : 'FRIEND'}
          lesson={selection}
          onward={
            next
              ? () => select(helpTopics(next, '', false, role, access.signed ? 'member' : 'guest').featured)
              : undefined
          }
          back={leave}
          exit={dismiss}
        />
      )}
    </ConfigProvider>
  );
}
