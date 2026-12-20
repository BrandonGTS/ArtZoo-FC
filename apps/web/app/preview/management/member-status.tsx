import { Button } from 'antd';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { errorDetail, useAstra } from '../client';
import { usePreviewAccount } from '../profile/preview-account';
import { useOffline, offlineDraft } from '../use-offline';
import { Dialog, Explanation } from './controls';
import { memberReasonError, type ManagedMember } from './members';
import {
  impactPath,
  memberStatusWriter,
  nextImpactChange,
  validPreview,
  type ImpactPreview
} from './member-lifecycle';
import { MemberImpactDetails } from './member-impact';
import p from '../activity-penalties/penalties.module.css';
import s from './management.module.css';

type Props = {
  member: ManagedMember;
  identity: ReactNode;
  draft: boolean;
  back(): void;
  reload(): void;
  saved(): void;
};

export default function MemberStatus({ member, identity, draft, back, reload, saved }: Props) {
  const { access } = usePreviewAccount();
  const path = impactPath(access, member);
  const offline = useOffline();
  const scope = access.accountId + ':' + member.id + ':' + member.version;
  const { data, error, code, refresh, loading } = useAstra<ImpactPreview>(path, scope);
  const [write] = useState(() => memberStatusWriter(access.accountId, member));
  const [confirmed, check] = useState<ImpactPreview>();
  const [reason, change] = useState('');
  const [failure, fail] = useState('');
  const [busy, mark] = useState(false);
  const active = useRef<AbortController>(undefined);
  const alert = useRef<HTMLParagraphElement>(null);
  const submissionError = useRef(false);
  const verb = member.disabled ? '恢复' : '停用';
  const problem = memberReasonError(reason)?.replace('调整', verb);
  const current = useMemo(
    () => (!loading && !error && validPreview(member, data) ? data : undefined),
    [member, data, loading, error]
  );
  const stale =
    code === 'NOT_FOUND' ||
    (data &&
      !loading &&
      (data.id !== member.id || data.version !== member.version || data.disabled !== member.disabled));
  const consent = !!current && current === confirmed;
  const blocked = busy || offline || !!problem || !consent;

  function reread(message = '') {
    check(undefined);
    fail(message);
    refresh();
  }

  useLayoutEffect(() => {
    if (failure && submissionError.current) {
      submissionError.current = false;
      alert.current?.focus();
    }
  }, [failure]);

  useEffect(() => {
    if (!path) return;
    const events = new AbortController();
    const options = { signal: events.signal };
    const resume = () => {
      if (document.visibilityState !== 'visible' || active.current) return;
      check(undefined);
      refresh();
    };
    window.addEventListener('focus', resume, options);
    window.addEventListener('online', resume, options);
    document.addEventListener('visibilitychange', resume, options);
    return () => {
      events.abort();
      active.current?.abort();
    };
  }, [path, refresh]);

  useEffect(() => {
    if (!current) return;
    const now = Date.now();
    const at = nextImpactChange(current, now);
    if (!at || at - now > 2147483647) return;
    const timer = window.setTimeout(() => {
      if (active.current) return;
      check(undefined);
      fail('活动时间已变化，请重新核对影响。');
      refresh();
    }, at - now);
    return () => window.clearTimeout(timer);
  }, [current, refresh]);

  async function submit() {
    if (!current || blocked || active.current) return;
    const request = new AbortController();
    active.current = request;
    mark(true);
    fail('');
    try {
      await write(access, current, confirmed, reason);
      if (!request.signal.aborted) saved();
    } catch (error) {
      if (request.signal.aborted) return;
      submissionError.current = true;
      const detail = errorDetail(error);
      if (detail.code === 'CONFLICT' || detail.code === 'NOT_FOUND') {
        reread('账号或活动信息已变化，请核对最新影响并重新确认。');
      } else fail(detail.message);
    } finally {
      if (!request.signal.aborted) mark(false);
      active.current = undefined;
    }
  }
  if (!path) return null;
  return (
    <Dialog
      title={verb + '账号？'}
      close={back}
      covered={busy}
      actions={
        <>
          <Button disabled={busy} onClick={back}>
            返回成员信息
          </Button>
          {stale ? (
            <Button type="primary" onClick={reload}>
              刷新成员信息
            </Button>
          ) : (
            <Button
              type="primary"
              danger={!member.disabled}
              loading={busy}
              disabled={blocked}
              onClick={submit}
            >
              确认{verb}
            </Button>
          )}
        </>
      }
    >
      {identity}
      {draft && <p>本次只变更账号状态，不保存未提交的身份和职责调整。</p>}
      {offline && <p role="status">{offlineDraft}</p>}
      {failure && (
        <p role="alert" className={p.error} ref={alert} tabIndex={-1}>
          {failure}
        </p>
      )}
      {loading ? (
        <p role="status">正在核对{verb}影响…</p>
      ) : stale ? (
        <p role="alert">账号状态或版本已变化，请刷新成员信息后重新选择。</p>
      ) : !current ? (
        <p role="alert" className={p.error}>
          {error || '暂时无法核实影响清单。'}{' '}
          <Button disabled={offline} onClick={() => reread()}>
            重试
          </Button>
        </p>
      ) : (
        <>
          <MemberImpactDetails impact={current} />
          <Button type="link" size="small" disabled={busy || offline} onClick={() => reread()}>
            重新读取影响
          </Button>
        </>
      )}
      <div inert={busy || !!stale}>
        <Explanation
          label={verb + '原因'}
          unicode
          placeholder={'请填写' + verb + '原因'}
          value={reason}
          change={(value) => {
            change(value);
            if (current) fail('');
          }}
          error={reason ? problem : undefined}
        />
        <label className={s.confirmStatus}>
          <input
            type="checkbox"
            checked={consent}
            disabled={!current || busy || offline}
            onChange={(event) => check(event.target.checked ? current : undefined)}
          />
          我已核对本次{verb}的影响
        </label>
      </div>
    </Dialog>
  );
}
