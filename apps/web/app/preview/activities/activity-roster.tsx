'use client';
import { Button } from 'antd';
import { useState } from 'react';
import { ListPagination } from '../../../components/collection-controls';
import { useActivityRead } from './activity-client';
import styles from './activity-detail-dialog.module.css';

type Page = { items: { name: string }[]; total: number; page: number; totalPages: number };

export function ActivityRoster({ id }: { id: string }) {
  const [page, change] = useState(1);
  const { data, error, loading, refresh } = useActivityRead<Page>(
    'activities/roster?id=' + encodeURIComponent(id) + '&page=' + page
  );
  if (data && !loading && data.page !== page) change(data.page);
  return (
    <section className={styles.section} aria-label="报名名单" aria-busy={loading}>
      <h3>报名名单</h3>
      {error ? (
        <p role="alert">
          {error}{' '}
          <Button onClick={refresh} disabled={loading}>
            重试
          </Button>
        </p>
      ) : !data ? (
        <p role="status">正在读取报名名单…</p>
      ) : !data.items.length ? (
        <p role="status">暂无有效报名。</p>
      ) : (
        <>
          <ol className={styles.attendanceList} role="list" start={(data.page - 1) * 20 + 1}>
            {data.items.map(({ name }, i) => (
              <li className={styles.attendanceRow} key={i}>
                <span>
                  {(data.page - 1) * 20 + i + 1} · {name}
                </span>
              </li>
            ))}
          </ol>
          <ListPagination
            label="报名名单分页"
            page={data.page}
            totalPages={data.totalPages}
            onPageChange={change}
            loading={loading}
          />
        </>
      )}
    </section>
  );
}
