import Image from 'next/image';
import PreviewImage from '../preview-image';
import { useScoreData } from '../activity-penalties/use-score-data';
import { readReviews } from '../activity-penalties/score-client';
import { attendanceLabels, earlierRound, reviewOutcome, type Review } from '../activity-penalties/reviews';
import { formatPreviewDateTime } from '../preview-format';
import MenuIcon from '../profile/menu-icon';
import { usePreviewAccount } from '../profile/preview-account';
import { Chevron, Queue, SectionIcon, Tag, usePanel } from './controls';
import ReviewDialog from './review-dialog';
import s from './management.module.css';

export default function Appeals() {
  const { access, directory: people } = usePreviewAccount();
  const query = useScoreData(access.admin ? 'scores/reviews?scope=admin' : null, readReviews);
  const { selected, open, success, contextHolder } = usePanel<Review>();
  const applicant = (r: Review) => people.find((p) => p.id === r.member);
  if (!access.admin) return null;
  return (
    <>
      {contextHolder}
      {!query.data ? (
        <div role={query.error ? 'alert' : 'status'}>
          {query.error || '正在读取申诉…'}
          {query.error && (
            <button type="button" onClick={query.refresh}>
              重试
            </button>
          )}
        </div>
      ) : (
        <Queue items={query.data} kind="申诉" done={(r) => r.appeal.status !== 'PENDING'}>
          {(r) => {
            const { record, appeal } = r;
            const { activity } = record;
            const person = applicant(r);
            const attendance = 'seat' in record;
            const canDecide = r.canDecide && r.member !== access.accountId;
            const done = appeal.status !== 'PENDING';
            return (
              <button
                type="button"
                key={r.id}
                className={s.row + ' ' + s.case}
                aria-haspopup="dialog"
                onClick={() => open(r)}
              >
                {activity.artwork ? (
                  <Image
                    className={s.art}
                    unoptimized
                    loading="eager"
                    src={activity.artwork}
                    width={248}
                    height={160}
                    alt=""
                  />
                ) : (
                  <SectionIcon name="calendar" />
                )}
                <span className={s.text}>
                  <span className={s.line}>
                    <strong>{activity.title}</strong>
                    <Tag tone={attendance ? 'good' : 'alert'}>{attendance ? '到场申诉' : '处罚申诉'}</Tag>
                  </span>
                  <span className={s.line}>
                    <span className={s.applicant}>
                      {person && <PreviewImage avatarSize={23} src={person.avatar} alt="" />}
                      {r.memberName}
                    </span>
                    {attendance ? (
                      <span>
                        {attendanceLabels[record.from]} → {attendanceLabels[record.requested]}
                      </span>
                    ) : (
                      <span>
                        <span className={s.full}>{record.description}</span>
                        <span className={s.short}>{record.reason}</span> ·{' '}
                        {appeal.status === 'APPROVED' ? '原记' : '记'} {record.points} 点
                      </span>
                    )}
                  </span>
                  <small className={s.line}>
                    <MenuIcon name="clock" />
                    {formatPreviewDateTime(appeal.decidedAt ?? appeal.createdAt).label}
                    {done ? ' 处理' : ' 提交'}
                  </small>
                </span>
                {done ? (
                  <span className={s.line}>
                    {reviewOutcome(r)}
                    <Chevron />
                  </span>
                ) : (
                  <span className={canDecide ? s.primary : s.line}>
                    {canDecide ? '处理申诉' : '查看申诉'}
                  </span>
                )}
              </button>
            );
          }}
        </Queue>
      )}
      {selected && !query.blocked && (
        <ReviewDialog
          id={selected.id}
          key={access.accountId + ':' + selected.id}
          previous={earlierRound(query.data, selected)}
          close={() => open(undefined)}
          onDecision={(approved, current) => {
            open(undefined);
            success(
              (approved ? ('seat' in current.record ? '已更正到场记录' : '已撤销处罚') : '已驳回申诉') +
                '，已通知' +
                current.memberName
            );
          }}
        />
      )}
    </>
  );
}
