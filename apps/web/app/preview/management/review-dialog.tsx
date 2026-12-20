import { Button } from 'antd';
import Image from 'next/image';
import PreviewImage from '../preview-image';
import { useState } from 'react';
import ActivityDetailDialog from '../activities/activity-detail-dialog';
import AppealDialog from '../activity-penalties/appeal-dialog';
import { validExplanation, type RecordItem } from '../activity-penalties/penalties';
import { attendanceLabels, reviewActivity, reviewOutcome, type Review } from '../activity-penalties/reviews';
import { formatPreviewDateTime } from '../preview-format';
import { usePreviewAccount } from '../profile/preview-account';
import { Chevron, Dialog, Explanation, Tag } from './controls';
import p from '../activity-penalties/penalties.module.css';
import s from './management.module.css';

type Props = {
  review: Review;
  close(): void;
  applicant?: { name: string; avatar: string };
  onDecision?(approve: boolean, note: string): void;
};

export default function ReviewDialog({ review, applicant, onDecision, close }: Props) {
  const { reviews, access, viewerId } = usePreviewAccount();
  const [showActivity, show] = useState(false);
  const [retry, edit] = useState<RecordItem>();
  const [decision, confirm] = useState<boolean>();
  const [note, change] = useState('');
  const { record, appeal, member } = review;
  if (onDecision ? !access.admin : member !== viewerId || !access.signed) return null;
  const { activity } = record;
  const attendance = 'seat' in record;
  const kind = attendance ? '到场申诉' : '处罚申诉';
  const approve = attendance ? '同意更正' : '撤销处罚';
  const pending = appeal.status === 'PENDING';
  const previous = reviews.history(review)[0];
  const { points, next } = reviews.points(review, decision);
  const latest = reviews.last(record.id) === review;
  const standing = reviews.standing;
  const item = standing.items.find((row) => row.id === record.id);
  const canRetry = !onDecision && latest && item?.canAppeal;
  // Keep the form mounted through its close animation after the new attempt replaces this one.
  if (retry)
    return (
      <AppealDialog
        selected={retry}
        standing={standing}
        onSubmit={reviews.submit}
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
    change('');
    confirm(value);
  }
  const actions =
    decision !== undefined ? (
      <>
        <Button onClick={() => decide(undefined)}>返回</Button>
        <Button
          type="primary"
          danger={!decision}
          disabled={!validExplanation(note)}
          onClick={() => onDecision?.(decision, note)}
        >
          {title}
        </Button>
      </>
    ) : onDecision && pending ? (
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
          <Button type="primary" onClick={() => edit(item)}>
            再次申诉
          </Button>
        )}
      </>
    );
  return (
    <>
      <Dialog title={title} actions={actions} close={close} covered={showActivity}>
        <button
          type="button"
          className={p.snippet + ' ' + s.activity}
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
          {applicant && (
            <>
              <dt>申诉人</dt>
              <dd>
                <span className={s.applicant}>
                  <PreviewImage avatarSize={23} src={applicant.avatar} alt="" />
                  {applicant.name}
                </span>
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
                  <dt>缺席记点</dt>
                  <dd>2 点</dd>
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
            {!onDecision && latest && (
              <strong>
                当前 {points} 点 · {points >= 3 ? '游戏活动受限' : '报名与发起正常'}
              </strong>
            )}
            {canRetry && <p>{formatPreviewDateTime(item.deadline).label} 前可补充新理由，再次申诉。</p>}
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
                <Tag tone={next >= 3 ? 'alert' : 'good'}>
                  {next >= 3 ? '游戏活动受限' : points >= 3 ? '解除限制' : '可正常报名'}
                </Tag>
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
              value={note}
              change={change}
              placeholder="请填写给申诉人的处理说明"
              error={note && !validExplanation(note) ? '请填写 1 至 1000 字的有效说明。' : undefined}
            />
          </>
        )}
      </Dialog>
      {showActivity && (
        <ActivityDetailDialog
          activity={onDecision ? reviewActivity(review, applicant?.name ?? '申诉人') : activity}
          openedFromNotice={() => show(false)}
        />
      )}
    </>
  );
}
