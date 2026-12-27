import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import { useRef, useState } from 'react';
import Image from 'next/image';
import { Button, ConfigProvider, Input } from 'antd';
import { prizeCount, scopeLabel, toBeijingParts, type LotteryView } from '@artzoo/domain';
import { CollectionSearch } from '../../../components/collection-controls';
import { lotteryControls } from '../../../components/lottery/participation-controls';
import OperationMenu from '../../../components/operation-menu';
import PaperModal from '../../../components/ui/paper-modal';
import DetailModal from '../detail-modal';
import activity from '../activities/activity-detail-dialog.module.css';
import tags from '../activities/activities-preview.module.css';
import daily from '../daily/daily-preview.module.css';
import home from '../home/home-preview.module.css';
import { formatPreviewDateTime } from '../preview-format';
import icons from '../preview-icon-controls.module.css';
import PreviewOperationIcon from '../preview-operation-icon';
import { displayPrizeImage } from './ticket-state';
import { canViewDraw, prizeFor } from './reveal-client';
import { publicDraw, personalDraw, matchingWinners, type DrawRow } from './draw-ui';
import { useLotteryPhone } from './use-lottery-phone';
import { Stamps, TicketFace } from './ticket';
import { useCheckin } from './checkin';
import { moderationError } from './lottery-client';
import { useOffline, offlineDraft } from '../use-offline';
import type { LotteryAction } from './ticket-state';
import ticket from './tickets.module.css';
import styles from './lottery-dialog.module.css';

export type TicketView = 'detail' | 'sealed' | 'winners';
type Props = {
  row: DrawRow & { entryVersion?: number };
  view: TicketView;
  busy: boolean;
  refreshing?: boolean;
  draft: { reason: string; change(reason: string): void };
  change(action: LotteryAction): Promise<boolean>;
  moderate(reason: string): Promise<boolean> | void;
  close(): void;
  scratch(): void;
};

const visiblePrizeCount = 5;

function PrizeList({ row }: { row: LotteryView }) {
  const [expanded, setExpanded] = useState(false);
  const remaining = row.prizes.length - visiblePrizeCount;
  const prizes = expanded ? row.prizes : row.prizes.slice(0, visiblePrizeCount);
  return (
    <div className={activity.info}>
      <section className={activity.section}>
        <h3>
          奖品清单
          {row.prizes.length > 1 && (
            <span>
              {row.prizes.length} 项 · 共 {prizeCount(row.prizes)} 份
            </span>
          )}
        </h3>
        <ul className={styles.prizes} aria-label="奖品清单">
          {prizes.map((prize, i) => (
            <li key={i}>
              {displayPrizeImage(prize.imageUrl) && (
                <Image
                  key={prize.imageUrl}
                  className={styles.photo}
                  src={prize.imageUrl}
                  alt=""
                  width={68}
                  height={68}
                  unoptimized
                  onError={(event) => {
                    event.currentTarget.hidden = true;
                  }}
                />
              )}
              <strong>{prize.name}</strong>
              <b>× {prize.quantity}</b>
            </li>
          ))}
        </ul>
        {remaining > 0 && (
          <button className={styles.expand} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
            {expanded ? '收起清单' : `展开其余 ${remaining} 项`}
          </button>
        )}
      </section>
      <section className={activity.section}>
        <h3>参与规则</h3>
        <dl className={activity.facts}>
          <div>
            <dt>参与范围</dt>
            <dd>{scopeLabel(row.audience)}</dd>
          </div>
          <div>
            <dt>参与方式</dt>
            <dd>{row.mode === 'AUTO' ? '达标自动参加' : '主动报名'}</dd>
          </div>
        </dl>
        {row.minDays && (
          <p>
            {row.month?.replace('-', ' 年 ')} 月累计签到满 {row.minDays} 天即可参加。
            当月发布前的签到也计入，统计至当月结束或开奖时间，以较早者为准。退出后无法重新参加。
          </p>
        )}
        <p className={styles.note}>每人最多中奖一次。开奖结果公布后不重抽、不补抽。</p>
      </section>
    </div>
  );
}

