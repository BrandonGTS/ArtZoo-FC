import { useState } from 'react';
import { Button } from 'antd';
import { toBeijingParts } from '@artzoo/domain';
import { ListPagination } from '../../../components/collection-controls';
import { formatPreviewDateTime } from '../preview-format';
import { usePreviewAccount } from '../profile/preview-account';
import { memberChanges, type MemberSettings } from './members';
import { useMemberHistory } from './use-management';
import { HistoricalImpact } from './member-impact';
import p from '../activity-penalties/penalties.module.css';
import s from './management.module.css';

export function Changes({ before, after }: { before: MemberSettings; after: MemberSettings }) {
  return (
    <dl className={p.facts}>
      {memberChanges(before, after).map(([label, previous, next]) => (
        <div className={s.pair} key={label}>
          <dt>{label}</dt>
          <dd>
            {previous} → {next}
          </dd>
        </div>
      ))}
    </dl>
  );
}

function HistoryList({ memberId }: { memberId: string }) {
  const { access } = usePreviewAccount();
  const { items, error, loading, refresh } = useMemberHistory(access, memberId);
  const [requested, setPage] = useState(1);
  if (!access.superAdmin) return null;
  if (loading) return <p role="status">正在加载变更记录…</p>;
  if (error)
    return (
      <p role="alert" className={p.error}>
        {error} <Button onClick={refresh}>重试</Button>
      </p>
    );
  if (!items.length) return <p role="status">暂无变更记录。</p>;
  const size = 4;
  const count = Math.ceil(items.length / size);
  const page = Math.min(count, requested);
  return (
    <>
      {items
        .slice((page - 1) * size, page * size)
        .map(({ id, actor, createdAt, before, after, reason, action }) => (
          <section key={id} className={s.setting}>
            <div className={s.field}>
              <strong>
                {actor.name} · {actor.location.join(' · ')}
              </strong>
              <time dateTime={new Date(createdAt).toISOString()}>
                {toBeijingParts(createdAt).year}年{formatPreviewDateTime(createdAt).label}
              </time>
            </div>
            <Changes before={before} after={after} />
            <p>
              {action === 'MEMBER_DISABLED' ? '停用' : action === 'MEMBER_RESTORED' ? '恢复' : '调整'}原因　
              {reason}
            </p>
            {action !== 'MEMBER_CHANGED' && <HistoricalImpact before={before} memberId={memberId} />}
          </section>
        ))}
      <ListPagination
        numbered
        label="变更记录分页"
        page={page}
        totalPages={count}
        onPageChange={setPage}
        getScrollContainer={(nav) => nav.closest<HTMLElement>('.ant-modal-body')}
      />
    </>
  );
}

export default function MemberHistory({ memberId }: { memberId: string }) {
  const [expanded, show] = useState(false);
  return (
    <details onToggle={(event) => show(event.currentTarget.open)}>
      <summary>变更记录</summary>
      {expanded && <HistoryList memberId={memberId} />}
    </details>
  );
}
