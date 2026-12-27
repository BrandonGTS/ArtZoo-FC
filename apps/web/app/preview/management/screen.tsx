'use client';

import TabPanels from './tab-panels';
import { useEffect } from 'react';
import { ConfigProvider, Select } from 'antd';
import { useSearchParams } from 'next/navigation';
import { replaceListParam } from '../list-navigation';
import { CollectionTabs } from '../../../components/collection-controls';
import { lotteryTheme } from '../lotteries/preview-tickets';
import PreviewHeader from '../preview-header';
import { usePreviewAccount } from '../profile/preview-account';
import MenuIcon from '../profile/menu-icon';
import Appeals from './appeals';
import Letters from './letters';
import Members from './member-list';
import Announcements from './announcements';
import Robot from './robot';
import home from '../home/home-preview.module.css';
import members from '../members/members.module.css';
import shared from '../my-activities/my-activities.module.css';
import album from '../album/album-preview.module.css';
import s from './management.module.css';

const sections = [
  { key: 'appeals', label: '申诉处理', View: Appeals },
  { key: 'letters', label: '访客留言', View: Letters },
  { key: 'members', label: '成员与邀请', View: Members, superOnly: true },
  { key: 'announcements', label: '公告管理', View: Announcements },
  { key: 'robot', label: 'QQ 机器人', View: Robot, superOnly: true }
];

export default function ManagementPage() {
  const { access, viewerId } = usePreviewAccount();
  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <div className={[home.pageContent, lotteryTheme.cssVar.key, shared.page, s.page].join(' ')}>
        {access.admin ? (
          <Desk key={viewerId + access.superAdmin} superAdmin={access.superAdmin} />
        ) : (
          <div>
            <PreviewHeader />
            <p role="status">{access.signed ? '当前账号没有管理权限。' : '请先登录管理员账号。'}</p>
          </div>
        )}
      </div>
    </ConfigProvider>
  );
}

function Desk({ superAdmin }: { superAdmin: boolean }) {
  const section = useSearchParams().get('tab');
  const { management, contacts } = usePreviewAccount();
  const { tasks } = management;
  function choose(tab: string) {
    replaceListParam('tab', tab);
  }
  const visible = sections.filter((item) => superAdmin || !item.superOnly);
  const { View, key, label } = visible.find((item) => item.key === section) ?? visible[0]!;
  useEffect(() => {
    if (section !== null && section !== key) replaceListParam('tab', key);
  }, [section, key]);
  const counts: Record<string, number | undefined> = {
    appeals: tasks.data?.appeals,
    letters: tasks.data?.letters,
    robot: superAdmin ? tasks.data?.qq : undefined
  };
  function tabLabel(id: string, title: string) {
    const count = counts[id];
    return (
      <span className={s.tabLabel}>
        {title}
        {!!count && (
          <span className={s.badge}>
            <span aria-hidden="true">{count > 99 ? '99+' : count}</span>
            <span className={home.visuallyHidden}>，待办 {count} 项</span>
          </span>
        )}
      </span>
    );
  }
  return (
    <>
      <div className={members.page}>
        <PreviewHeader />
        <div className={members.toolbar + ' ' + s.toolbar}>
          <div className={members.heading}>
            <h1>管理中心</h1>
          </div>
          <CollectionTabs
            className={album.categories + ' ' + s.tabs}
            tabs={visible.map((item) => ({ key: item.key, label: tabLabel(item.key, item.label) }))}
            activeKey={key}
            onTabChange={choose}
          />
          <div className={s.select}>
            <Select
              aria-label="管理栏目"
              value={key}
              onChange={choose}
              showSearch={false}
              virtual={false}
              placement="bottomRight"
              popupMatchSelectWidth={200}
              listHeight={240}
              suffixIcon={<MenuIcon name="down" />}
              classNames={{ popup: { root: home.previewDialog + ' ' + s.sectionMenu } }}
              options={visible.map((item) => ({ value: item.key, label: tabLabel(item.key, item.label) }))}
            />
          </div>
        </div>
      </div>
      <div
        role="region"
        aria-label={label}
        data-management-list
        className={[shared.list, home.previewScrollbar, s.list].join(' ')}
      >
        {tasks.error ? (
          <p role="alert">
            待办暂时无法加载。
            <button type="button" onClick={tasks.refresh}>
              重试
            </button>
          </p>
        ) : (
          !tasks.data && (
            <span role="status" className={home.visuallyHidden}>
              正在核对待办…
            </span>
          )
        )}
        {management.errors.length > 0 && (
          <p role="alert">
            部分管理数据暂不可用。<button onClick={management.retry}>重试</button>
          </p>
        )}
        <TabPanels activeKey={key}>
          <View contacts={contacts} management={management} />
        </TabPanels>
      </div>
    </>
  );
}
