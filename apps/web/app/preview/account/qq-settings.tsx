import { Button, Select } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { toBeijingPicker } from '@artzoo/domain';
import { useAstra, sessionInvalid, errorDetail } from '../client';
import { useOffline } from '../use-offline';
import {
  qqPath,
  readGroups,
  livePending,
  qqWriter,
  qqProblem,
  visibleCommand,
  type Waiting,
  type Issued,
  type Binding,
  type QqOperation
} from './qq-client';
import s from './account-settings.module.css';

export function useQqGroups(viewer: string, screen: string) {
  const path = screen === 'main' || screen === 'groups' ? qqPath(viewer) : null;
  const query = useAstra(path, viewer + ':' + screen, 0, readGroups);
  const refresh = query.refresh;
  const waiting = screen === 'groups' && !!livePending(query.data);
  useEffect(() => {
    if (!path) return;
    const events = new AbortController();
    const options = { signal: events.signal };
    const resume = () => {
      if (!document.hidden && navigator.onLine) refresh();
    };
    window.addEventListener('focus', resume, options);
    window.addEventListener('online', resume, options);
    document.addEventListener('visibilitychange', resume, options);
    const timer = waiting ? window.setInterval(resume, 10000) : undefined;
    return () => {
      events.abort();
      window.clearInterval(timer);
    };
  }, [path, waiting, refresh]);
  return query;
}
type Query = ReturnType<typeof useQqGroups>;

function CopyCommand({ command, disabled }: { command: string; disabled: boolean }) {
  const [tip, report] = useState('');
  const field = useRef<HTMLInputElement>(null);
  const timeout = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timeout.current), []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
      if (!field.current) return;
      report('已复制，请仅发送到所选群。');
    } catch {
      if (!field.current) return;
      field.current.focus();
      field.current.select();
      report('无法自动复制，请手动复制选中的命令。');
    }
    window.clearTimeout(timeout.current);
    timeout.current = window.setTimeout(() => report(''), 4000);
  }
  return (
    <div>
      <div className={s.command}>
        <input
          ref={field}
          type="text"
          readOnly
          autoComplete="off"
          translate="no"
          spellCheck={false}
          aria-label="一次性绑定命令"
          value={command}
          onFocus={(e) => e.currentTarget.select()}
        />
        <Button disabled={disabled} onClick={copy}>
          复制命令
        </Button>
      </div>
      <p role="status">{tip}</p>
    </div>
  );
}

