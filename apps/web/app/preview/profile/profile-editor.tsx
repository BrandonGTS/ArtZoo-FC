import { useOffline, offlineDraft } from '../use-offline';
import { useId, useRef, useLayoutEffect, useState } from 'react';
import { Input } from 'antd';
import ServerPicker from './server-picker';
import { AccountError, validateMemberProfile } from '@artzoo/domain';
import { JobPicker } from '../../../components/members/job-picker';
import PaperModal from '../../../components/ui/paper-modal';
import { usePreviewAccount } from './preview-account';
import { errorDetail } from '../client';
import { profileDialog } from './profile-dialog';
import AvatarPicker from './avatar-picker';
import s from './profile-editor.module.css';

export default function ProfileEditor({ close }: { close(): void }) {
  const { person, setPerson } = usePreviewAccount();
  const [draft, change] = useState(person);
  const [busy, preparing] = useState(false);
  const [saving, setSaving] = useState(false);
  const avatarChanged = draft.avatar !== person.avatar;
  const [open, setOpen] = useState(true);
  const form = useRef<HTMLDivElement>(null);
  const offline = useOffline();
  const errorId = useId();
  const [error, fail] = useState<{ field: string; message: string }>();
  useLayoutEffect(() => {
    if (!error) return;
    const input = form.current?.querySelector<HTMLElement>('[aria-invalid="true"]');
    input?.focus({ preventScroll: true });
    input?.closest('[data-field]')?.scrollIntoView({ block: 'center' });
  }, [error]);
  function invalid(field: string) {
    return error?.field === field ? { 'aria-invalid': true, 'aria-describedby': errorId } : {};
  }
  function feedback(field: string) {
    return error?.field === field ? (
      <span className={s.error} role="alert" id={errorId}>
        {error.message}
      </span>
    ) : null;
  }
  async function save() {
    if (busy || saving || offline || avatarChanged) return;
    fail(undefined);
    setSaving(true);
    try {
      const { displayName, bio } = validateMemberProfile({
        displayName: draft.name,
        gameRegion: draft.location[0],
        gameServer: draft.location[1],
        bio: draft.bio,
        commonJobs: draft.jobs,
        preferredPlaystyles: [],
        revision: 0
      });
      await setPerson({ ...draft, name: displayName, bio });
      setOpen(false);
    } catch (e) {
      const field = e instanceof AccountError && e.fieldErrors ? Object.keys(e.fieldErrors)[0] : undefined;
      fail({
        field: field ?? 'form',
        message: e instanceof AccountError ? e.message : errorDetail(e).message
      });
    } finally {
      setSaving(false);
    }
  }
  return (
    <PaperModal
      {...profileDialog}
      open={open}
      afterClose={close}
      width={880}
      title="编辑资料"
      onCancel={() => {
        if (!saving) setOpen(false);
      }}
      confirmLoading={saving}
      cancelButtonProps={{ disabled: saving }}
      onOk={save}
      cancelText="取消"
      okText="保存"
      okButtonProps={{ disabled: offline || busy || saving || avatarChanged || !draft.name.trim() }}
    >
      {offline && (
        <p className={s.error} role="status">
          {offlineDraft}
        </p>
      )}
      {feedback('form')}
      {avatarChanged && (
        <p role="status">
          头像暂时无法上传。恢复原头像后可保存其他资料。
          <button type="button" onClick={() => change({ ...draft, avatar: person.avatar })}>
            恢复原头像
          </button>
        </p>
      )}
      <div ref={form} className={s.form} data-pause-page-wheel inert={saving}>
        <div className={s.identity}>
          <AvatarPicker
            src={draft.avatar}
            busy={busy}
            preparing={preparing}
            onChange={(avatar) => change((prev) => ({ ...prev, avatar }))}
          />
          <div className={s.fields}>
            <label className={s.field} data-field>
              游戏昵称
              <Input
                value={draft.name}
                autoComplete="off"
                placeholder="请输入游戏昵称"
                aria-label="游戏昵称"
                {...invalid('displayName')}
                count={{
                  strategy: (value) => Array.from(value).length,
                  max: 30,
                  exceedFormatter: (value) => Array.from(value).slice(0, 30).join('')
                }}
                onChange={(e) => {
                  fail(undefined);
                  change({ ...draft, name: e.target.value });
                }}
              />
              {feedback('displayName')}
            </label>
            <div className={s.field} data-field>
              <label htmlFor="profile-location">大区 / 服务器</label>
              <ServerPicker
                id="profile-location"
                {...invalid('gameLocation')}
                placement="topLeft"
                value={draft.location}
                onChange={(location) => {
                  fail(undefined);
                  change({ ...draft, location });
                }}
              />
              {feedback('gameLocation')}
            </div>
          </div>
        </div>
        <div className={s.field} data-field>
          <label htmlFor="profile-bio">个人简介</label>
          <div className={s.bio}>
            <Input.TextArea
              id="profile-bio"
              {...invalid('bio')}
              value={draft.bio}
              autoComplete="off"
              placeholder="向大家介绍一下自己"
              autoSize={{ minRows: 2, maxRows: 5 }}
              onChange={(e) => {
                fail(undefined);
                change({ ...draft, bio: e.target.value });
              }}
            />
            <span>{Array.from(draft.bio).length} 字</span>
          </div>
          {feedback('bio')}
        </div>
        <section className={s.jobs} aria-label="擅长的职业">
          <div className={s.heading}>
            <h3>擅长的职业</h3>
            <span aria-live="polite">已选 {draft.jobs.length} 个</span>
          </div>
          <JobPicker value={draft.jobs} onChange={(jobs) => change({ ...draft, jobs })} />
        </section>
      </div>
    </PaperModal>
  );
}
