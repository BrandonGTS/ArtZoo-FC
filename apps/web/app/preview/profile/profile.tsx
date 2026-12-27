'use client';

import { useRef, useState } from 'react';
import Image from 'next/image';
import PreviewImage from '../preview-image';
import { ConfigProvider } from 'antd';
import { useAstra } from '../client';
import type { DirectoryMember } from '../members/directory';
import ProfileContent from './profile-content';
import DailyToolbarIcon from '../../../components/daily/daily-toolbar-icon';
import { JOBS } from '../../../components/members/job-catalog';
import { lotteryTheme } from '../lotteries/preview-tickets';
import CoverEditor from './cover-editor';
import { objectPosition } from './profile-draft';
import PreviewHeader from '../preview-header';
import { ErrorState, LoadingState, MissingState } from '../page-state';
import { Icon, usePreviewAccount } from './preview-account';
import AccountDropdown from './account-dropdown';
import { GreetingPicker, type Greeting } from './greeting';
import { useGreeting } from './use-greeting';
import MenuIcon from './menu-icon';
import ProfileEditor from './profile-editor';
import TicketBook from './ticket-book';
import home from '../home/home-preview.module.css';
import s from './profile.module.css';

export default function Profile({
  memberId,
  back,
  embedded = false
}: {
  memberId?: string;
  back?(): void;
  embedded?: boolean;
}) {
  const { logged, viewerId, person: self } = usePreviewAccount();
  const id = memberId ?? viewerId;
  const visitor = viewerId !== id;
  const detail = useAstra<DirectoryMember>(
    logged && visitor ? 'members/profile?id=' + encodeURIComponent(id) : null,
    viewerId,
    30000
  );
  const person = visitor ? detail.data : self;
  const greeting = useGreeting(viewerId, logged && visitor && person ? id : null, detail.refresh);
  const [floating, setFloating] = useState<{ id: string; item: Greeting }>();
  const coverRef = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<'cover' | 'profile'>();
  if (!embedded && logged && visitor && !person) {
    if (detail.loading) return <LoadingState />;
    if (detail.error && detail.code !== 'NOT_FOUND') return <ErrorState reset={detail.refresh} />;
    return <MissingState target="成员主页" back={back} />;
  }

  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <div className={embedded ? s.page : home.pageContent + ' ' + s.page}>
        {!embedded && (
          <PreviewHeader>
            <h1 className={home.visuallyHidden}>个人主页</h1>
          </PreviewHeader>
        )}
        {!logged || !person ? (
          <p role="status">
            {!logged
              ? '请先登录后再查看个人主页。'
              : detail.loading
                ? '正在加载成员资料…'
                : detail.code === 'NOT_FOUND'
                  ? '找不到这位成员。'
                  : detail.error || '成员资料暂时无法查看。'}
            {logged && !detail.loading && !!detail.error && detail.code !== 'NOT_FOUND' && (
              <button type="button" onClick={detail.refresh}>
                重试
              </button>
            )}
          </p>
        ) : (
          <>
            <div className={s.cover} ref={coverRef}>
              <PreviewImage
                priority
                fill
                src={person.cover}
                alt="个人封面"
                style={{ objectPosition: objectPosition(person) }}
              />
              {back && (
                <button type="button" className={s.back} data-directory-back="" onClick={back}>
                  ← 返回名册
                </button>
              )}
              {!visitor && (
                <button className={s.camera} aria-label="更换封面" onClick={() => setEditor('cover')}>
                  <Icon name="camera" />
                  <span>更换封面</span>
                </button>
              )}
            </div>
            <section className={s.person}>
              <div className={s.avatar}>
                <PreviewImage avatarSize={200} src={person.avatar} alt={person.name + '的头像'} />
                {visitor && floating?.id === id && (
                  <Image
                    className={s.float}
                    unoptimized
                    src={floating.item.url}
                    width={80}
                    height={96}
                    alt=""
                    onAnimationEnd={() => setFloating(undefined)}
                  />
                )}
              </div>
              <div className={s.about}>
                <div className={s.name}>
                  <h2>{person.name}</h2>
                  <b>{person.membership}</b>
                  <span>
                    <DailyToolbarIcon kind="server" />
                    {person.location.join(' · ')}
                  </span>
                </div>
                <p>{person.bio?.trim() || '还没有填写个人简介'}</p>
                <div className={s.jobs}>
                  {JOBS.filter((job) => person.jobs.includes(job.name)).map((job) => (
                    <Image
                      key={job.name}
                      title={job.name}
                      alt={job.name}
                      unoptimized
                      width={32}
                      height={32}
                      src={job.icon}
                    />
                  ))}
                </div>
              </div>
              {visitor ? (
                !greeting.ready ? (
                  <button
                    type="button"
                    className={s.sent}
                    disabled={greeting.loading}
                    onClick={greeting.refresh}
                    title={greeting.error}
                  >
                    {greeting.loading ? '正在加载…' : '重试打招呼'}
                  </button>
                ) : greeting.sent ? (
                  <button
                    type="button"
                    className={s.sent}
                    aria-disabled="true"
                    title="今天已经打过招呼了，明天再来吧"
                  >
                    <Icon name="check" />
                    今日已打招呼
                  </button>
                ) : (
                  <AccountDropdown
                    label="打招呼"
                    variant="greeting"
                    trigger={
                      <>
                        <Icon name="wave" />
                        打招呼
                        <MenuIcon name="down" />
                      </>
                    }
                  >
                    {(close) => (
                      <GreetingPicker
                        name={person.name}
                        close={close}
                        send={async (item) => {
                          if (await greeting.send(item)) setFloating({ id, item });
                        }}
                      />
                    )}
                  </AccountDropdown>
                )
              ) : (
                <button type="button" onClick={() => setEditor('profile')}>
                  <Icon name="edit" />
                  编辑资料
                </button>
              )}
            </section>
            <span className={home.visuallyHidden} role="status">
              {visitor && greeting.sent && '已向' + person.name + '发送' + greeting.sent.label}
            </span>
            <div className={s.columns} key={id}>
              <ProfileContent visitor={visitor} memberId={id} embedded={embedded} />
              <TicketBook visitor={visitor} memberId={id} />
            </div>
            {!visitor && editor === 'profile' && <ProfileEditor close={() => setEditor(undefined)} />}
            {!visitor && editor === 'cover' && (
              <CoverEditor cover={coverRef} close={() => setEditor(undefined)} />
            )}
          </>
        )}
      </div>
    </ConfigProvider>
  );
}