export default function QqSettings({
  query,
  viewer,
  busy,
  pending
}: {
  query: Query;
  viewer: string;
  busy: boolean;
  pending(value: boolean): void;
}) {
  const { data, error, code, loading, refresh } = query;
  const offline = useOffline();
  const [write] = useState(() => qqWriter(viewer));
  const active = useRef<AbortController>(undefined);
  const [chosen, choose] = useState<{ id: string; version: number }>();
  const [unlink, confirm] = useState<Binding>();
  const [issued, remember] = useState<Issued>();
  const [last, track] = useState<Waiting>();
  const [expired, expire] = useState<string>();
  const [message, tell] = useState('');
  const [problem, fail] = useState('');
  const [invalid, hide] = useState(false);
  const waiting = livePending(data);
  const current = waiting?.id === expired ? undefined : waiting;
  const command = visibleCommand(issued, current);
  const blocked = offline || busy || loading;

  if (issued && ((!loading && !command) || invalid)) remember(undefined);
  if (current && current.id !== last?.id && !loading && !busy) track(current);
  useEffect(() => {
    const reset = () => {
      remember(undefined);
      hide(true);
      active.current?.abort();
      pending(false);
    };
    window.addEventListener(sessionInvalid, reset);
    return () => {
      window.removeEventListener(sessionInvalid, reset);
      active.current?.abort();
    };
  }, [pending]);
  useEffect(() => {
    if (!data || !current) return;
    const timer = window.setTimeout(
      () => {
        expire(current.id);
        remember((previous) => (previous?.id === current.id ? undefined : previous));
        refresh();
      },
      Math.max(0, current.expiresAt - data.now)
    );
    return () => window.clearTimeout(timer);
  }, [data, current, refresh]);

  async function run(operation: QqOperation) {
    if (!data || blocked || active.current || invalid) return;
    const request = new AbortController();
    active.current = request;
    pending(true);
    fail('');
    tell('');
    if (operation.action !== 'unlink') remember(undefined);
    try {
      const result = await write(viewer, data, operation);
      if (request.signal.aborted) return;
      if (result) {
        remember(result);
        track({ id: result.id, groupId: result.groupId, expiresAt: result.expiresAt });
      } else if (operation.action === 'cancel') {
        tell('已取消本次绑定。');
        track(undefined);
      } else {
        tell('已解除群身份绑定。');
        confirm(undefined);
      }
    } catch (error) {
      if (request.signal.aborted) return;
      fail(qqProblem(errorDetail(error).code, operation.action === 'issue'));
    } finally {
      if (!request.signal.aborted) {
        pending(false);
        refresh();
      }
      active.current = undefined;
    }
  }
  if (invalid) return <p role="alert">登录状态已变化，请关闭设置后重新打开。</p>;
  if (!data)
    return (
      <>
        {problem && <p role="alert">{problem}</p>}
        {loading ? (
          <p role="status">正在读取群身份…</p>
        ) : (
          <p role="alert">
            {error ? qqProblem(code) : '暂时无法读取群身份。'}{' '}
            <Button disabled={offline} onClick={refresh}>
              重试
            </Button>
          </p>
        )}
      </>
    );

  const bound = data.groups.filter((group) => group.binding);
  const group = bound.find((g) => g.binding?.id === unlink?.id && g.binding?.version === unlink?.version);
  const enabled = data.mode !== 'off' ? data.groups.filter((g) => g.enabled && !g.binding) : [];
  const selected = enabled.find((g) =>
    chosen ? g.id === chosen.id && g.version === chosen.version : g.id === current?.groupId
  );
  const target = enabled.find((g) => g.id === current?.groupId);
  const complete = last && bound.find((g) => g.id === last.groupId);
  const elapsed = last && (expired === last.id || data.now >= last.expiresAt);
  return (
    <>
      {offline && <p role="status">网络已断开，联网后将重新核对进度。</p>}
      {problem && <p role="alert">{problem}</p>}
      {message && <p role="status">{message}</p>}
      {unlink && group ? (
        <>
          <strong>确认解除「{group.name}」的绑定？</strong>
          <p>解绑后不能再通过这个群的机器人报名，可在该群启用时重新绑定。</p>
          <div className={s.group}>
            <Button
              disabled={busy}
              onClick={() => {
                confirm(undefined);
                fail('');
              }}
            >
              返回
            </Button>
            <Button
              danger
              type="primary"
              loading={busy}
              disabled={blocked}
              onClick={() =>
                void run({ action: 'unlink', id: unlink.id, version: unlink.version, confirmed: true })
              }
            >
              确认解绑
            </Button>
          </div>
        </>
      ) : (
        <>
          {complete && <strong role="status">已绑定「{complete.name}」</strong>}
          {bound.map((item) => (
            <div key={item.id} className={s.group}>
              <div>
                <strong>{item.name}</strong>
                <p>{item.enabled ? '已绑定' : '已绑定 · 群已停用'}</p>
              </div>
              <Button
                danger
                disabled={blocked}
                onClick={() => {
                  confirm(item.binding);
                  tell('');
                  fail('');
                }}
              >
                解绑
              </Button>
            </div>
          ))}
          {current && target && (
            <>
              <strong>「{target.name}」的绑定进度</strong>
              {command && !offline ? (
                <CopyCommand key={current.id} command={command} disabled={blocked} />
              ) : (
                <p>{offline ? '联网后请核对进度。' : '命令只在生成后显示一次。如未复制，请重新生成。'}</p>
              )}
              <p>请仅在「{target.name}」群手动 @机器人，粘贴命令并发送。请勿转发。</p>
              <span className={s.wait} role="status">
                等待机器人确认，密钥于北京时间 {toBeijingPicker(current.expiresAt, 'second').slice(11)} 失效。
              </span>
              <div className={s.group}>
                <Button disabled={blocked} onClick={refresh}>
                  刷新进度
                </Button>
                <Button disabled={blocked} onClick={() => void run({ action: 'cancel', id: current.id })}>
                  取消本次绑定
                </Button>
              </div>
            </>
          )}
          {!loading && last && !current && !complete && !message && (
            <p role="status">{elapsed ? '密钥已过期，请重新生成。' : '原密钥已失效，请重新选择绑定群。'}</p>
          )}
          {enabled.length ? (
            <>
              <label htmlFor="qq-choice">选择目标群</label>
              <Select
                id="qq-choice"
                data-guide="group"
                placeholder="请选择 QQ 群"
                value={selected?.id}
                disabled={busy}
                options={enabled.map((g) => ({ label: g.name, value: g.id }))}
                onChange={(id) => {
                  const group = enabled.find((g) => g.id === id);
                  if (group) choose({ id: group.id, version: group.version });
                  tell('');
                  fail('');
                }}
              />
              <p>
                {current ? '重新生成会立即作废上一个密钥。' : ''}密钥仅 5 分钟内有效，15 分钟最多生成 5 次。
              </p>
              <Button
                type="primary"
                data-guide="issue"
                disabled={blocked || !selected}
                loading={busy}
                onClick={() =>
                  selected && void run({ action: 'issue', groupId: selected.id, version: selected.version })
                }
              >
                {current ? '重新生成一次性密钥' : '生成一次性密钥'}
              </Button>
            </>
          ) : (
            <p role="status">
              {data.mode === 'off'
                ? '群机器人未启用，现有绑定仍可解除。'
                : bound.length
                  ? '暂无其他可绑定的 QQ 群。'
                  : '暂无可绑定的 QQ 群。'}
            </p>
          )}
          {!current && (
            <Button disabled={blocked} onClick={refresh}>
              刷新群列表
            </Button>
          )}
        </>
      )}
    </>
  );
}
