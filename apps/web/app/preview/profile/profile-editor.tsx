import { useId, useRef, useLayoutEffect, useState } from 'react';
import { Cascader, Input } from 'antd';
import { AccountError, GAME_SERVER_REGIONS, validateMemberProfile } from '@artzoo/domain';
import { JobPicker } from '../../../components/members/job-picker';
import PaperModal from '../../../components/ui/paper-modal';
import { usePreviewAccount } from './preview-account';
import home from '../home/home-preview.module.css';
import { profileDialog } from './profile-dialog';
import AvatarPicker from './avatar-picker';
import s from './profile-editor.module.css';

const regions = GAME_SERVER_REGIONS.map(({ region, servers }) => ({
  value: region,
  label: region,
  children: servers.map((server) => ({ value: server, label: server }))
}));

export default function ProfileEditor({ close }: { close(): void }) {
  const { person, setPerson } = usePreviewAccount();
  const [draft, change] = useState(person);
  const [busy, preparing] = useState(false);
  const [open, setOpen] = useState(true);
  const form = useRef<HTMLDivElement>(null);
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
  function save() {
    if (busy) return;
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
      setPerson({ ...draft, name: displayName, bio });
      setOpen(false);
    } catch (e) {
      const field = e instanceof AccountError && e.fieldErrors ? Object.keys(e.fieldErrors)[0] : undefined;
      fail({ field: field ?? 'displayName', message: e instanceof Error ? e.message : '请检查个人资料' });
    }
  }
  return (
    <PaperModal
      {...profileDialog}
      open={open}
      afterClose={close}
      width={880}
      title="编辑资料"
      onCancel={() => setOpen(false)}
      onOk={save}
      cancelText="取消"
      okText="保存"
      okButtonProps={{ disabled: busy || !draft.name.trim() }}
    >
      <div ref={form} className={s.form} data-pause-page-wheel>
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
              <Cascader
                id="profile-location"
                {...invalid('gameLocation')}
                placement="topLeft"
                popupMatchSelectWidth
                styles={{ popup: { root: { minWidth: 'min(21rem, 100vw - 3rem)' } } }}
                classNames={{ popup: { root: [home.previewDialog, s.serverMenu].join(' ') } }}
                options={regions}
                value={draft.location}
                allowClear={false}
                displayRender={(labels) => labels.join(' · ')}
                showSearch={{
                  filter: (text, path) => path.some((option) => String(option.label).includes(text.trim())),
                  render: (_, path) => path.map((o) => o.label).join(' · ')
                }}
                notFoundContent="未找到匹配的服务器"
                onChange={(values) => {
                  fail(undefined);
                  change({ ...draft, location: values.map(String) });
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
