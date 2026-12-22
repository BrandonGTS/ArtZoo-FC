'use client';

import { DUTY_TYPE_LABELS, beijingDateKey } from '@artzoo/domain';
import { ConfigProvider } from 'antd';
import { type CSSProperties, type PointerEvent, useId, useLayoutEffect, useRef, useState } from 'react';
import { usePreviewAccount } from '../profile/preview-account';
import OperationMenu from '../../../components/operation-menu';
import { artzooTheme } from '../../../components/astra-theme';
import homeStyles from '../home/home-preview.module.css';
import { formatPreviewDateTime } from '../preview-format';
import controlStyles from '../preview-icon-controls.module.css';
import PreviewOperationIcon from '../preview-operation-icon';
import { openDetail } from '../list-navigation';
import RelatedLink from '../wishes/related-link';
import { validRelated } from '../wishes/wish-activity';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import { activityLocation, formatPreviewPeriod, type PreviewActivity } from './activities-preview-data';
import styles from './activity-detail-dialog.module.css';
import { activityScrollPair, boundedScrollTop } from './activity-scroll';
import { ActivityRoster } from './activity-roster';
import PreviewActivityAttendance from './preview-activity-attendance';
import { previewManagementAvailability } from './activity-session';
import { isCanceledActivity } from './registration-rules';
import PreviewActivityManagement, { type PreviewManagementConfirmation } from './preview-activity-management';
import PreviewActivityParticipation from './preview-activity-participation';
import { usePreviewActivityRegistration } from './preview-activity-registrations';
import PreviewActivityStatusTag from './preview-activity-status-tag';
import PreviewActivityTypeTag from './preview-activity-type-tag';

const activityMenuItems = [
  { key: 'moderate', label: '违规删除', danger: true, disabled: true, className: styles.moderationMenuItem }
];

function isBackdropPointer({ currentTarget, target, clientX, clientY }: PointerEvent<HTMLDialogElement>) {
  if (!(target instanceof Element) || target.closest('dialog') !== currentTarget) return false;
  // A message can be above the dialog and still belong to it.
  if (target.closest('[popover]')) return false;
  const { top, right, bottom, left } = currentTarget.getBoundingClientRect();
  return clientX < left || clientX >= right || clientY < top || clientY >= bottom;
}

function syncCoverBackdrop(cover: HTMLElement, rawTop: number, top: number) {
  cover.style.translate = top ? `0 ${-top}px` : '';
  const extension = rawTop < 0 ? `${-rawTop}px` : '';
  if (cover.style.getPropertyValue('--detail-cover-extension') !== extension)
    cover.style.setProperty('--detail-cover-extension', extension);
}

function ActivityDateTime({ instant }: { instant: string }) {
  const { date, time } = formatPreviewDateTime(instant);

  return (
    <time dateTime={instant}>
      <span>{date}</span> <span>{time}</span>
    </time>
  );
}

type DetailProps = {
  stale?: { message: string; retry(): void };
  activity: PreviewActivity;
  onEdit?(activity: PreviewActivity): void;
};

export default function ActivityDetailDialog({
  activity,
  triggerClassName,
  stale,
  openedFromNotice,
  onEdit
}: DetailProps & { triggerClassName?: string; openedFromNotice?(): void }) {
  if (openedFromNotice)
    return (
      <ActivityDialog
        key={activity.id}
        stale={stale}
        activity={activity}
        onEdit={onEdit}
        onClose={openedFromNotice}
      />
    );
  const period = activity.mode === 'SERIES' ? formatPreviewPeriod(activity.period) : undefined;
  return (
    <button
      className={triggerClassName ? styles.trigger + ' ' + triggerClassName : styles.trigger}
      type="button"
      aria-haspopup="dialog"
      aria-label={`活动详情：${activity.title}${period ? `，${period}` : ''}`}
      onClick={() => openDetail('/activities/' + encodeURIComponent(activity.id))}
    >
      活动详情
    </button>
  );
}

