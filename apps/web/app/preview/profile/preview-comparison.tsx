'use client';
import type { AdminRole, Membership } from '@artzoo/domain';
import { usePathname, useSearchParams } from 'next/navigation';
import { useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useHydrated } from '../../../components/account/use-hydrated';
import { getPreviewPage, managementPath } from '../preview-pages';
import home from '../home/home-preview.module.css';
import styles from './preview-comparison.module.css';

// Keep the optional comparison controls outside Astra's viewport and modal stack.
export function PreviewComparison({ children }: { children: ReactNode }) {
  const path = usePathname();
  const page = getPreviewPage(path);
  const params = useSearchParams();
  const ready = useHydrated();
  if (params.get('access') !== '1' || (!page && path !== managementPath)) return children;
  return (
    <div className={home.previewDialog + ' ' + styles.preview}>
      <div id="preview-roles" className={styles.controls} />
      {/* The frame mounts controls into the host. Its portal must wait for this slot to hydrate. */}
      {ready && (
        <iframe
          id="preview-site"
          title="Astra 网站预览"
          data-management={page ? undefined : ''}
          src={page ? page.href + '?as=visitor' : managementPath + '?as=management'}
        />
      )}
    </div>
  );
}

const views = [
  [null, '访客'],
  ['FRIEND', '其他亲友'],
  ['MEMBER', '正式成员']
] as const;
export function PreviewRoles({
  membership,
  duty,
  children,
  change
}: {
  membership: Membership | null;
  duty: AdminRole;
  children?: ReactNode;
  change(next: Membership | null, role: AdminRole): void;
}) {
  const frame = useHydrated() && window.frameElement;
  const slot = frame && frame.id === 'preview-site' && frame.ownerDocument.getElementById('preview-roles');
  useLayoutEffect(() => {
    if (!slot) return;
    const clear = () => slot.replaceChildren();
    window.addEventListener('pagehide', clear);
    return () => window.removeEventListener('pagehide', clear);
  }, [slot]);
  if (!slot) return null;
  if (children) return createPortal(children, slot);
  const choose = (value: Membership | null) => {
    if (membership !== value) change(value, duty);
  };
  return createPortal(
    <>
      <div role="group" aria-label="切换预览身份">
        <span>预览身份</span>
        {views.map(([value, label]) => (
          <button key={label} aria-pressed={membership === value} onClick={() => choose(value)}>
            {label}
          </button>
        ))}
      </div>
      {membership && (
        <label>
          管理职责
          <select value={duty} onChange={(e) => change(membership, e.target.value as AdminRole)}>
            <option value="NONE">普通账号</option>
            <option value="ADMIN">管理员</option>
            <option value="SUPER_ADMIN">超级管理员</option>
          </select>
        </label>
      )}
    </>,
    slot
  );
}
