import { ConfigProvider } from 'antd';
import { useState } from 'react';
import { CollectionSearch } from '../../../components/collection-controls';
import PaperModal from '../../../components/ui/paper-modal';
import { profileDialog } from '../profile/profile-dialog';
import MenuIcon from '../profile/menu-icon';
import { lotteryTheme } from '../lotteries/preview-tickets';
import daily from '../daily/daily-preview.module.css';
import { helpTopics, type Lesson } from './lessons';
import type { GuideStatus } from './spotlight';
import Walkthrough from './walkthrough';
import s from './handbook.module.css';

export default function Handbook({ current, close }: { current?: string; close(): void }) {
  const [selection, select] = useState<{ lesson: Lesson; cover: boolean }>();
  const [launch, report] = useState<GuideStatus>('waiting');
  const [query, search] = useState('');
  const [expanded, expand] = useState(false);
  const [closing, hide] = useState(false);
  const { featured, rows } = helpTopics(current, query, expanded);
  const searching = !!query.trim();

  function leave() {
    select(undefined);
    report('waiting');
  }
  function dismiss() {
    leave();
    hide(true);
  }
  function filter(value: string) {
    leave();
    search(value);
  }
  function entry(lesson: Lesson, cover = false) {
    const selected = selection?.lesson === lesson && selection.cover === cover;
    const busy = selected && launch !== 'ready' && launch !== 'error';
    return {
      type: 'button' as const,
      'aria-busy': busy,
      onClick: () => {
        if (busy) return;
        report('waiting');
        select({ lesson, cover });
      }
    };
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
        keyboard={launch !== 'ready'}
        onCancel={dismiss}
        afterClose={close}
      >
        <div className={s.book}>
          <button {...entry(featured, true)} className={s.cover} data-page={featured.page}>
            <small>本页推荐</small>
            <strong>{featured.title}</strong>
            <span>
              {selection?.cover && launch === 'loading' ? '加载中' : '开始引导'}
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
          {launch === 'error' && selection && (
            <p role="alert">
              「{selection.lesson.title}」暂时无法载入。
              <button {...entry(selection.lesson, selection.cover)}>重试</button>
            </p>
          )}
          <div className={s.list}>
            {rows.map((topic) => (
              <button key={topic.id} {...entry(topic)}>
                <MenuIcon name={topic.icon} />
                {topic.title}
                <small>
                  {!selection?.cover && selection?.lesson === topic && launch === 'loading' && '加载中'}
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
      {selection && launch !== 'error' && (
        <Walkthrough
          key={selection.lesson.id}
          lesson={selection.lesson}
          onLaunch={report}
          back={leave}
          exit={dismiss}
        />
      )}
    </ConfigProvider>
  );
}