function ActivityDialog({ activity, onEdit, onClose, stale }: DetailProps & { onClose(): void }) {
  const { now } = usePreviewActivityPlanning();
  const { access } = usePreviewAccount();
  const titleId = useId();
  const agendaTitleId = titleId + '-agenda';
  const dialogRef = useRef<HTMLDialogElement>(null);
  const coverRef = useRef<HTMLDivElement>(null);
  const headerRef = useRef<HTMLElement>(null);
  const scrollPaneRef = useRef<HTMLDivElement>(null);
  const scrollbarRef = useRef<HTMLDivElement>(null);
  const [syncScroll] = useState(activityScrollPair);
  const [management, setManagement] = useState<PreviewManagementConfirmation | null>(null);
  const backdropPress = useRef<{ pointerId: number; released: boolean } | null>(null);
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    dialog?.focus({ preventScroll: true });
    const pane = scrollPaneRef.current;
    const cover = coverRef.current;
    const header = headerRef.current;
    const scrollbar = scrollbarRef.current;
    const content = pane?.firstElementChild;
    const scrollbarContent = scrollbar?.firstElementChild;
    if (!pane || !cover || !header || !scrollbar || !content || !(scrollbarContent instanceof HTMLElement))
      return;

    const updateScrollRange = () => {
      cover.style.setProperty('--detail-cover-height', `${header.getBoundingClientRect().height}px`);
      syncCoverBackdrop(cover, pane.scrollTop, boundedScrollTop(pane));
      // Give the overlaid native bar the same scroll range without reserving a gutter in the content.
      const range = pane.scrollHeight - pane.clientHeight;
      scrollbar.hidden = range <= 0;
      if (range <= 0) return;
      scrollbarContent.style.height = `${scrollbar.clientHeight + range}px`;
      syncScroll(pane, scrollbar, true);
    };

    updateScrollRange();
    const observer = new ResizeObserver(updateScrollRange);
    observer.observe(pane);
    observer.observe(content);
    observer.observe(header);
    return () => observer.disconnect();
  }, [syncScroll]);
  const start = Date.parse(activity.startsAt);
  const endsAt = new Date(start + activity.durationMinutes * 60_000).toISOString();
  const dutyType = activity.scene === 'GAME' ? activity.dutyType : undefined;
  const period = activity.mode === 'SERIES' ? formatPreviewPeriod(activity.period) : undefined;
  const album = activity.album && { id: activity.album.id, title: activity.album.name };
  const artworkStyle = activity.artwork
    ? ({ '--detail-artwork': `url("${activity.artwork}")` } as CSSProperties)
    : undefined;
  const { registeredCount } = usePreviewActivityRegistration(activity);
  const available = previewManagementAvailability(activity, registeredCount, now);
  const manageHere = Boolean(
    access.canHost &&
    activity.creatorId === access.accountId &&
    activity.owned &&
    !isCanceledActivity(activity)
  );
  const managementItems = manageHere
    ? [
        ...(activity.mode === 'SERIES' && !activity.confirmed
          ? activity.period.number === 1
            ? [{ key: 'confirm', label: '确认成团', disabled: !available.confirm }]
            : []
          : [
              ...(onEdit ? [{ key: 'edit', label: '编辑活动', disabled: !available.edit }] : []),
              ...(available.continue ? [{ key: 'continue', label: '继续举行' }] : []),
              {
                key: 'cancel',
                label: activity.mode === 'SERIES' ? '取消本期' : '取消活动',
                disabled: !available.cancel,
                danger: true,
                className: styles.moderationMenuItem
              }
            ])
      ]
    : [];
  const items = access.admin ? [...managementItems, ...activityMenuItems] : managementItems;
  const menuKey = [activity.id, ...managementItems.map(({ key, disabled }) => key + Boolean(disabled))].join(
    ':'
  );

  function openManagement(key: string) {
    if (key === 'edit' && available.edit) {
      onEdit?.(activity);
    } else if ((key === 'cancel' || key === 'confirm' || key === 'continue') && available[key]) {
      setManagement(key);
    }
  }

  return (
    <>
      <dialog
        className={styles.dialog}
        ref={dialogRef}
        aria-labelledby={titleId}
        closedby="any"
        onClose={(event) => {
          if (!event.currentTarget.open) onClose();
        }}
        onPointerDown={(event) => {
          backdropPress.current =
            event.isPrimary && event.button === 0 && isBackdropPointer(event)
              ? { pointerId: event.pointerId, released: false }
              : null;
        }}
        onPointerUp={(event) => {
          // Touch hit testing can move the synthesized click inside the panel after an outside tap.
          backdropPress.current =
            backdropPress.current?.pointerId === event.pointerId && isBackdropPointer(event)
              ? { pointerId: event.pointerId, released: true }
              : null;
        }}
        onPointerCancel={() => {
          backdropPress.current = null;
        }}
        onClick={(event) => {
          const shouldClose = backdropPress.current?.released;
          backdropPress.current = null;
          if (shouldClose && event.currentTarget.open) event.currentTarget.close();
        }}
      >
        <div className={styles.coverBackdrop} ref={coverRef} style={artworkStyle} aria-hidden="true" />
        <div
          className={styles.scrollPane}
          ref={scrollPaneRef}
          role="region"
          data-activity-scroll=""
          aria-label="活动详情内容"
          tabIndex={0}
          onScroll={(event) => {
            const pane = event.currentTarget;
            const scrollbar = scrollbarRef.current;
            const top = boundedScrollTop(pane);
            if (coverRef.current) syncCoverBackdrop(coverRef.current, pane.scrollTop, top);
            if (scrollbar && !scrollbar.hidden) syncScroll(pane, scrollbar);
          }}
        >
          <div>
            <form method="dialog" className={styles.toolbar}>
              <div className={`${styles.controls} ${controlStyles.menu}`}>
                {items.length > 0 && (
                  <ConfigProvider
                    key={menuKey}
                    theme={artzooTheme}
                    button={{ autoInsertSpace: false }}
                    getPopupContainer={() => dialogRef.current ?? document.body}
                  >
                    <OperationMenu
                      label="活动操作"
                      items={items}
                      icon={<PreviewOperationIcon />}
                      compositeKeyboard
                      autoAdjustOverflow={false}
                      onAction={openManagement}
                    />
                  </ConfigProvider>
                )}
                <button
                  className={`${styles.close} ${controlStyles.close}`}
                  type="submit"
                  aria-label="关闭活动详情"
                >
                  <span className={controlStyles.closeIcon} aria-hidden="true" />
                </button>
              </div>
            </form>
            <header
              className={styles.header}
              ref={headerRef}
              data-has-artwork={activity.artwork ? '' : undefined}
            >
              <div className={styles.heading}>
                <div className={styles.headingTags}>
                  <PreviewActivityTypeTag mode={activity.mode} scene={activity.scene} />
                  <PreviewActivityStatusTag activity={activity} registeredCount={registeredCount} />
                </div>
                <h2 id={titleId}>{activity.title}</h2>
              </div>
            </header>
            <div className={styles.body}>
              <div className={styles.info}>
                <section className={styles.section}>
                  <h3>基本信息</h3>
                  {stale && (
                    <p role="alert">
                      {stale.message} 正在显示上次读取的活动。
                      <button type="button" className={styles.attendanceAction} onClick={stale.retry}>
                        重试
                      </button>
                    </p>
                  )}
                  <dl className={styles.facts}>
                    <div>
                      <dt>
                        {activity.scene === 'OFFLINE' ? '集合地点' : dutyType ? '具体副本' : '活动地点'}
                      </dt>
                      <dd>{activityLocation(activity, access.signed)}</dd>
                    </div>
                    {dutyType && (
                      <div>
                        <dt>副本类型</dt>
                        <dd>{DUTY_TYPE_LABELS[dutyType]}</dd>
                      </div>
                    )}
                    <div>
                      <dt>{dutyType ? '队伍构成' : '人数上限'}</dt>
                      <dd>
                        {activity.capacity === null ? '不限人数' : `${activity.capacity} 人`}
                        {dutyType && (activity.capacity === 24 ? '团队' : '小队')}
                      </dd>
                    </div>
                    {validRelated(activity.wish) && (
                      <div className={styles.sourceWish}>
                        <dt>来源心愿</dt>
                        <dd>
                          <RelatedLink
                            source={'activity:' + activity.id}
                            href={'/wishes/' + activity.wish.id}
                          >
                            {activity.wish.title}
                          </RelatedLink>
                        </dd>
                      </div>
                    )}
                    {validRelated(album) && (
                      <div className={styles.sourceWish}>
                        <dt>{period ? '本期相册' : '活动相册'}</dt>
                        <dd>
                          <RelatedLink
                            source={'activity-album:' + activity.id}
                            href={'/album/' + album.id}
                            dialog={false}
                          >
                            {album.title}
                          </RelatedLink>
                        </dd>
                      </div>
                    )}
                    {access.signed &&
                      (activity.scene === 'OFFLINE' || activity.dutyType) &&
                      activity.meetingInstructions && (
                        <div className={styles.meetingInstructions}>
                          <dt>集合说明</dt>
                          <dd>{activity.meetingInstructions}</dd>
                        </div>
                      )}
                  </dl>
                </section>
                <section className={styles.section}>
                  <h3>
                    时间信息 <span>北京时间</span>
                  </h3>
                  <dl className={styles.facts}>
                    <div>
                      <dt>开始时间</dt>
                      <dd>
                        <ActivityDateTime instant={activity.startsAt} />
                      </dd>
                    </div>
                    <div>
                      <dt>结束时间</dt>
                      <dd>
                        <ActivityDateTime instant={endsAt} />
                      </dd>
                    </div>
                    {activity.registrationClosesAt && (
                      <div>
                        <dt>{activity.mode === 'SERIES' ? '首期报名截止时间' : '报名截止时间'}</dt>
                        <dd>
                          <ActivityDateTime instant={activity.registrationClosesAt} />
                        </dd>
                      </div>
                    )}
                  </dl>
                </section>
                {period && (
                  <section className={styles.section}>
                    <h3>期次</h3>
                    <p>{period}</p>
                  </section>
                )}
                <section className={styles.section}>
                  <h3 id={agendaTitleId}>活动安排</h3>
                  <ol
                    className={styles.agenda + ' ' + homeStyles.previewScrollbar}
                    role="list"
                    aria-labelledby={agendaTitleId}
                    tabIndex={0}
                  >
                    {activity.agenda.map(({ minutesAfterStart, description }, index) => {
                      const instant = new Date(start + minutesAfterStart * 60_000).toISOString();
                      const { date, time } = formatPreviewDateTime(instant);
                      return (
                        <li key={`${minutesAfterStart}:${index}`}>
                          <time dateTime={instant}>
                            {beijingDateKey(instant) !== beijingDateKey(activity.startsAt) && (
                              <span className={styles.agendaDate}>{date}</span>
                            )}
                            {time}
                          </time>
                          <span>{description}</span>
                        </li>
                      );
                    })}
                  </ol>
                </section>
                <section className={styles.section}>
                  <h3>参与要求</h3>
                  <p>{activity.requirements}</p>
                </section>
              </div>
              <div className={styles.participationColumn}>
                <PreviewActivityParticipation activity={activity} />
                {access.signed && activity.scene === 'OFFLINE' && !activity.canceled && (
                  <ActivityRoster key={activity.id} id={activity.id} />
                )}
                {access.signed && activity.scene === 'GAME' && activity.mode === 'SINGLE' && (
                  <PreviewActivityAttendance key={access.accountId} activity={activity} />
                )}
              </div>
            </div>
          </div>
        </div>
        <div
          className={styles.detailScrollbar + ' ' + homeStyles.previewScrollbar}
          ref={scrollbarRef}
          hidden
          aria-hidden="true"
          tabIndex={-1}
          onScroll={(event) => {
            const pane = scrollPaneRef.current;
            if (pane && !event.currentTarget.hidden) syncScroll(event.currentTarget, pane);
          }}
        >
          <div />
        </div>
        {manageHere && management && (
          <PreviewActivityManagement
            key={access.accountId}
            activity={activity}
            action={management}
            onClose={() => {
              setManagement(null);
              requestAnimationFrame(() => {
                if (dialogRef.current?.open) {
                  dialogRef.current
                    .querySelector<HTMLButtonElement>(
                      '.operation-menu-trigger,button[aria-label="关闭活动详情"]'
                    )
                    ?.focus({ preventScroll: true });
                }
              });
            }}
          />
        )}
      </dialog>
    </>
  );
}
