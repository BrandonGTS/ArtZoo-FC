'use client';
import type { AdminRole, Membership } from '@artzoo/domain';
import { usePathname, useSearchParams } from 'next/navigation';
import { useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useHydrated } from '../../../components/account/use-hydrated';
import { getPreviewPage } from '../preview-pages';
import home from '../home/home-preview.module.css';
import styles from './preview-comparison.module.css';

// Keep the optional comparison controls outside Astra's viewport and modal stack.
export function PreviewComparison({ children }: { children: ReactNode }) {
  const page = getPreviewPage(usePathname());
  const params = useSearchParams();
  if (params.get('access') !== '1' || !page) return children;
  return (
    <div className={home.previewDialog + ' ' + styles.preview}>
      <div id="preview-roles" className={styles.controls} />
      <iframe id="preview-site" title="Astra 网站预览" src={page.href + '?as=visitor'} />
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
  change
}: {
  membership: Membership | null;
  duty: AdminRole;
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
