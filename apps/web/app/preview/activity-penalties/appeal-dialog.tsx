import { Input } from 'antd';
import Image from 'next/image';
import { useId, useLayoutEffect, useRef, useState, useEffect } from 'react';
import PaperModal from '../../../components/ui/paper-modal';
import { formatPreviewDateTime } from '../preview-format';
import { profileDialog } from '../profile/profile-dialog';
import { useScoreAction } from './use-score-data';
import { reasonError, withinDeadline, type RecordItem, type Standing } from './penalties';
import s from './penalties.module.css';

function Rules({ standing }: { standing?: Standing }) {
  return (
    <>
      {standing && (
        <section>
          <strong>当前 {standing.points} 点</strong>
          <p>
            累计记点 {standing.total} 点，已冲销 {standing.revoked} 点。正常完成 {standing.completed}{' '}
            场，每场最多减 1 点，最低为 0 点。受限期间自然减少 {standing.adjustment} 点。
          </p>
          {standing.restrictedSince && (
            <p>自 {formatPreviewDateTime(standing.restrictedSince).label} 起受限。</p>
          )}
          {standing.nextDecayAt && (
            <p>下次减点时间为 {formatPreviewDateTime(standing.nextDecayAt).label}。</p>
          )}
          {standing.releaseAt && (
            <p>按当前点数，预计 {formatPreviewDateTime(standing.releaseAt).label} 解除限制。</p>
          )}
        </section>
      )}
      <section>
        <strong>什么情况会记点？</strong>
        <p>
          单次游戏活动开场前不足 2 小时退出记 1 点，改期前已报名者免罚。发起人开场前不足 4 小时取消记 2
          点，报名已截止、未满员且未决定继续举行时免罚。未到场记 2 点。线下和长期活动不记点。
        </p>
      </section>
      <section>
        <strong>什么时候会受限？</strong>
        <p>累计达到 3 点后，暂停报名和发起新的游戏活动。已报名的活动仍可参加，线下活动不受影响。</p>
      </section>
      <section>
        <strong>怎样减点？</strong>
        <p>正常完成符合条件的游戏单次活动可减 1 点。受限期间每满 7 天减 1 点，降到 3 点以下解除限制。</p>
      </section>
      <section>
        <strong>如何申诉？</strong>
        <p>
          临近退出和临近取消可在记点后 7 天内申诉。到场结果有误，请在活动结束且已有登记后 7
          天内，从活动详情的「到场记录」申请更正。两类申请被驳回后，均可在原期限内补充新理由再提一次。
        </p>
      </section>
    </>
  );
}

function Details({ item, editing }: { item: RecordItem; editing: boolean }) {
  const { activity, appeal } = item;
  return (
    <>
      <div className={s.snippet}>
        {activity.artwork && <Image unoptimized width={156} height={100} src={activity.artwork} alt="" />}
        <div>
          <strong>{activity.title}</strong>
          {formatPreviewDateTime(activity.startsAt).label} 开始
        </div>
      </div>
      <dl className={s.facts}>
        <dt>记点原因</dt>
        <dd>{item.reason}</dd>
        <dt>记点时间</dt>
        <dd>{formatPreviewDateTime(item.createdAt).label}</dd>
        <dt>处罚点数</dt>
        <dd>
          {item.points} 点{item.revoked && '（已撤销）'}
        </dd>
        <dt>申诉截止</dt>
        <dd>{formatPreviewDateTime(item.deadline).label}</dd>
        {appeal && (
          <>
            <dt>提交时间</dt>
            <dd>{formatPreviewDateTime(appeal.createdAt).label}</dd>
          </>
        )}
        {!editing && (
          <>
            <dt>处理状态</dt>
            <dd data-status={appeal?.status}>
              {item.revoked
                ? '已撤销'
                : appeal?.status === 'REJECTED'
                  ? '已驳回'
                  : appeal?.status === 'PENDING'
                    ? '申诉中'
                    : item.canAppeal
                      ? '可申诉'
                      : '已过期'}
            </dd>
          </>
        )}
      </dl>
      {appeal && (
        <section>
          <strong>{editing ? '上次申诉理由' : '申诉理由'}</strong>
          <p>{appeal.reason}</p>
        </section>
      )}
      {!editing && appeal?.decisionReason && (
        <section>
          <strong>处理意见</strong>
          <p>{appeal.decisionReason}</p>
        </section>
      )}
      {appeal?.status === 'PENDING' && <p>管理员正在处理，请等待申诉结果。</p>}
      {!appeal && !item.revoked && !item.canAppeal && <p>已超过 7 天申诉期限。</p>}
    </>
  );
}

