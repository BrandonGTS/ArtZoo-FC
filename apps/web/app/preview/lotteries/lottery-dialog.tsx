import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import { useState } from 'react';
import Image from 'next/image';
import { Button, ConfigProvider, Input } from 'antd';
import { prizeCount, scopeLabel, toBeijingParts, type LotteryView } from '@artzoo/domain';
import { useAuthSession } from '../../../components/auth-session';
import { CollectionSearch } from '../../../components/collection-controls';
import ContentModerationDialog from '../../../components/content-moderation-dialog';
import { lotteryControls } from '../../../components/lottery/participation-controls';
import { statusLabel, timeLabel } from '../../../components/lottery/lottery-ui';
import { useLotteryDetail } from '../../../components/lottery/use-lottery-detail';
import OperationMenu from '../../../components/operation-menu';
import PaperModal from '../../../components/ui/paper-modal';
import activity from '../activities/activity-detail-dialog.module.css';
import tags from '../activities/activities-preview.module.css';
import daily from '../daily/daily-preview.module.css';
import home from '../home/home-preview.module.css';
import { formatPreviewDateTime } from '../preview-format';
import icons from '../preview-icon-controls.module.css';
import PreviewOperationIcon from '../preview-operation-icon';
import { displayPrizeImage } from './sample-tickets';
import { Stamps } from './ticket';
import { useCheckin } from './checkin';
import { useSealedTicket } from './preview-tickets';
import type { LotteryAction } from './ticket-state';
import ticket from './tickets.module.css';
import styles from './lottery-dialog.module.css';

export type TicketView = 'detail' | 'sealed' | 'winners';
type Props = {
  id: string;
  view: TicketView;
  example?: LotteryView;
  busy: boolean;
  change(action: LotteryAction): Promise<boolean>;
  close(): void;
  scratch(): void;
  removed(): void;
};

const visiblePrizeCount = 5;

function PrizeList({ row, example }: { row: LotteryView; example: boolean }) {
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
              {displayPrizeImage(prize.imageUrl, example) && (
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
          </p>
        )}
        <p className={styles.note}>每人最多中奖一次。开奖结果公布后不重抽、不补抽。</p>
      </section>
    </div>
  );
}

function Winners({ result }: { result: NonNullable<LotteryView['result']> }) {
  const [query, setQuery] = useState('');
  const term = query.trim().toLowerCase();
  const matches = result.winners.filter(
    (w) => w.gameNickname.toLowerCase().includes(term) || w.prize.toLowerCase().includes(term)
  );
  return (
    <section className={activity.section}>
      <h3>
        获奖成员{' '}
        <span>
          {result.participants} 人参加 · {result.winners.length} 人中奖
        </span>
      </h3>
      {result.winners.length > 8 && (
        <CollectionSearch
          className={daily.searchField}
          query={query}
          onQueryChange={setQuery}
          onSearch={setQuery}
          onClear={() => setQuery('')}
          searchLabel="查找中奖成员或奖品"
          placeholder="搜索游戏名或奖品"
        />
      )}
      {matches.length ? (
        <ol
          className={styles.winners + ' ' + home.previewScrollbar}
          aria-label="中奖名单"
          tabIndex={matches.length > 6 ? 0 : undefined}
        >
          {matches.map((winner, i) => (
            <li key={i}>
              <span>{String(i + 1).padStart(2, '0')}</span>
              <strong>{winner.gameNickname}</strong>
              <span>{winner.prize} × 1</span>
            </li>
          ))}
        </ol>
      ) : (
        <p role="status">
          {term ? '没有找到匹配的记录。' : result.participants ? '本场无人中奖。' : '本场无人参加。'}
        </p>
      )}
      {!!result.unassigned && (
        <p className={styles.note}>剩余 {result.unassigned} 份奖品由发起人自行处理。</p>
      )}
    </section>
  );
}

type EntryProps = {
  row: LotteryView;
  now: number;
  example: boolean;
  busy: boolean;
  act(): void;
  confirmLeave(): void;
};