function Winners({ result }: { result: NonNullable<ReturnType<typeof publicDraw>> }) {
  const [query, setQuery] = useState('');
  const matches = matchingWinners(result.winners, query);
  return (
    <section className={activity.section}>
      <h3>
        中奖编号{' '}
        <span>
          {result.participants} 人参加 · {result.winners.length} 人中奖
        </span>
      </h3>
      <p className={styles.note}>匿名序号在本场随机分配，只公开中奖编号和奖品。个人结果请查看自己的奖券。</p>
      {result.winners.length > 8 && (
        <CollectionSearch
          className={daily.searchField}
          query={query}
          onSearch={setQuery}
          onClear={() => setQuery('')}
          searchLabel="查找本场匿名序号或奖品"
          placeholder="搜索编号或奖品"
        />
      )}
      {matches.length ? (
        <ol
          className={styles.winners + ' ' + home.previewScrollbar}
          aria-label="本场匿名中奖编号与奖品"
          tabIndex={matches.length > 6 ? 0 : undefined}
        >
          {matches.map(({ label, prize }) => (
            <li key={label}>
              <strong>{label}</strong>
              <span>{prize} × 1</span>
            </li>
          ))}
        </ol>
      ) : (
        <p role="status">
          {query.trim() ? '没有找到匹配的记录。' : result.participants ? '本场无人中奖。' : '本场无人参加。'}
        </p>
      )}
      <p className={styles.note}>
        未分配 {result.unassigned} 份{result.unassigned > 0 ? '，由发起人自行处理。' : '。'}
      </p>
    </section>
  );
}

type EntryProps = {
  row: DrawRow;
  now: number;
  busy: boolean;
  act(): void;
  confirmLeave(): void;
};

function MyEntry({ row, now, busy, act, confirmLeave }: EntryProps) {
  const { mine, minDays } = row;
  const checkin = useCheckin();
  const { access } = usePreviewAccount();
  const { hintLogin } = usePreviewIdentity();
  const existing = access.signed && mine.state === 'ACTIVE' && row.mode === 'MANUAL';
  if (!access.canEnterLottery(row.audience) && !existing) {
    const limited = row.audience === 'MEMBER';
    return (
      <>
        {limited && <p className={activity.registrationStatus}>仅正式成员可参加</p>}
        {!access.signed && (
          <button className={activity.register} onClick={() => hintLogin(minDays ? '签到' : '参加抽奖')}>
            {minDays && !limited ? '登录后签到' : '登录后参加'}
          </button>
        )}
      </>
    );
  }
  const controls = lotteryControls(row, now);
  const canJoin = controls.some((control) => control.action === 'join');
  const leave = controls.find((control) => control.action === 'leave');
  const monthly =
    row.state === 'OPEN' &&
    minDays &&
    mine.state === 'NONE' &&
    row.month === checkin.today.slice(0, 7) &&
    now < Date.parse(row.drawAt);
  const active = mine.state === 'ACTIVE' && mine.eligible && now < Date.parse(row.drawAt);
  return (
    <>
      <h3>我的参与</h3>
      {minDays && (
        <div className={styles.progress}>
          <div>
            已签到 <strong>{(mine.count ?? 0) + ' / ' + minDays}</strong> 天
          </div>
          <Stamps count={mine.count ?? 0} target={minDays} decorative />
        </div>
      )}
      {canJoin || monthly ? (
        <button
          disabled={busy || !!(monthly && (checkin.done || !checkin.ready))}
          className={activity.register}
          onClick={monthly ? checkin.sign : act}
        >
          {monthly ? (checkin.done ? '今日已签到' : checkin.busy ? '签到中…' : '点击签到') : '撕票参加'}
        </button>
      ) : (
        <>
          <p className={activity.registrationStatus}>{active ? '已参加' : controls[0]?.label}</p>
          {active && mine.joinedAt && <small>{formatPreviewDateTime(mine.joinedAt).label} 加入</small>}
          {leave && (
            <Button danger className={activity.withdrawRegistration} disabled={busy} onClick={confirmLeave}>
              {leave.label}
            </Button>
          )}
        </>
      )}
    </>
  );
}