export default function AppealDialog({
  selected,
  startEditing,
  standing,
  onClose,
  onSubmitted
}: {
  selected: RecordItem | 'rules';
  startEditing?: boolean;
  standing?: Standing;
  onClose(): void;
  onSubmitted?(): void;
}) {
  const item = selected === 'rules' ? null : selected;
  const [editing, edit] = useState(Boolean(item?.canAppeal && (!item.appeal || startEditing)));
  const [reason, change] = useState('');
  const action = useScoreAction();
  const [stale, block] = useState(false);
  const [blurred, blur] = useState(false);
  const [expired, expire] = useState(false);
  const id = useId();
  useEffect(() => {
    if (!item?.canAppeal) return;
    const timer = window.setTimeout(() => expire(true), Math.max(0, Date.parse(item.deadline) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [item]);
  const allowed = item?.canAppeal && item.kind !== 'ABSENT' && !stale && !expired;
  const [open, show] = useState(true);
  const error = item && editing && reasonError(item, reason);
  const field = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (editing) field.current?.scrollIntoView({ block: 'nearest' });
  }, [editing, error]);
  const title = !item
    ? '记点规则'
    : editing
      ? item.appeal
        ? '再次申诉'
        : '发起申诉'
      : item.appeal
        ? '申诉详情'
        : '处罚记录';
  async function confirm() {
    if (action.busy) return;
    if (!item || !allowed) {
      show(false);
      return;
    }
    if (!withinDeadline(item, Date.now())) {
      expire(true);
      return;
    }
    if (!editing) {
      edit(true);
      return;
    }
    if (error) return;
    const result = await action.run({ item, reason });
    if (result === 'stale') block(true);
    if (result === 'ok') {
      onSubmitted?.();
      show(false);
    }
  }
  return (
    <PaperModal
      {...profileDialog}
      open={open}
      width={488}
      title={title}
      confirmLoading={action.busy}
      keyboard={!action.busy}
      mask={{ closable: !action.busy }}
      onCancel={() => {
        if (!action.busy) show(false);
      }}
      afterClose={onClose}
      onOk={confirm}
      okText={!item ? '知道了' : !allowed ? '关闭' : editing ? '提交申诉' : '再次申诉'}
      okButtonProps={{
        disabled: Boolean(allowed && editing && (error || action.offline)),
        type: item && !allowed ? 'default' : 'primary'
      }}
      cancelText="取消"
      cancelButtonProps={{ hidden: !allowed, disabled: action.busy }}
    >
      <div className={s.body} data-pause-page-wheel>
        {item ? <Details item={item} editing={editing} /> : <Rules standing={standing} />}
        {editing && item && (
          <section ref={field}>
            <label htmlFor={id}>
              <strong>申诉理由</strong>
              <span>{Array.from(reason.trim()).length} / 1000</span>
            </label>
            <Input.TextArea
              id={id}
              autoComplete="off"
              disabled={!allowed || action.busy}
              onBlur={() => blur(true)}
              status={(reason || blurred) && error ? 'error' : undefined}
              aria-invalid={Boolean((reason || blurred) && error)}
              aria-describedby={(reason || blurred) && error ? id + '-error' : undefined}
              autoFocus
              required
              rows={4}
              value={reason}
              placeholder={item.appeal ? '请补充与上次不同的理由' : '请说明当时的情况，方便管理员核实'}
              onChange={(e) => {
                if (!stale) action.clear();
                change(e.target.value);
              }}
            />
            {(reason || blurred) && error && (
              <p id={id + '-error'} className={s.error} role="alert">
                {error}
              </p>
            )}
          </section>
        )}
        {expired && <p role="status">申诉期限已到，无法再提交。</p>}
        {item && action.error && (
          <p role="alert" className={s.error}>
            {action.error}
          </p>
        )}
      </div>
    </PaperModal>
  );
}