function MyEntry({ row, now, example, busy, act, confirmLeave }: EntryProps) {
  const { mine, minDays } = row;
  const checkin = useCheckin();
  const { access } = usePreviewAccount();
  const { loginFor } = usePreviewIdentity();
  if (example && !access.canEnterLottery(row.audience)) {
    const limited = row.audience === 'MEMBER';
    return (
      <>
        {limited && <p className={activity.registrationStatus}>仅正式成员可参加</p>}
        {!access.signed && (
          <button className={activity.register} onClick={() => loginFor('「' + row.title + '」')}>
            {limited ? '登录' : minDays ? '登录后签到' : '登录后参加'}
          </button>
        )}
      </>
    );
  }
  const controls = lotteryControls(row, now);
  const canJoin = controls.some((control) => control.action === 'join');
  const leave = controls.find((control) => control.action === 'leave');
  const monthly =
    example &&
    row.state === 'OPEN' &&
    minDays &&
    mine.state === 'NONE' &&
    row.month === checkin.today.slice(0, 7) &&
    now < Date.parse(row.drawAt);
  const active = mine.state === 'ACTIVE' && mine.eligible;
  return (
    <>
      <h3>我的参与</h3>
      {minDays && (
        <div className={styles.progress}>
          <div>
            已签到 <strong>{(mine.count ?? 0) + ' / ' + minDays}</strong> 天
          </div>
          <Stamps count={mine.count ?? 0} target={minDays} decorative />
          {example && <Button onClick={checkin.show}>签到记录</Button>}
        </div>
      )}
      {canJoin || monthly ? (
        <button
          disabled={busy || !!(monthly && checkin.done)}
          className={activity.register}
          onClick={monthly ? checkin.sign : act}
        >
          {monthly ? (checkin.done ? '今日已签到' : '点击签到') : '撕票参加'}
        </button>
      ) : (
        <>
          <p className={activity.registrationStatus}>{active ? '已参加' : controls[0]?.label}</p>
          {active && mine.joinedAt && <small>{timeLabel(mine.joinedAt)} 加入</small>}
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

function TicketBody({ view, scratch, ...entry }: EntryProps & Pick<Props, 'view' | 'scratch'>) {
  const { row, now, example } = entry;
  const [roster, showRoster] = useState(view === 'winners');
  const { result, mine } = row;
  const { logged } = usePreviewIdentity();
  const winners = roster && result;
  const creator = row.creator.displayName || '发起人';
  const stamp = result?.processedAt ?? row.drawAt;
  const { date, weekday, time } = formatPreviewDateTime(stamp);
  return (
    <div
      key={String(roster)}
      className={styles.page + ' ' + home.previewScrollbar}
      data-type={row.kind}
      data-roster={!!winners || undefined}
      tabIndex={0}
      role="region"
      aria-label={winners ? '中奖名单内容' : '抽奖详情内容'}
    >
      <header className={activity.heading + ' ' + styles.heading}>
        <div className={activity.headingTags}>
          <span className={tags.statusTag}>{row.kind === 'MONTHLY' ? '签到抽奖' : '普通抽奖'}</span>
          <span className={tags.statusTag}>
            {row.state === 'OPEN' && now >= Date.parse(row.drawAt) ? '等待开奖' : statusLabel(row)}
          </span>
        </div>
        <h2>{winners ? '中奖名单' : row.title}</h2>
        <p>
          {winners ? row.title + ' · ' : ''}
          {creator} 发起{example ? ' · 示例' : ''}
        </p>
      </header>
      <div className={activity.body + ' ' + styles.body}>
        <div className={activity.info}>
          {winners ? <Winners result={winners} /> : <PrizeList row={row} example={example} />}
          {row.state !== 'CANCELLED' && (
            <section className={activity.section}>
              <h3>领奖方式</h3>
              <p>中奖后请站外联系 {creator} 领奖。本站不收集地址。</p>
            </section>
          )}
        </div>
        <aside className={activity.participation + ' ' + styles.aside}>
          <div className={styles.date}>
            <h3>
              {row.state === 'CANCELLED' ? '原定开奖时间' : '开奖时间'}
              <span>北京时间</span>
            </h3>
            <time dateTime={stamp}>
              <span>
                {toBeijingParts(stamp).year}年{date} 周{weekday}
              </span>
              <strong>{time}</strong>
            </time>
          </div>
          <div className={styles.entry}>
            {result ? (
              <>
                {(!example || logged) && <h3>我的结果</h3>}
                {view === 'sealed' && (mine.state === 'ACTIVE' || !!mine.prize) ? (
                  <>
                    <p>刮开副券即可揭晓结果。</p>
                    <button className={activity.register} onClick={scratch}>
                      返回刮奖
                    </button>
                  </>
                ) : (
                  <>
                    {(!example || logged) && (
                      <p className={styles.result}>
                        {mine.prize ? '恭喜中奖' : mine.state === 'ACTIVE' ? '本场未中奖' : '本场未参加'}
                      </p>
                    )}
                    {mine.prize && <strong>{mine.prize} × 1</strong>}
                    <button className={activity.register} onClick={() => showRoster(!roster)}>
                      {winners ? '查看抽奖详情' : '查看名单'}
                    </button>
                  </>
                )}
              </>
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
  const sealed = useSealedTicket(props.example);
  if (props.example)
    return (
      <Dialog
        key={String(sealed)}
        {...props}
        view={sealed ? 'sealed' : props.view}
        row={props.example}
        now={Date.parse(props.example.serverNow)}
      />
    );
  return <MemberDialog {...props} />;
}

function MemberDialog(props: Props) {
  const { data, error, now } = useLotteryDetail(props.id);
  const { session } = useAuthSession();
  if (error || !data || data.id !== props.id)
    return (
      <PaperModal open onCancel={props.close} title="抽奖详情" footer={null}>
        {error ? <p role="alert">{error}</p> : <p role="status">正在加载抽奖…</p>}
      </PaperModal>
    );
  const identity = [
    session?.expiresAt,
    session?.user?.adminRole,
    data.canModerate,
    data.revision !== undefined
  ].join(':');
  return <Dialog key={identity} {...props} row={data} now={now} />;
}

function Dialog(props: Props & { row: LotteryView; now: number }) {
  const { id, example, view, row, now, busy, change, close, removed } = props;
  const { session } = useAuthSession();
  const { access } = usePreviewAccount();
  const { dialog } = usePreviewIdentity();
  const [request, ask] = useState<{ by: string; action: Confirmation }>();
  const confirm = request?.action;
  const setConfirm = (action?: Confirmation) => ask(action && { by: access.accountId, action });
  const [target, setTarget] = useState<number>();
  const [locked, setLocked] = useState(false);
  const [reason, setReason] = useState('');
  const canCancel = row.isCreator && row.state === 'OPEN' && Date.parse(row.drawAt) > now;
  const canModerate =
    session?.user?.adminRole === 'SUPER_ADMIN' && row.canModerate && row.revision !== undefined;
  const items = [
    ...(canCancel ? [{ key: 'cancel', label: '取消抽奖', danger: true }] : []),
    ...((example ? access.superAdmin : canModerate)
      ? [{ key: 'moderate', label: '违规删除', danger: true }]
      : [])
  ];
  const allowed =
    confirm === 'leave' ? row.mine.state === 'ACTIVE' : items.some((item) => item.key === confirm);
  if (request && example && (request.by !== access.accountId || !allowed)) back();
  const secondary = !!confirm || target !== undefined || !!dialog;
  const disabled = busy || locked;
  const leaving = confirm === 'leave';
  const moderate = confirm === 'moderate';
  const titles = {
    leave: row.mode === 'AUTO' ? '退出抽奖' : '取消报名',
    cancel: '取消本场抽奖',
    moderate: '违规删除示例抽奖'
  };
  async function act(action: LotteryAction) {
    if (disabled) return;
    if (await change(action)) close();
  }
  function back() {
    setReason('');
    setConfirm(undefined);
  }
  return (
    <>
      <PaperModal
        open
        title={row.title}
        width={860}
        onCancel={close}
        footer={null}
        keyboard={!secondary && !busy}
        mask={{ closable: !secondary && !busy }}
        focusable={{ trap: !secondary }}
        wrapProps={{ inert: secondary }}
        closable={{ disabled: busy }}
        className={home.previewDialog + ' ' + daily.detailDialog + ' ' + ticket.palette + ' ' + styles.dialog}
        classNames={{ close: icons.close, header: home.visuallyHidden }}
        styles={{
          container: {
            background: 'var(--activities-paper)',
            padding: 0,
            borderRadius: 'var(--card-radius)'
          },
          close: { insetBlockStart: 'var(--detail-control-top)', insetInlineEnd: 'var(--detail-control-end)' }
        }}
        closeIcon={<span className={icons.closeIcon} aria-hidden="true" />}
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
                onAction={(key) => {
                  if (key === 'moderate' && !example) {
                    if (canModerate) setTarget(row.revision);
                  } else setConfirm(key as Confirmation);
                }}
              />
            </ConfigProvider>
          </div>
        )}
        <TicketBody
          row={row}
          now={now}
          view={view}
          scratch={props.scratch}
          example={!!example}
          busy={disabled}
          act={() => void act('join')}
          confirmLeave={() => setConfirm('leave')}
        />
      </PaperModal>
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
              (moderate && (!access.superAdmin || !reason.trim())) ||
              (leaving && !lotteryControls(row, now).some((c) => c.action === 'leave'))
          }}
          onOk={() => {
            if (leaving || confirm === 'cancel') void act(confirm);
            else if (example && moderate && access.superAdmin && reason.trim()) removed();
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
            <p>只从本页移除「{row.title}」，刷新后恢复。不会影响公会抽奖。</p>
          )}
          {moderate && (
            <Input.TextArea
              aria-label="处理原因"
              placeholder="处理原因（示例，必填）"
              autoComplete="off"
              maxLength={1000}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          )}
        </PaperModal>
      )}
      {!example && canModerate && target !== undefined && (
        <ContentModerationDialog
          scope="lotteries"
          id={id}
          open
          revision={target}
          onClose={() => setTarget(undefined)}
          onLockedChange={setLocked}
          blocked={busy}
          onRemoved={removed}
          onStale={() => setTarget(undefined)}
        />
      )}
    </>
  );
}
