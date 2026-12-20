import { Input } from 'antd';
import Image from 'next/image';
import { useLayoutEffect, useRef, useState } from 'react';
import PaperModal from '../../../components/ui/paper-modal';
import { formatPreviewDateTime } from '../preview-format';
import { profileDialog } from '../profile/profile-dialog';
import { reasonError, type RecordItem, type Standing } from './penalties';
import s from './penalties.module.css';

function Rules({ points, total, revoked, completed, adjustment }: Standing) {
  return (
    <>
      {total > 0 && (
        <section>
          <strong>当前 {points} 点</strong>
          <p>
            共记 {total} 点，{revoked > 0 && '申诉撤销 ' + revoked + ' 点，'}正常完成活动减 {completed} 点。
            {!!adjustment && (
              <>
                到场更正{adjustment > 0 ? '增加' : '撤销'} {Math.abs(adjustment)} 点。
              </>
            )}
          </p>
        </section>
      )}
      <section>
        <strong>什么情况会记点？</strong>
        <p>
          游戏单次活动开始前不足 2 小时退出，记 1 点。不足 4 小时取消，发起人通常记 2 点。未到场记 2
          点。线下活动和长期活动不计点。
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
          临近退出和临近取消可在记点后 7
          天内申诉。被驳回后，可在期限内补充新理由再次申诉。到场结果有误，请在活动结束后打开活动详情，在「到场记录」中申请更正。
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
          {item.points} 点{appeal?.status === 'APPROVED' && '（已撤销）'}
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
            <dd data-status={appeal?.status}>{item.status}</dd>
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
      {!appeal && !item.canAppeal && <p>已超过 7 天申诉期限。</p>}
    </>
  );
}

export default function AppealDialog({
  selected,
  startEditing,
  standing,
  onClose,
  onSubmit
}: {
  selected: RecordItem | 'rules';
  startEditing?: boolean;
  standing: Standing;
  onClose(): void;
  onSubmit(item: RecordItem, reason: string): boolean;
}) {
  const item = selected === 'rules' ? null : selected;
  const [editing, edit] = useState(Boolean(item?.canAppeal && (!item.appeal || startEditing)));
  const [reason, change] = useState('');
  const [failed, setFailed] = useState(false);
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
  function confirm() {
    if (item?.canAppeal && !editing) {
      edit(true);
      return;
    }
    if (error) return;
    if (editing && item && !onSubmit(item, reason)) {
      setFailed(true);
      return;
    }
    show(false);
  }
  return (
    <PaperModal
      {...profileDialog}
      open={open}
      width={488}
      title={title}
      onCancel={() => show(false)}
      afterClose={onClose}
      onOk={confirm}
      okText={!item ? '知道了' : editing ? '提交申诉' : item.canAppeal ? '再次申诉' : '关闭'}
      okButtonProps={{ disabled: Boolean(error), type: item && !item.canAppeal ? 'default' : 'primary' }}
      cancelText="取消"
      cancelButtonProps={{ hidden: !item?.canAppeal }}
    >
      <div className={s.body} data-pause-page-wheel>
        {item ? <Details item={item} editing={editing} /> : <Rules {...standing} />}
        {editing && item && (
          <section ref={field}>
            <label htmlFor="appeal-reason">
              <strong>申诉理由</strong>
              <span>{reason.length} / 1000</span>
            </label>
            <Input.TextArea
              id="appeal-reason"
              status={reason && error ? 'error' : undefined}
              aria-describedby={reason && error ? 'appeal-error' : undefined}
              autoFocus
              required
              maxLength={1000}
              rows={4}
              value={reason}
              placeholder={item.appeal ? '请补充与上次不同的理由' : '请说明当时的情况，方便管理员核实'}
              onChange={(e) => {
                setFailed(false);
                change(e.target.value);
              }}
            />
            {failed && (
              <p role="alert" className={s.error}>
                申诉未提交，请稍后重试。
              </p>
            )}
            {reason && error && (
              <p id="appeal-error" className={s.error} role="alert">
                {error}
              </p>
            )}
          </section>
        )}
      </div>
    </PaperModal>
  );
}
