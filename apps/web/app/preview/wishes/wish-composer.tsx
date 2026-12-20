'use client';

import { Button, Input, Select } from 'antd';
import { useId, useRef, useState } from 'react';
import { useOffline, offlineDraft } from '../use-offline';
import { PreviewCoverInput, readPreviewImage } from '../preview-cover-input';
import activity from '../activities/create-activity-dialog.module.css';
import styles from './wish-board.module.css';

const categories = ['坐骑收集', '高难挑战', '生产采集', '探索冒险', '成就收集', '其他心愿'];
export type WishDraft = { title: string; category: string; time: string; body: string; coverUrl: string };
export default function WishComposer({
  onCancel,
  onPublish
}: {
  onCancel(): void;
  onPublish?(draft: WishDraft): Promise<boolean>;
}) {
  const [draftVersion, setDraftVersion] = useState(0);
  const [category, setCategory] = useState('坐骑收集');
  const [cover, setCover] = useState('');
  const [error, setError] = useState('');
  const offline = useOffline();
  const [sending, setSending] = useState(false);
  const submitting = useRef(false);
  const [sendError, setSendError] = useState('');
  const [reading, setReading] = useState(false);
  const rev = useRef(0);
  const id = useId();
  return (
    <section
      className="wb-sheet wb-compose-paper"
      data-editor
      data-surface="vellum"
      role="dialog"
      aria-modal="true"
      aria-labelledby={id}
    >
      <div>
        <h2 id={id}>添加心愿单</h2>
        <form
          data-wish-form
          autoComplete="off"
          onSubmit={async (event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const data = new FormData(form);
            const get = (name: string) => String(data.get(name) ?? '').trim();
            for (const name of ['title', 'time', 'body'])
              if (!get(name)) {
                const field = form.elements.namedItem(name) as HTMLInputElement;
                field.setCustomValidity('请填写这项内容');
                field.reportValidity();
                return;
              }
            if (!onPublish || reading || offline || submitting.current) return;
            setSendError('');
            submitting.current = true;
            setSending(true);
            try {
              const published = await onPublish({
                title: get('title'),
                body: get('body'),
                time: get('time'),
                category,
                coverUrl: cover
              });
              if (!published) return setSendError('心愿还没贴上，请稍后重试。');
              setDraftVersion((version) => version + 1);
              setCategory('坐骑收集');
              setCover('');
              setError('');
            } catch {
              setSendError('未能发布，已保留内容。请重试。');
            } finally {
              submitting.current = false;
              setSending(false);
            }
          }}
          onInput={(event) => {
            const field = event.target;
            if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement)
              field.setCustomValidity('');
          }}
        >
          <div className="wb-compose-fields" key={draftVersion}>
            <div className="wb-compose-field wb-compose-wide">
              <label htmlFor={id + 'title'}>心愿名称</label>
              <Input
                id={id + 'title'}
                name="title"
                required
                maxLength={100}
                placeholder="例如 周末一起挖宝"
              />
            </div>
            <div className="wb-compose-field">
              <label htmlFor={id + 'category'}>分类</label>
              <Select
                id={id + 'category'}
                value={category}
                options={categories.map((value) => ({ value, label: value }))}
                onChange={setCategory}
              />
            </div>
            <div className="wb-compose-field">
              <label htmlFor={id + 'time'}>方便时间</label>
              <Input id={id + 'time'} name="time" required maxLength={120} placeholder="比如周六晚饭后" />
            </div>
            <div className="wb-compose-field wb-compose-wide">
              <label htmlFor={id + 'body'}>心愿说明</label>
              <Input.TextArea id={id + 'body'} name="body" rows={3} required maxLength={1000} />
            </div>
          </div>
          <div className="wb-compose-aside">
            <div className="wb-compose-field">
              <span>配图（选填）</span>
              <div className={styles.cover + ' ' + activity.cover} data-filled={Boolean(cover)}>
                {cover && (
                  <div
                    role="img"
                    aria-label="配图预览"
                    className={activity.coverImage}
                    style={{ backgroundImage: 'url("' + cover + '")' }}
                  />
                )}
                <PreviewCoverInput
                  label={reading ? '正在读取图片' : cover ? '更换图片' : '添加图片'}
                  errorId={error ? id + 'err' : undefined}
                  onChange={async (e) => {
                    const file = e.currentTarget.files?.[0];
                    e.currentTarget.value = '';
                    if (!file) return;
                    const selection = ++rev.current;
                    setReading(true);
                    setError('');
                    try {
                      const url = await readPreviewImage(file);
                      if (selection === rev.current) setCover(url);
                    } catch {
                      if (selection === rev.current) setError('无法读取图片，请重新选择');
                    } finally {
                      if (selection === rev.current) setReading(false);
                    }
                  }}
                />
              </div>
              {error && (
                <span id={id + 'err'} role="alert">
                  {error}
                </span>
              )}
              {cover && (
                <Button
                  type="text"
                  onClick={() => {
                    rev.current++;
                    setCover('');
                    setError('');
                    setReading(false);
                  }}
                >
                  移除图片
                </Button>
              )}
            </div>
            {(offline || sendError) && <p role="alert">{offline ? offlineDraft : sendError}</p>}
            {!offline && !onPublish && <p role="status">暂时无法发布，草稿仅保留在当前页面。</p>}
            <div className="wb-compose-actions">
              <Button shape="round" onClick={onCancel}>
                取消
              </Button>
              <Button
                shape="round"
                type="primary"
                htmlType="submit"
                disabled={!onPublish || offline || sending || reading}
              >
                贴上心愿板
              </Button>
            </div>
          </div>
        </form>
      </div>
    </section>
  );
}
