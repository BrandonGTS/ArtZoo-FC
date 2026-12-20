'use client';

import { Button, Select } from 'antd';
import { useState } from 'react';
import PaperModal from '../../../components/ui/paper-modal';
import { useActivityRead } from './activity-client';
import type { ActivityTemplateRecord } from './activity-submit';
import home from '../home/home-preview.module.css';

export const templateActions = { use: '使用模板', overwrite: '覆盖模板', remove: '删除模板' };
export type TemplateAction = keyof typeof templateActions;

export function ActivityTemplateDialog({
  action,
  busy,
  message,
  disconnected,
  onConfirm,
  onClose
}: {
  action: TemplateAction;
  busy: boolean;
  message: string;
  disconnected: boolean;
  onConfirm(item: ActivityTemplateRecord): void;
  onClose(): void;
}) {
  const { data, error, loading, refresh } = useActivityRead<{ items: ActivityTemplateRecord[] }>(
    'activities/templates',
    0
  );
  const [choice, choose] = useState<ActivityTemplateRecord>();
  const [confirm, setConfirm] = useState(false);
  const list = data?.items ?? [];
  if (!choice && list[0]) choose(list[0]);
  const current = choice ? list.find((row) => row.id === choice.id) : list[0];
  const stale = choice && !loading && !error && current?.version !== choice.version;
  const remove = action === 'remove';
  const title = templateActions[action];
  const ask = action !== 'use' && !confirm;

  function submit() {
    if (!current || busy || loading || stale || error || disconnected) return;
    if (ask) {
      choose(current);
      setConfirm(true);
    } else onConfirm(current);
  }
  return (
    <PaperModal
      open
      title={confirm ? '确认' + title : title}
      className={home.previewDialog}
      closable={!busy}
      keyboard={!busy}
      mask={{ closable: !busy }}
      onCancel={onClose}
      onOk={submit}
      cancelText="取消"
      okText={ask ? '下一步' : confirm ? '确认' + (remove ? '删除' : '覆盖') : title}
      okButtonProps={{
        disabled: !current || !!stale || !!error || loading || disconnected,
        danger: remove && confirm
      }}
      cancelButtonProps={{ disabled: busy }}
      confirmLoading={busy}
    >
      {loading && !data ? (
        <p role="status">正在读取活动模板…</p>
      ) : error ? (
        <p role="alert">
          {error} <Button onClick={refresh}>重试</Button>
        </p>
      ) : stale ? (
        <p role="alert">
          这份模板已更新或删除。
          <Button
            onClick={() => {
              choose(undefined);
              setConfirm(false);
            }}
          >
            重新选择
          </Button>
        </p>
      ) : !list.length ? (
        <p role="status">请先保存活动模板。</p>
      ) : confirm ? (
        <p>
          {remove ? '删除' : '用当前草稿覆盖'}「{current?.template.title}」后无法恢复。已发布的活动不受影响。
        </p>
      ) : (
        <>
          <Select<string>
            aria-label="选择活动模板"
            value={current?.id}
            style={{ width: '100%' }}
            options={list.map(({ id, template }, index) => ({
              value: id,
              label:
                index +
                1 +
                ' · ' +
                template.title +
                (template.mode === 'SERIES' ? ' · 长期' : '') +
                (template.time ? ' · ' + template.time : '')
            }))}
            onChange={(id) => choose(list.find((row) => row.id === id))}
          />
          {action === 'use' && <p>将替换当前草稿，保留所选日期。</p>}
        </>
      )}
      {message && <p role="alert">{message}</p>}
    </PaperModal>
  );
}
