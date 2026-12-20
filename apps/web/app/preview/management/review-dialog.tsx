import { Button } from 'antd';
import Image from 'next/image';
import PreviewImage from '../preview-image';
import { useState } from 'react';
import { isMemberId } from '@artzoo/domain';
import PersonalDetail from '../my-activities/personal-detail';
import { readReview } from '../activity-penalties/score-client';
import { useScoreAction, useScoreData } from '../activity-penalties/use-score-data';
import AppealDialog from '../activity-penalties/appeal-dialog';
import { validExplanation, withinDeadline, type RecordItem } from '../activity-penalties/penalties';
import { attendanceLabels, reviewOutcome, type Review } from '../activity-penalties/reviews';
import { formatPreviewDateTime } from '../preview-format';
import { usePreviewAccount } from '../profile/preview-account';
import { Chevron, Dialog, Explanation, Tag } from './controls';
import p from '../activity-penalties/penalties.module.css';
import s from './management.module.css';

type Props = {
  id: string;
  close(): void;
  previous?: Review;
  onDecision?(approved: boolean, reviewed: Review): void;
};

export default function ReviewDialog({ id, previous, onDecision, close }: Props) {
  const { reviews, access, directory, inbox } = usePreviewAccount();
  const [showActivity, show] = useState(false);
  const [retry, edit] = useState<RecordItem>();
  const [intent, confirm] = useState<boolean>();
  const [note, change] = useState('');
  const allowed = onDecision ? access.admin : access.signed;
  const query = useScoreData(allowed && isMemberId(id) ? 'scores/review?id=' + id : null, readReview, false);
  const action = useScoreAction();
  const review = query.data;
  if (!allowed || !review || (!onDecision && review.member !== access.accountId)) {
    return (
      <Dialog title="申诉详情" close={close}>
        {query.loading ? (
          <p role="status">正在读取申诉…</p>
        ) : query.error && query.code !== 'NOT_FOUND' ? (
          <p role="alert">
            {query.error} <Button onClick={query.refresh}>重试</Button>
          </p>
        ) : (
          <p role="status">当前无法查看这条申诉。</p>
        )}
      </Dialog>
    );
  }
  const { record, appeal, member, points } = review;
  const applicant = onDecision ? directory.find((person) => person.id === member) : undefined;
  const { activity } = record;
  const attendance = 'seat' in record;
  const kind = attendance ? '到场申诉' : '处罚申诉';
  const approve = attendance ? '同意更正' : '撤销处罚';
  const pending = appeal.status === 'PENDING';
  const canDecide = onDecision && pending && review.canDecide && member !== access.accountId;
  const decision = canDecide ? intent : undefined;
  const next = decision ? review.next : points;
  const standing = reviews.data;
  const canRetry =
    !onDecision &&
    !attendance &&
    record.kind !== 'ABSENT' &&
    appeal.status === 'REJECTED' &&
    record.appeal?.createdAt === appeal.createdAt &&
    withinDeadline(record, inbox.now);
  if (retry)
    return (
      <AppealDialog
        selected={retry}
        standing={standing}
        onSubmitted={() => inbox.feedback.notify('success', '申诉已提交，可在「已申诉」中查看。')}
        onClose={close}
        startEditing
      />
    );
  const title =
    decision === undefined ? (
      <span className={s.line}>
        {onDecision ? kind : '申诉结果'}
        <Tag tone={appeal.status === 'APPROVED' ? 'good' : 'muted'}>{reviewOutcome(review)}</Tag>
      </span>
    ) : (
      '确认' + (decision ? approve : '驳回申诉')
    );
  function decide(value: boolean | undefined) {
    if (action.busy || query.loading) return;
    action.clear();
    change('');
    confirm(value);
    if (value !== undefined) query.refresh();
  }
  async function submit() {
    if (!review || !canDecide || decision === undefined || query.loading || !validExplanation(note)) return;
    const result = await action.run({ review, approved: decision, reason: note });
    if (result === 'ok') onDecision?.(decision, review);
    if (result === 'stale') {
      confirm(undefined);
      query.refresh();
    }
  }
  const actions = query.loading ? (
    <Button onClick={close}>关闭</Button>
  ) : decision !== undefined ? (
    <>
      <Button disabled={action.busy} onClick={() => decide(undefined)}>
        返回
      </Button>
      <Button
        type="primary"
        danger={!decision}
        loading={action.busy}
        disabled={!validExplanation(note) || action.offline}
        onClick={submit}
      >
        {title}
      </Button>
    </>
  ) : canDecide ? (
    <>
      <Button danger onClick={() => decide(false)}>
        驳回申诉
      </Button>
      <Button type="primary" onClick={() => decide(true)}>
        {approve}
      </Button>
    </>
  ) : (
    <>
      <Button onClick={close}>关闭</Button>
      {canRetry && (
        <Button type="primary" onClick={() => edit(record)}>
          再次申诉
        </Button>
      )}
    </>
  );
  if (query.loading)
    return (
      <Dialog title="复核申诉" actions={actions} close={close}>
        <p role="status">正在核对申诉、权限和点数…</p>
      </Dialog>
    );
  return (
    <>
      <Dialog title={title} actions={actions} close={close} covered={showActivity || action.busy}>
        <button
          type="button"
          className={p.snippet + ' ' + s.activity}
          disabled={action.busy}
          onClick={() => show(true)}
          aria-label={'查看原活动 · ' + activity.title}
          aria-haspopup="dialog"
        >
          {activity.artwork && <Image unoptimized width={156} height={100} src={activity.artwork} alt="" />}
          <span>
            <strong>{activity.title}</strong>
            {formatPreviewDateTime(activity.startsAt).label} 开始
          </span>
          <Chevron />
        </button>
        <dl className={p.facts}>
          {onDecision && (
            <>
              <dt>申诉人</dt>
              <dd>
                <span className={s.applicant}>
                  {applicant && <PreviewImage avatarSize={23} src={applicant.avatar} alt="" />}
                  {review.memberName}
                </span>
              </dd>
            </>
          )}
          {!pending && (
            <>
              <dt>裁决时点数</dt>
              <dd>
                {review.points} 点 → {review.next} 点
              </dd>
            </>
          )}
          {decision === undefined && (
            <>
              {attendance ? (
                <>
                  <dt>报名席位</dt>
                  <dd>席位 {record.seat}</dd>
                  <dt>申请更正</dt>
                  <dd>
                    {attendanceLabels[record.from]} → {attendanceLabels[record.requested]}
                  </dd>
                </>
              ) : (
                <>
                  <dt>记点原因</dt>
                  <dd>
                    {record.reason} · {record.points} 点
                  </dd>
                  <dt>记点时间</dt>
                  <dd>{formatPreviewDateTime(record.createdAt).label}</dd>
                </>
              )}
              <dt>提交时间</dt>
              <dd>{formatPreviewDateTime(appeal.createdAt).label}</dd>
            </>
          )}
        </dl>
        {decision === undefined ? (
          <>
            <section>
              <strong>申诉理由</strong>
              <p>{appeal.reason}</p>
            </section>
            {appeal.decidedAt && (
              <section className={s.note}>
                <strong>
                  {appeal.status === 'REJECTED' ? '已驳回申诉' : attendance ? '已同意更正' : '已撤销处罚'}
                </strong>
                <p>{appeal.decisionReason}</p>
                <small>
                  {onDecision && review.handler && review.handler + ' · '}
                  {formatPreviewDateTime(appeal.decidedAt).label}
                </small>
              </section>
            )}
            {onDecision && pending && !canDecide && (
              <p role="status">申诉人和原登记人须回避，请由其他管理员处理。</p>
            )}
            {!onDecision && standing && (
              <strong>
                当前 {standing.points} 点 · {standing.restricted ? '游戏活动受限' : '报名与发起正常'}
              </strong>
            )}
            {canRetry && <p>{formatPreviewDateTime(record.deadline).label} 前可补充新理由，再次申诉。</p>}
            {!onDecision && attendance && appeal.status === 'REJECTED' && (
              <p>如需补充理由，请在原活动的到场记录中查看是否还能申请更正。</p>
            )}
            {previous && (
              <details>
                <summary>上一次申诉</summary>
                <p>{previous.appeal.reason}</p>
                <strong>处理说明</strong>
                <p>{previous.appeal.decisionReason}</p>
              </details>
            )}
          </>
        ) : (
          <>
            <section className={s.note}>
              <strong className={s.line}>
                当前点数 {points} 点 → {next} 点{' '}
              </strong>
              <p>
                {!decision
                  ? '原记录和记点保持不变。'
                  : attendance
                    ? '到场状态将更正为「' +
                      attendanceLabels[record.requested] +
                      '」，' +
                      (record.requested === 'PRESENT' ? '撤销缺席记点。' : '按缺席记 2 点。')
                    : '撤销这次记点，保留历史记录。'}
              </p>
            </section>
            <Explanation
              label="处理说明"
              unicode
              value={note}
              change={(text) => {
                if (!action.busy) {
                  action.clear();
                  change(text);
                }
              }}
              placeholder="请填写给申诉人的处理说明"
              error={note && !validExplanation(note) ? '请填写 1 至 1000 字的有效说明。' : undefined}
            />
          </>
        )}
        {action.error && (
          <p role="alert" className={p.error}>
            {action.error}
          </p>
        )}
      </Dialog>
      {showActivity && <PersonalDetail id={activity.id} close={() => show(false)} />}
    </>
  );
}
