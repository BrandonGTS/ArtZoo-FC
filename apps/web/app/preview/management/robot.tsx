import { Button, Switch } from 'antd';
import { useEffect, useState } from 'react';
import { usePanelReady } from './tab-panels';
import { sessionInvalid, useAstra } from '../client';
import { usePreviewAccount } from '../profile/preview-account';
import { Chevron, Dialog, Records, SectionIcon, usePanel } from './controls';
import { adminPath, readAdmin } from './qq-admin';
import { AdminDialog, deliveryLabel, useAdminPost, type Edit } from './qq-admin-dialog';
import s from './management.module.css';

export default function Robot() {
  const { access } = usePreviewAccount();
  const [invalid, block] = useState(false);
  useEffect(() => {
    const reset = () => block(true);
    window.addEventListener(sessionInvalid, reset);
    return () => window.removeEventListener(sessionInvalid, reset);
  }, []);
  const path = adminPath(access);
  if (!path) return null;
  if (invalid)
    return (
      <p role="alert">
        登录状态或权限已变化。<Button onClick={() => block(false)}>重新读取</Button>
      </p>
    );
  return <Board key={access.accountId} path={path} />;
}

function Board({ path }: { path: string }) {
  const query = useAstra(path, path, 30000, readAdmin);
  const { data, error, refresh, loading } = query;
  usePanelReady(!data && loading && !error);
  const panel = usePanel<Edit | { action: 'preview'; id: string }>();
  const selected = panel.selected;
  const { save, offline, problem, disabled, busy, clear } = useAdminPost(query, panel.success);
  useEffect(() => {
    const events = new AbortController();
    const resume = () => {
      if (!document.hidden && navigator.onLine) refresh();
    };
    const options = { signal: events.signal };
    window.addEventListener('focus', resume, options);
    window.addEventListener('online', resume, options);
    document.addEventListener('visibilitychange', resume, options);
    return () => events.abort();
  }, [refresh]);

  const switchedOff = data?.mode === 'off';
  const unavailable = switchedOff || disabled;
  const preview = selected?.action === 'preview' && data?.templates.find((t) => t.id === selected.id);
  function close() {
    panel.open();
  }
  function edit(item: Edit) {
    if (disabled) return;
    clear();
    panel.open(item);
  }
  return (
    <>
      {panel.contextHolder}
      <div className={s.tools}>
        <h2>群设置</h2>
        <div className={s.line}>
          <Button shape="round" disabled={loading || offline || busy} onClick={refresh}>
            刷新
          </Button>
          {data && !switchedOff && (
            <Button
              shape="round"
              type="primary"
              disabled={disabled}
              aria-haspopup="dialog"
              onClick={() => edit({ action: 'create' })}
            >
              <span aria-hidden>＋</span>登记群
            </Button>
          )}
        </div>
      </div>
      {data?.mode === 'mock' && <p role="status">本地测试模式，不会向真实 QQ 群发送消息。</p>}
      {switchedOff && <p role="status">QQ 机器人尚未启用，暂时无法登记群和调整开关。</p>}
      {offline && <p role="status">网络已断开，恢复连接后会重新读取。</p>}
      {error && (
        <p role="alert">
          无法读取群设置。
          <Button onClick={refresh} disabled={loading || offline}>
            重试
          </Button>
        </p>
      )}
      {problem && <p role="alert">{problem}</p>}
      {!data && loading && <p role="status">正在读取群设置…</p>}
      {data && (
        <>
          <Records
            label="群设置"
            items={data.groups}
            empty={<p>{switchedOff ? '群设置暂不可用。' : '尚未登记群。'}</p>}
          >
            {({ id, version, name, enabled, notify }) => (
              <div key={id} className={s.row}>
                <SectionIcon name="members" />
                <span className={s.text}>
                  <strong>{name}</strong>
                  <span>{enabled ? '群内活动消息' : '启用群后可开启群通知'}</span>
                </span>
                <label className={s.line}>
                  启用群
                  <Switch
                    aria-label={'启用群 · ' + name}
                    checked={enabled}
                    disabled={unavailable}
                    aria-haspopup="dialog"
                    onChange={(value) => edit({ action: 'toggle', id, version, enabled: value })}
                  />
                </label>
                <label className={s.line}>
                  群通知
                  <Switch
                    aria-label={'群通知 · ' + name}
                    checked={notify}
                    disabled={unavailable || !enabled}
                    onChange={(value) =>
                      void save(
                        { action: 'notify', id, version, enabled: value },
                        value ? '群通知已开启' : '群通知已关闭'
                      )
                    }
                  />
                </label>
              </div>
            )}
          </Records>
          <div className={s.tools}>
            <h2>通知模板</h2>
            <small>仅供预览</small>
          </div>
          <Records label="通知模板" items={data.templates} empty={<p>暂无可预览的通知模板。</p>}>
            {(item) => (
              <button
                className={s.row}
                type="button"
                aria-haspopup="dialog"
                key={item.id}
                disabled={busy}
                onClick={() => panel.open({ action: 'preview', id: item.id })}
              >
                <SectionIcon name={item.name.includes('提醒') ? 'clock' : 'calendar'} />
                <span className={s.text}>
                  <strong>{item.name}</strong>
                  <span>{item.hint}</span>
                </span>
                <Chevron />
              </button>
            )}
          </Records>
          <div className={s.tools}>
            <h2>待核实的投递</h2>
          </div>
          <Records label="待核实的投递" items={data.unknown} empty={<p>暂无需要核实的投递。</p>}>
            {(item) => (
              <button
                className={s.row}
                type="button"
                aria-haspopup="dialog"
                key={item.id}
                disabled={disabled}
                onClick={() => edit({ action: 'resolve', id: item.id, fence: item.fence })}
              >
                <SectionIcon name="clock" />
                <span className={s.text}>
                  <strong>{deliveryLabel(item, data)}</strong>
                  <span className={s.clamp}>{item.summary}</span>
                </span>
                <span>核实</span>
                <Chevron />
              </button>
            )}
          </Records>
        </>
      )}
      {selected &&
        (selected.action === 'preview' ? (
          <Dialog title={preview ? preview.name : '通知模板'} close={close}>
            {preview ? (
              <>
                <section>
                  <strong>通知模板</strong>
                  <p>{preview.pattern}</p>
                </section>
                <section className={s.note}>
                  <strong>群消息预览</strong>
                  <p>{preview.example}</p>
                </section>
              </>
            ) : (
              <p role="status">
                模板暂不可用。
                <Button disabled={loading || offline} onClick={refresh}>
                  重试
                </Button>
              </p>
            )}
          </Dialog>
        ) : (
          <AdminDialog
            edit={selected}
            query={query}
            close={close}
            done={(message) => {
              close();
              panel.success(message);
            }}
          />
        ))}
    </>
  );
}