function TicketBody({
  phone,
  view,
  scratch,
  ...entry
}: EntryProps & Pick<Props, 'view' | 'scratch'> & { phone: boolean }) {
  const { row, now } = entry;
  const [roster, showRoster] = useState(view === 'winners');
  const page = useRef<HTMLDivElement>(null);
  const { access } = usePreviewAccount();
  const result = publicDraw(row);
  const personal = personalDraw(row, access.signed);
  const prize = prizeFor(row, access.signed);
  const winners = roster && result;
  const status =
    row.state === 'CANCELLED'
      ? '已取消'
      : row.state === 'DRAWN'
        ? '已开奖'
        : now >= Date.parse(row.drawAt)
          ? '等待开奖'
          : row.kind === 'MONTHLY'
            ? '统计中'
            : '进行中';
  const creator = row.creator.displayName || '发起人';
  const stamp = result?.processedAt ?? row.drawAt;
  const { date, weekday, time } = formatPreviewDateTime(stamp);
  function switchView() {
    showRoster(!roster);
    requestAnimationFrame(() => page.current?.focus({ preventScroll: true }));
  }
  return (
    <div
      key={String(roster)}
      ref={page}
      className={styles.page + ' ' + home.previewScrollbar}
      data-type={row.kind}
      data-roster={!!winners || undefined}
      tabIndex={0}
      role="region"
      aria-label={winners ? '公开开奖结果' : '抽奖详情内容'}
    >
      {phone && !winners ? (
        <div className={ticket.grid + ' ' + styles.stub}>
          <article className={ticket.ticket} data-kind={row.kind}>
            <TicketFace
              title={row.title}
              creator={creator}
              prizes={row.prizes}
              monthly={row.kind === 'MONTHLY'}
            />
            <div className={ticket.end}>
              <time dateTime={stamp}>
                <strong>
                  {toBeijingParts(stamp).month}.{String(toBeijingParts(stamp).day).padStart(2, '0')}
                </strong>
                {time}
              </time>
              {row.state === 'OPEN' &&
              row.mine.state === 'ACTIVE' &&
              row.mine.eligible &&
              now < Date.parse(row.drawAt) ? (
                <b className={ticket.seal}>已参加</b>
              ) : (
                <span className={ticket.tear}>{status}</span>
              )}
            </div>
          </article>
        </div>
      ) : (
        <header className={activity.heading + ' ' + styles.heading}>
          <div className={activity.headingTags}>
            <span className={tags.statusTag}>{row.kind === 'MONTHLY' ? '签到抽奖' : '普通抽奖'}</span>
            <span className={tags.statusTag}>{status}</span>
          </div>
          <h2>{winners ? '公开开奖结果' : row.title}</h2>
          <p>
            {winners ? row.title + ' · ' : ''}
            {creator} 发起
          </p>
        </header>
      )}
      <div className={activity.body + ' ' + styles.body}>
        <div className={activity.info}>
          {winners ? <Winners result={winners} /> : <PrizeList row={row} />}
          {!winners && prize && (
            <section className={activity.section}>
              <h3>领奖说明</h3>
              <p className={ticket.caption}>
                {row.claim || '请站外联系 ' + creator + ' 领奖。本站不收集地址。'}
              </p>
            </section>
          )}
          {row.state === 'OPEN' && (
            <section className={activity.section}>
              <h3>领奖方式</h3>
              <p>中奖后请站外联系 {creator} 领奖。本站不收集地址。</p>
            </section>
          )}
        </div>
        <aside className={activity.participation + ' ' + styles.aside}>
          <div className={styles.date}>
            <h3>
              {row.state === 'CANCELLED' ? '原定开奖时间' : result ? '实际开奖时间' : '开奖时间'}
              <span>北京时间</span>
            </h3>
            <time dateTime={stamp}>
              <span>
                {toBeijingParts(stamp).year}年{date} 周{weekday}
              </span>
              <strong>{time}</strong>
            </time>
            {result && (
              <p className={styles.note}>
                计划开奖{' '}
                <time dateTime={result.drawnAt}>
                  {toBeijingParts(result.drawnAt).year}年{formatPreviewDateTime(result.drawnAt).label}
                </time>
              </p>
            )}
          </div>
          <div className={styles.entry}>
            {result ? (
              <>
                {access.signed && (
                  <>
                    <h3>我的结果</h3>
                    <p className={styles.result}>{personal.status}</p>
                    {prize && !winners && (
                      <>
                        {displayPrizeImage(prize.imageUrl) && (
                          <Image
                            key={prize.id}
                            className={styles.photo}
                            src={prize.imageUrl}
                            width={68}
                            height={68}
                            unoptimized
                            alt=""
                            onError={(event) => {
                              event.currentTarget.hidden = true;
                            }}
                          />
                        )}
                        <strong>{prize.name} × 1</strong>
                      </>
                    )}
                  </>
                )}
                {canViewDraw(row, access.signed) && <Button onClick={scratch}>查看奖券</Button>}
                <button className={activity.register} onClick={switchView}>
                  {winners ? '查看抽奖详情' : '查看公开结果'}
                </button>
              </>
            ) : row.state === 'DRAWN' ? (
              <p role="alert">暂时无法核对公开结果，请稍后重新打开。</p>
            ) : row.state === 'CANCELLED' ? (
              <p>抽奖已取消，不再开奖。</p>
            ) : (
              <MyEntry {...entry} />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
type Confirmation = 'leave' | 'cancel' | 'moderate';

export default function LotteryDialog(props: Props) {
  const { view, row, busy, change, close } = props;
  const { phone, toolbar } = useLotteryPhone();
  const pull = useRef<number | null>(null);
  const now = Date.parse(row.serverNow);
  const { access } = usePreviewAccount();
  const { dialog } = usePreviewIdentity();
  const calendar = useCheckin();
  const offline = useOffline();
  const { reason, change: setReason } = props.draft;
  type Request = {
    by: string;
    action: Confirmation;
    revision?: number;
    entryVersion?: number;
  };
  const [request, ask] = useState<Request | undefined>(() =>
    reason ? { by: access.accountId, action: 'moderate', revision: row.revision } : undefined
  );
  const confirm = request?.action;
  const setConfirm = (action?: Confirmation) =>
    ask(action && { by: access.accountId, action, revision: row.revision, entryVersion: row.entryVersion });
  const canCancel = access.signed && row.isCreator && row.state === 'OPEN' && Date.parse(row.drawAt) > now;
  const canModerate = access.superAdmin && !row.isCreator && row.canModerate && row.revision !== undefined;
  const items = [
    ...(canCancel ? [{ key: 'cancel', label: '取消抽奖', danger: true }] : []),
    ...(canModerate ? [{ key: 'moderate', label: '违规删除', danger: true }] : [])
  ];
  const allowed =
    confirm === 'leave'
      ? request?.entryVersion === row.entryVersion &&
        lotteryControls(row, now).some((c) => c.action === 'leave')
      : items.some((item) => item.key === confirm);
  if (request && (request.by !== access.accountId || request.revision !== row.revision || !allowed))
    ask(undefined);
  const secondary = !!confirm || !!dialog || calendar.open;
  const disabled = busy || offline || !!props.refreshing;
  const leaving = confirm === 'leave';
  const moderate = confirm === 'moderate';
  const issue = moderate ? moderationError(reason) : undefined;
  const titles = {
    leave: row.mode === 'AUTO' ? '退出抽奖' : '取消报名',
    cancel: '取消本场抽奖',
    moderate: '违规删除抽奖'
  };
  async function act(action: LotteryAction | 'moderate') {
    if (disabled) return;
    const success =
      action === 'moderate'
        ? canModerate && !issue && (await props.moderate(reason.trim()))
        : await change(action);
    if (success) close();
  }
  function back() {
    setReason('');
    setConfirm(undefined);
  }
  return (
    <>
      <DetailModal
        open
        title={row.title}
        width={phone ? '100%' : 860}
        style={
          phone
            ? {
                position: 'fixed',
                top: 'auto',
                bottom: 'calc(100dvh - var(--lottery-top, 0px) - var(--lottery-height, 100dvh))',
                left: 0,
                margin: 0,
                maxWidth: 'none'
              }
            : undefined
        }
        onCancel={close}
        footer={null}
        keyboard={!secondary && !busy}
        mask={{ closable: !secondary && !busy }}
        focusable={{ trap: !secondary }}
        wrapProps={{ inert: secondary }}
        closable={{ disabled: busy }}
        className={
          home.previewDialog +
          ' ' +
          daily.detailDialog +
          ' ' +
          ticket.palette +
          ' ' +
          styles.dialog +
          (phone ? ' ' + styles.drawer : '')
        }
        classNames={{ header: home.visuallyHidden }}
        styles={{
          container: {
            background: 'var(--activities-paper)',
            padding: 0,
            borderRadius: phone ? '1.5rem 1.5rem 0 0' : 'var(--card-radius)'
          },
          close: { insetBlockStart: 'var(--detail-control-top)', insetInlineEnd: 'var(--detail-control-end)' }
        }}
      >
        {items.length > 0 && (
          <div className={daily.detailMenu + ' ' + icons.menu + ' ' + styles.menu}>
            <ConfigProvider
              getPopupContainer={(trigger) =>
                trigger?.closest<HTMLElement>('.ant-modal-container') ?? document.body
              }
            >
              <OperationMenu
                label="抽奖管理操作"
                icon={<PreviewOperationIcon />}
                compositeKeyboard
                disabled={disabled}
                items={items}
                onAction={(key) => setConfirm(key as Confirmation)}
              />
            </ConfigProvider>
          </div>
        )}
        {phone && (
          <div className={styles.mobileHeader} ref={toolbar}>
            <span
              className={styles.grip}
              aria-hidden="true"
              onPointerDown={(e) => {
                if (e.isPrimary && e.button === 0) {
                  pull.current = e.clientY;
                  e.currentTarget.setPointerCapture(e.pointerId);
                }
              }}
              onPointerCancel={() => {
                pull.current = null;
              }}
              onPointerUp={(e) => {
                if (!e.isPrimary) return;
                const y = pull.current;
                pull.current = null;
                if (y !== null && e.clientY - y > 65 && !busy && !secondary) close();
              }}
            />
            抽奖详情
          </div>
        )}
        <TicketBody
          phone={phone}
          row={row}
          now={now}
          view={view}
          scratch={props.scratch}
          busy={disabled}
          act={() => void act('join')}
          confirmLeave={() => setConfirm('leave')}
        />
      </DetailModal>
      {confirm && (
        <PaperModal
          open
          title={titles[confirm]}
          width={440}
          zIndex={1100}
          okText={leaving ? '确认退出' : confirm === 'cancel' ? '确认取消' : '确认删除'}
          cancelText="返回"
          onCancel={back}
          closable={!busy}
          keyboard={!busy}
          mask={{ closable: !busy }}
          confirmLoading={busy}
          cancelButtonProps={{ disabled: busy, autoFocus: true }}
          okButtonProps={{
            danger: true,
            disabled:
              disabled ||
              (confirm === 'cancel' && !canCancel) ||
              (moderate && (!canModerate || !!issue)) ||
              (leaving && !lotteryControls(row, now).some((c) => c.action === 'leave'))
          }}
          onOk={() => {
            if (allowed) void act(confirm);
          }}
        >
          {leaving ? (
            <p>
              {row.mode === 'AUTO'
                ? '退出后将永久放弃本场资格，无法重新参加。'
                : '取消报名后，开奖前仍可重新参加。'}
            </p>
          ) : confirm === 'cancel' ? (
            <p>取消后将停止报名和开奖，并通知本场所有参与者。此操作不可撤销。</p>
          ) : (
            <p>确认违规删除「{row.title}」？删除后无法恢复。</p>
          )}
          {offline && <p role="status">{offlineDraft}</p>}
          {moderate && (
            <>
              <Input.TextArea
                aria-label="处理原因"
                aria-invalid={!!reason && !!issue}
                placeholder="处理原因（必填）"
                autoComplete="off"
                disabled={busy}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
              {reason && issue ? (
                <p role="alert">{issue}</p>
              ) : (
                <small>{Array.from(reason.trim()).length} / 1000</small>
              )}
            </>
          )}
        </PaperModal>
      )}
    </>
  );
}
