'use client';

import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import Image from 'next/image';
import PreviewImage from '../preview-image';
import { ConfigProvider } from 'antd';
import PaperModal from '../../../components/ui/paper-modal';
import ProfileContent from './profile-content';
import DailyToolbarIcon from '../../../components/daily/daily-toolbar-icon';
import { JOBS } from '../../../components/members/job-catalog';
import { lotteryTheme } from '../lotteries/preview-tickets';
import { PreviewCoverInput, readPreviewImage } from '../preview-cover-input';
import PreviewHeader from '../preview-header';
import { ErrorState, LoadingState, MissingState } from '../page-state';
import { Icon, usePreviewAccount } from './preview-account';
import AccountDropdown from './account-dropdown';
import { GreetingPicker, type Greeting } from './greeting';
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
  const {
    logged,
    viewerId,
    person: self,
    directory,
    directoryState,
    community,
    conversation
  } = usePreviewAccount();
  const id = memberId ?? viewerId;
  const visitor = viewerId !== id;
  const person = visitor ? directory.find((entry) => entry.id === id) : self;
  const available = community.some((entry) => entry.id === id && entry.active);
  const { exchange, setExchange } = conversation(viewerId, id);
  const [floating, setFloating] = useState<Greeting>();
  const coverRef = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<'cover' | 'profile'>();
  if (!embedded && logged && visitor && !person) {
    if (directoryState.loading) return <LoadingState />;
    if (directoryState.error) return <ErrorState reset={directoryState.refresh} />;
    return <MissingState target="成员主页" back={back} />;
  }

  return (
    <ConfigProvider theme={lotteryTheme} button={{ autoInsertSpace: false }}>
      <div className={embedded ? s.page : home.pageContent + ' ' + s.page}>
        {!embedded && (
          <PreviewHeader announcement="暂无公告">
            <h1 className={home.visuallyHidden}>个人主页</h1>
          </PreviewHeader>
        )}
        {!logged || !person ? (
          <p role="status">
            {!logged
              ? '请先登录后再查看个人主页。'
              : directoryState.loading
                ? '正在加载成员资料…'
                : directoryState.error || '找不到这位成员。'}
          </p>
        ) : (
          <>
            <div className={s.cover} ref={coverRef}>
              <PreviewImage priority fill src={person.cover} alt="个人封面" />
              {back && (
                <button type="button" className={s.back} data-directory-back="" onClick={back}>
                  ← 返回名册
                </button>
              )}
              {!visitor && (
                <button data-guide="cover" onClick={() => setEditor('cover')}>
                  <Icon name="camera" />
                  更换封面
                </button>
              )}
            </div>
            <section className={s.person}>
              <div className={s.avatar}>
                <PreviewImage avatarSize={200} src={person.avatar} alt={person.name + '的头像'} />
                {visitor && floating && (
                  <Image
                    className={s.float}
                    unoptimized
                    src={floating.url}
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
                !available ? null : exchange ? (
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
                        send={
                          setExchange
                            ? async (item) => {
                                await setExchange({ sent: item, read: false });
                                setFloating(item);
                                close();
                              }
                            : undefined
                        }
                      />
                    )}
                  </AccountDropdown>
                )
              ) : (
                <button type="button" data-guide="edit" onClick={() => setEditor('profile')}>
                  <Icon name="edit" />
                  编辑资料
                </button>
              )}
            </section>
            <span className={home.visuallyHidden} role="status">
              {visitor && exchange && '已向' + person.name + '发送' + exchange.sent.label}
            </span>
            <div className={s.columns} key={id}>
              <ProfileContent visitor={visitor} memberId={id} embedded={embedded} />
              <TicketBook visitor={visitor} memberId={id} />
            </div>
            {editor === 'profile' && <ProfileEditor close={() => setEditor(undefined)} />}
            {editor === 'cover' && <CoverEditor cover={coverRef} close={() => setEditor(undefined)} />}
          </>
        )}
      </div>
    </ConfigProvider>
  );
}

function CoverEditor({ cover, close }: { cover: RefObject<HTMLDivElement | null>; close(): void }) {
  const { person } = usePreviewAccount();
  const [draft, change] = useState(person.cover);
  const [error, fail] = useState(''),
    [busy, setBusy] = useState(false);
  const [ratio, setRatio] = useState<number>();

  // The height cap makes the crop depend on the actual width of the profile.
  useLayoutEffect(() => {
    const banner = cover.current;
    if (!banner) return;
    const sync = () => {
      const { width, height } = banner.getBoundingClientRect();
      if (height) setRatio(width / height);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(banner);
    return () => observer.disconnect();
  }, [cover]);
  return (
    <PaperModal
      open
      title="更换封面"
      onCancel={close}
      okText="保存"
      cancelText="取消"
      okButtonProps={{ disabled: true }}
    >
      <div className={s.form}>
        <Image
          unoptimized
          width={460}
          height={155}
          src={draft}
          alt="图片预览"
          className={s.banner}
          style={{ aspectRatio: ratio }}
        />
        <div className={s.upload}>
          <PreviewCoverInput
            label="选择封面"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file || busy) return;
              e.target.value = '';
              fail('');
              setBusy(true);
              try {
                if (
                  !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
                  file.size > 10 * 1024 * 1024
                )
                  throw new Error();
                const data = await readPreviewImage(file);
                change(data);
              } catch {
                fail('请选择不超过 10 MB 的有效 JPG、PNG 或 WebP 图片。');
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>
        {error && <span role="alert">{error}</span>}
        <small>可预览新封面，暂时无法保存。</small>
      </div>
    </PaperModal>
  );
}
