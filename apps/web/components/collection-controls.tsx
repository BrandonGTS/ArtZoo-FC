'use client';

import { useEffect, useEffectEvent, useState, type ReactNode } from 'react';
import { Button, Input, Tabs } from 'antd';
import type { ButtonProps } from 'antd';
import './collection-controls.css';
import styles from './collection-controls.module.css';
import { paginationViewportProps } from './pagination-viewport';

export interface CollectionTabsProps {
  tabs: { key: string; label: ReactNode; disabled?: boolean }[];
  activeKey: string;
  onTabChange(key: string): void;
  disabled?: boolean;
  className?: string;
  variant?: 'primary' | 'secondary';
}
export interface CollectionSearchProps {
  query: string;
  onQueryChange?(value: string): void;
  autoFocus?: boolean;
  onSearch(value: string): void;
  onClear(): void;
  searchLabel: string;
  placeholder: string;
  disabled?: boolean;
  maxLength?: number;
  className?: string;
  id?: string;
}
export interface CollectionFiltersProps extends CollectionTabsProps, CollectionSearchProps {}

function TabsControl({ tabs, activeKey, onTabChange, disabled = false }: CollectionTabsProps) {
  return (
    <Tabs
      className="collection-tabs"
      activeKey={activeKey}
      type="line"
      animated={{ inkBar: true, tabPane: false }}
      indicator={{ align: 'center' }}
      classNames={{
        header: 'collection-tabs-header',
        indicator: 'collection-tabs-indicator',
        body: 'collection-tabs-body'
      }}
      items={disabled ? tabs.map((tab) => ({ ...tab, disabled: true })) : tabs}
      onChange={(key) => {
        if (!disabled) onTabChange(key);
      }}
    />
  );
}
export function CollectionTabs({ className, variant = 'primary', ...props }: CollectionTabsProps) {
  return (
    <div
      className={[
        'collection-filterbar',
        variant === 'secondary' && 'collection-filterbar-secondary',
        className
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <TabsControl {...props} />
    </div>
  );
}
export function CollectionSearch({
  query,
  onQueryChange,
  autoFocus,
  onSearch,
  onClear,
  searchLabel,
  placeholder,
  disabled = false,
  maxLength = 100,
  className,
  id
}: CollectionSearchProps) {
  // Keep IME text visible without applying an unfinished search or submitting a parent form.
  const [composing, setComposing] = useState(false);
  const [draft, setDraft] = useState<{ value: string; source: string }>();
  const editing = draft && (onQueryChange ? query === draft.value : query === draft.source);
  if (draft && !editing) setDraft(undefined);

  function edit(value: string, composingNow: boolean) {
    if (!value && !composingNow) {
      setDraft(undefined);
      onClear();
      return;
    }
    setDraft({ value, source: query });
    onQueryChange?.(value);
  }
  function apply() {
    if (!editing || composing || disabled) return;
    setDraft(undefined);
    onSearch(draft.value);
  }
  const commit = useEffectEvent(apply);
  useEffect(() => {
    if (!draft || composing || disabled) return;
    const timer = window.setTimeout(() => commit(), 200);
    return () => window.clearTimeout(timer);
  }, [draft, composing, disabled]);

  return (
    <div className={['collection-search', className].filter(Boolean).join(' ')}>
      <Input.Search
        autoComplete="off"
        id={id}
        aria-label={searchLabel}
        placeholder={placeholder}
        autoFocus={autoFocus}
        value={editing ? draft.value : query}
        maxLength={maxLength}
        disabled={disabled}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={(event) => {
          setComposing(false);
          edit(event.currentTarget.value, false);
        }}
        onChange={(event) => edit(event.target.value, composing)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.stopPropagation();
          if (!event.nativeEvent.isComposing && event.nativeEvent.keyCode !== 229) event.preventDefault();
        }}
        onSearch={(_, event, info) => {
          if (event?.type === 'click' && info?.source !== 'clear') apply();
        }}
        allowClear={{
          clearIcon: (
            <span className="collection-search-clear" aria-label="清空搜索">
              ×
            </span>
          )
        }}
      />
    </div>
  );
}
export function CollectionFilters({
  tabs,
  activeKey,
  onTabChange,
  disabled = false,
  className,
  ...search
}: CollectionFiltersProps) {
  return (
    <div className={['collection-filterbar', className].filter(Boolean).join(' ')}>
      <TabsControl tabs={tabs} activeKey={activeKey} onTabChange={onTabChange} disabled={disabled} />
      <CollectionSearch {...search} disabled={disabled} />
    </div>
  );
}

/** Pure shared pagination arrow; callers own positioning and navigation behavior. */
export function PageArrowButton({
  direction,
  label = direction === 'previous' ? '上一页' : '下一页',
  ...props
}: Pick<ButtonProps, 'aria-disabled' | 'disabled' | 'onClick'> & {
  direction: 'previous' | 'next';
  label?: string;
}) {
  return (
    <Button
      type="text"
      aria-label={label}
      {...props}
      icon={
        <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path
            d={direction === 'previous' ? 'm14 5-7 7 7 7' : 'm10 5 7 7-7 7'}
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      }
    />
  );
}

type PageNavigationProps = {
  page: number;
  loading?: boolean;
  onPageChange(page: number): void;
  label?: string;
};
function PageNavigation({
  page,
  totalPages,
  hasMore,
  loading = false,
  onPageChange,
  label = '列表分页'
}: PageNavigationProps & { totalPages?: number; hasMore: boolean }) {
  return (
    <nav
      className="collection-page-navigation"
      aria-label={label}
      {...paginationViewportProps(page, loading, label)}
    >
      <PageArrowButton
        direction="previous"
        disabled={loading || page <= 1}
        onClick={() => onPageChange(page - 1)}
      />
      <span aria-live="polite" aria-atomic="true">
        {totalPages === undefined ? page : `${page} / ${totalPages}`}
      </span>
      <PageArrowButton
        direction="next"
        disabled={loading || !hasMore}
        onClick={() => onPageChange(page + 1)}
      />
    </nav>
  );
}
type ListPaginationProps = PageNavigationProps & {
  totalPages: number;
  numbered?: boolean;
  getScrollContainer?: (navigation: HTMLElement) => HTMLElement | null;
};

const MAX_VISIBLE_PAGES = 10;

function NumberedListPagination({
  page,
  totalPages,
  loading = false,
  onPageChange,
  label = '列表分页',
  getScrollContainer
}: ListPaginationProps) {
  const [windowStart, setWindowStart] = useState(1);
  const visibleCount = Math.min(totalPages, MAX_VISIBLE_PAGES);
  const lastStart = totalPages - visibleCount + 1;
  const firstPage = Math.max(page - visibleCount + 1, Math.min(windowStart, page, lastStart));
  const pageNumbers = Array.from({ length: visibleCount }, (_, index) => firstPage + index);

  function selectPage(next: number) {
    if (loading || next === page || next < 1 || next > totalPages) return;

    setWindowStart(Math.max(next - visibleCount + 1, Math.min(firstPage, next)));
    onPageChange(next);
  }

  return (
    <nav
      className={styles.numberedPagination}
      aria-label={label}
      {...paginationViewportProps(page, loading, label, getScrollContainer)}
    >
      <PageArrowButton
        direction="previous"
        aria-disabled={loading || page <= 1}
        onClick={() => selectPage(page - 1)}
      />
      {pageNumbers.map((number) => (
        <button
          key={number}
          type="button"
          aria-current={page === number ? 'page' : undefined}
          aria-disabled={loading || undefined}
          aria-label={`第 ${number} 页`}
          onClick={() => selectPage(number)}
        >
          {number}
        </button>
      ))}
      <PageArrowButton
        direction="next"
        aria-disabled={loading || page >= totalPages}
        onClick={() => selectPage(page + 1)}
      />
      <span className={styles.pageStatus} role="status">
        {`第 ${page} 页，共 ${totalPages} 页`}
      </span>
    </nav>
  );
}

export function ListPagination({
  page,
  totalPages,
  numbered,
  getScrollContainer,
  ...props
}: ListPaginationProps) {
  if (totalPages <= 1) return null;

  return numbered ? (
    <NumberedListPagination
      {...props}
      page={page}
      totalPages={totalPages}
      getScrollContainer={getScrollContainer}
    />
  ) : (
    <PageNavigation {...props} page={page} totalPages={totalPages} hasMore={page < totalPages} />
  );
}
/** Unknown-total resources retain their existing hasMore contract; do not invent a total. */
export function CursorPagination({ page, hasMore, ...props }: PageNavigationProps & { hasMore: boolean }) {
  return page <= 1 && !hasMore ? null : <PageNavigation {...props} page={page} hasMore={hasMore} />;
}
