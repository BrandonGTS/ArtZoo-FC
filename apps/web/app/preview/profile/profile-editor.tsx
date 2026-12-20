import { useProfileEdit } from './use-profile-edit';
import { useId, useRef, useLayoutEffect, useState } from 'react';
import { Input } from 'antd';
import ServerPicker from './server-picker';
import { JobPicker } from '../../../components/members/job-picker';
import PaperModal from '../../../components/ui/paper-modal';
import { profileDialog } from './profile-dialog';
import AvatarPicker, { type AvatarChoice } from './avatar-picker';
import s from './profile-editor.module.css';

export default function ProfileEditor({ close }: { close(): void }) {
  const edit = useProfileEdit(close);
  const { initial, error, clearError } = edit;
  const [draft, change] = useState(initial);
  const [avatar, setAvatar] = useState<AvatarChoice>();
  const [busy, preparing] = useState(false);
  const form = useRef<HTMLDivElement>(null);
  const errorId = useId();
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
  return (
    <PaperModal
      {...profileDialog}
      {...edit.dialog}
      width={880}
      title="编辑资料"
      onOk={() => !busy && edit.save(draft, avatar?.upload)}
      okButtonProps={{ disabled: edit.blocked || busy || !draft.name.trim() }}
    >
      {edit.notice}
      {avatar && (
        <button
          disabled={edit.busy || busy}
          type="button"
          onClick={() => {
            clearError();
            setAvatar(undefined);
          }}
        >
          恢复原头像
        </button>
      )}
      <div ref={form} className={s.form} data-pause-page-wheel inert={edit.busy}>
        <div className={s.identity}>
          <AvatarPicker
            owner={initial.id}
            src={avatar?.preview ?? initial.avatar}
            busy={busy}
            preparing={preparing}
            onChange={(next) => {
              clearError();
              setAvatar(next);
            }}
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
                  clearError();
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
                  clearError();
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
                clearError();
                change({ ...draft, bio: e.target.value });
              }}
            />
            <span>{Array.from(draft.bio.trim()).length} / 1000 字</span>
          </div>
          {feedback('bio')}
        </div>
        <section className={s.jobs} aria-label="擅长的职业">
          <div className={s.heading}>
            <h3>擅长的职业</h3>
            <span aria-live="polite">已选 {draft.jobs.length} 个</span>
          </div>
          <JobPicker
            value={draft.jobs}
            onChange={(jobs) => {
              clearError();
              change({ ...draft, jobs: [...new Set(jobs)] });
            }}
          />
        </section>
      </div>
    </PaperModal>
  );
}
