'use client';

import { useId, useState } from 'react';
import Image from 'next/image';
import { Button, ConfigProvider, DatePicker, Form, Input, InputNumber, Select, Upload } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs, { type Dayjs } from 'dayjs';
import {
  beijingMonth,
  earliestMonthlyDrawAt,
  monthlyLotteryWindow,
  prizeCount,
  toBeijingPicker,
  type LotteryInput
} from '@artzoo/domain';
import { beijingPickerTimestamp } from '../../../components/beijing-picker';
import { offlineDraft, useOffline } from '../use-offline';
import { usePreviewAccount } from '../profile/preview-account';
import { usePreviewIdentity } from '../profile/preview-identity';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import { displayPrizeImage } from './ticket-state';
import PaperModal from '../../../components/ui/paper-modal';
import { readPreviewImage } from '../preview-cover-input';
import home from '../home/home-preview.module.css';
import controls from '../preview-icon-controls.module.css';
import activity from '../activities/create-activity-dialog.module.css';
import detail from '../activities/activity-detail-dialog.module.css';
import { Stamps, TicketFace } from './ticket';
import ticket from './tickets.module.css';
import styles from './create-lottery-dialog.module.css';

type Values = Omit<LotteryInput, 'idempotencyKey' | 'drawAt' | 'month'> & { month?: Dayjs; drawDate?: Dayjs };
const initial: Values = {
  title: '',
  kind: 'ORDINARY',
  mode: 'MANUAL',
  audience: 'MEMBER',
  minDays: null,
  prizes: [{ name: '', quantity: 1 }]
};

function useDraft() {
  const [form] = Form.useForm<Values>();
  const values = Form.useWatch([], form) ?? initial;
  const [calendarNow] = useState(() => new Date());
  const [removePrize, setRemovePrize] = useState<number | null>(null);
  const [reading, setReading] = useState(false);
  const prizes = values.prizes?.length ? values.prizes : initial.prizes;
  return {
    form,
    values,
    prizes,
    winners: prizeCount(prizes.map((p) => ({ ...p, quantity: p.quantity || 0 }))),
    monthly: values.kind === 'MONTHLY',
    monthMax: values.month ? monthlyLotteryWindow(values.month.format('YYYY-MM'), calendarNow).maxDays : 31,
    calendarNow,
    removePrize,
    setRemovePrize,
    locked: reading,
    setReading
  };
}
type Publication = ReturnType<typeof useDraft>;

type Kind = LotteryInput['kind'];
const kinds = [
  {
    value: 'ORDINARY',
    label: '普通抽奖',
    icon: 'M3 5h18v5a2 2 0 0 0 0 4v5H3v-5a2 2 0 0 0 0-4zM15 5v2m0 4v2m0 4v2'
  },
  {
    value: 'MONTHLY',
    label: '签到抽奖',
    icon: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18M9 15l2 2 4-4'
  }
] as const;
const pickerPopup = {
  classNames: { popup: { root: 'activity-publisher-date-popup' } },
  popupAlign: {
    offset: [0, 0],
    overflow: { adjustX: true, adjustY: true, shiftX: true, shiftY: true }
  }
};

function KindPicker({
  value,
  onChange,
  disabled
}: {
  value?: Kind;
  onChange?(kind: Kind): void;
  disabled: boolean;
}) {
  const name = useId();
  return (
    <fieldset className={activity.choices} disabled={disabled}>
      <legend>抽奖类型</legend>
      <div className={activity.kindOptions + ' ' + styles.kinds}>
        {kinds.map((kind) => (
          <label key={kind.value}>
            <input
              name={name}
              type="radio"
              value={kind.value}
              checked={value === kind.value}
              onChange={() => onChange?.(kind.value)}
            />
            <span>
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d={kind.icon} />
              </svg>
              {kind.label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Settings({ model }: { model: Publication }) {
  const { values, monthly, monthMax, calendarNow, locked, form } = model;
  const month = values.month?.format('YYYY-MM');
  const days = values.minDays;
  const earliest =
    monthly && month && days && days > 0 && days <= monthMax
      ? earliestMonthlyDrawAt(month, days, calendarNow)
      : null;
  const earliestText = earliest && toBeijingPicker(earliest).replace('T', ' ');
  const today = dayjs(toBeijingPicker(calendarNow));
  return (
    <section className={activity.section}>
      <Form.Item name="kind" noStyle>
        <KindPicker
          disabled={locked}
          onChange={(kind) => form.setFieldValue('mode', kind === 'MONTHLY' ? 'AUTO' : 'MANUAL')}
        />
      </Form.Item>
      <Form.Item name="mode" hidden>
        <Input />
      </Form.Item>
      <Form.Item
        name="title"
        label="抽奖标题"
        rules={[{ required: true, whitespace: true, message: '请填写抽奖标题' }]}
      >
        <Input autoComplete="off" maxLength={80} showCount placeholder="给这场抽奖起个名字" />
      </Form.Item>
      {monthly && (
        <>
          <div className={activity.fields}>
            <Form.Item
              name="month"
              label="签到月份"
              rules={[
                { required: true, message: '请选择签到月份' },
                {
                  validator: (_, v?: Dayjs) =>
                    !v || v.format('YYYY-MM') >= beijingMonth(new Date())
                      ? Promise.resolve()
                      : Promise.reject(new Error('请选择本月或之后的月份'))
                }
              ]}
            >
              <DatePicker
                picker="month"
                format="YYYY年MM月"
                placeholder="选择月份"
                minDate={today.startOf('month')}
                maxDate={dayjs('2100-12-31')}
                {...pickerPopup}
              />
            </Form.Item>
            <Form.Item
              name="minDays"
              label="累计签到天数"
              dependencies={['month']}
              rules={[
                { required: true, message: '请填写签到天数' },
                { type: 'number', min: 1, max: monthMax, message: '可设置 1 至 ' + monthMax + ' 天' }
              ]}
            >
              <InputNumber
                precision={0}
                min={1}
                max={Math.max(1, monthMax)}
                placeholder={month ? '最多 ' + monthMax + ' 天' : '填写天数'}
                suffix="天"
              />
            </Form.Item>
          </div>
          <p className={activity.caption} role="status">
            {earliestText
              ? '最早可于 ' + earliestText + ' 开奖（北京时间）'
              : '签到达标的成员会自动参加抽奖。'}
          </p>
        </>
      )}
      <div className={activity.fields}>
        <Form.Item name="audience" label="参与范围">
          <Select
            options={[
              { value: 'MEMBER', label: '仅正式成员' },
              { value: 'MEMBER_FRIEND', label: '正式成员与朋友' }
            ]}
          />
        </Form.Item>
        <Form.Item
          name="drawDate"
          label="开奖时间（北京时间）"
          dependencies={['kind', 'month', 'minDays']}
          rules={[
            { required: true, message: '请选择开奖日期和时间' },
            {
              validator: (_, v?: Dayjs) => {
                if (!v) return Promise.resolve();
                const time = beijingPickerTimestamp(v.format('YYYY-MM-DDTHH:mm') + ':00');
                if (time <= calendarNow.getTime()) return Promise.reject(new Error('请选择未来的开奖时间'));
                if (earliest && time < earliest.getTime())
                  return Promise.reject(new Error('开奖不得早于 ' + earliestText));
                return Promise.resolve();
              }
            }
          ]}
        >
          <DatePicker
            format="YYYY-MM-DD HH:mm"
            showTime={{ format: 'HH:mm', defaultOpenValue: today.hour(20).minute(0) }}
            minDate={earliest ? dayjs(toBeijingPicker(earliest)) : today.startOf('day')}
            placeholder="选择日期和时间"
            {...pickerPopup}
          />
        </Form.Item>
      </div>
    </section>
  );
}

// Keep the selected file in the open form until a media service is available.
function PrizeImage({
  value,
  onChange,
  model
}: {
  value?: string;
  onChange?(value: string): void;
  model: Publication;
}) {
  const { notify, contextHolder } = useFeedbackMessage();
  return (
    <>
      {contextHolder}
      <Upload.Dragger
        accept="image/png,image/jpeg,image/gif,image/webp,image/avif,image/bmp,image/tiff"
        multiple={false}
        disabled={model.locked}
        showUploadList={false}
        beforeUpload={async (file, files) => {
          if (files.length !== 1 || !file.size || file.size > 30 * 1024 * 1024) {
            if (file === files[0]) notify('error', '每项请选择一张不超过 30 MiB 的图片。');
            return Upload.LIST_IGNORE;
          }
          model.setReading(true);
          try {
            const url = await readPreviewImage(file);
            if (displayPrizeImage(url)) onChange?.(url);
            else notify('error', '请选择支持的图片格式。');
          } catch {
            notify('error', '无法读取图片，请换一张图片重试。');
          } finally {
            model.setReading(false);
          }
          return Upload.LIST_IGNORE;
        }}
      >
        <span className={home.visuallyHidden}>选择奖品图片（可选）</span>
        {value ? (
          <Image unoptimized src={value} width={64} height={64} alt="" />
        ) : (
          <span aria-hidden="true">＋</span>
        )}
      </Upload.Dragger>
    </>
  );
}

function Prizes({ model }: { model: Publication }) {
  const { form, prizes, locked, removePrize, setRemovePrize, winners } = model;
  return (
    <section className={activity.section}>
      <div className={activity.sectionHeading}>
        <h3>奖品清单</h3>
        <span>最多 20 项，合计上限 1,000 份</span>
      </div>
      <Form.List name="prizes">
        {(fields, { add, remove }) => (
          <>
            {fields.map(({ name, key }) => (
              <div key={key} className={styles.prizeRow}>
                <div className={styles.upload}>
                  <Form.Item name={[name, 'imageUrl']} noStyle>
                    <PrizeImage model={model} />
                  </Form.Item>
                  {prizes[name]?.imageUrl && (
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => form.setFieldValue(['prizes', name, 'imageUrl'], undefined)}
                      aria-label={'清除奖品图片' + (name + 1)}
                    >
                      ×
                    </button>
                  )}
                </div>
                <Form.Item
                  name={[name, 'name']}
                  label="奖品名称"
                  rules={[{ required: true, whitespace: true, message: '请填写奖品名称' }]}
                >
                  <Input autoComplete="off" placeholder="填写奖品名称" maxLength={80} />
                </Form.Item>
                <Form.Item
                  name={[name, 'quantity']}
                  label="份数"
                  rules={[{ required: true, message: '请填写份数' }]}
                >
                  <InputNumber precision={0} min={1} max={1000} />
                </Form.Item>
                {fields.length > 1 && (
                  <Button
                    type="text"
                    danger
                    className={styles.remove}
                    aria-label={'移除奖品' + (name + 1)}
                    onClick={() => setRemovePrize(name)}
                  >
                    移除
                  </Button>
                )}
              </div>
            ))}
            {winners > 1000 && (
              <p role="alert" className={styles.error}>
                请将奖品总份数调整到 1,000 份以内。
              </p>
            )}
            <div className={styles.add}>
              <button
                type="button"
                className={activity.addAgenda}
                onClick={() => add({ name: '', quantity: 1 })}
                disabled={locked || fields.length >= 20}
              >
                ＋ 添加奖品
              </button>
              <span className={activity.caption}>图片选填，每项限 1 张</span>
            </div>
            <PaperModal
              open={removePrize !== null}
              title="移除奖品"
              width={400}
              zIndex={1100}
              onCancel={() => setRemovePrize(null)}
              onOk={() => {
                if (removePrize !== null && !locked) {
                  remove(removePrize);
                  setRemovePrize(null);
                }
              }}
              okText="确认移除"
              cancelText="返回"
              okButtonProps={{ danger: true, disabled: locked }}
            >
              <p>
                确认移除
                {removePrize !== null && prizes[removePrize]?.name
                  ? '「' + prizes[removePrize]?.name + '」'
                  : '这项奖品'}
                ？
              </p>
            </PaperModal>
          </>
        )}
      </Form.List>
    </section>
  );
}

function Preview({ model }: { model: Publication }) {
  const offline = useOffline();
  const { values, monthly, prizes, winners } = model;
  const date = values.drawDate;
  const target = monthly ? values.minDays : null;
  return (
    <aside className={activity.preview + ' ' + styles.preview} aria-label="抽奖券预览">
      <h3>抽奖券预览</h3>
      <article className={ticket.ticket} data-kind={values.kind}>
        <TicketFace
          title={values.title?.trim() || '抽奖标题'}
          creator="你"
          prizes={prizes.map((p) => ({
            ...p,
            name: p.name?.trim() || '奖品名称',
            quantity: p.quantity || 0
          }))}
          monthly={monthly}
        >
          {target && target > 0 ? <Stamps target={Math.min(31, target)} count={0} /> : null}
        </TicketFace>
        <div className={ticket.end}>
          <time>
            {date ? (
              <>
                <strong>{date.format('M.DD')}</strong>
                {date.format('HH:mm')} 开奖
              </>
            ) : (
              <>
                <strong>待定</strong>开奖时间
              </>
            )}
          </time>
          <span className={ticket.tear}>{monthly ? '签到参加' : '撕票参加'}</span>
        </div>
      </article>
      <dl className={styles.facts}>
        <div>
          <dt>参与方式</dt>
          <dd>{monthly ? (target ? '签到满 ' + target + ' 天自动参加' : '达标自动参加') : '主动报名'}</dd>
        </div>
        <div>
          <dt>参与范围</dt>
          <dd>{values.audience === 'MEMBER_FRIEND' ? '正式成员与朋友' : '仅正式成员'}</dd>
        </div>
        <div>
          <dt>奖品合计</dt>
          <dd>
            {prizes.length} 项 · {winners} 份
          </dd>
        </div>
      </dl>
      {offline && (
        <p role="status" className={styles.error}>
          {offlineDraft}
        </p>
      )}
      <button type="submit" disabled className={detail.register + ' ' + activity.publish}>
        发布抽奖
      </button>
      <p className={activity.caption}>抽奖暂时无法发布，关闭后不会保存草稿。</p>
    </aside>
  );
}

export default function CreateLotteryDialog({ close }: { close(): void }) {
  const { access } = usePreviewAccount();
  const { loginFor, dialog } = usePreviewIdentity();
  const secondary = !!dialog;
  if (!access.canCreateLottery)
    return (
      <PaperModal
        open
        title="发起抽奖"
        onCancel={close}
        footer={null}
        keyboard={!secondary}
        mask={{ closable: !secondary }}
        focusable={{ trap: !secondary }}
        wrapProps={{ inert: secondary }}
      >
        {access.signed ? (
          <p role="alert">仅正式成员和管理员可以发起抽奖。</p>
        ) : (
          <>
            <p>请先登录后再发起抽奖。</p>
            <Button type="primary" onClick={() => loginFor('发起抽奖')}>
              登录后继续
            </Button>
          </>
        )}
      </PaperModal>
    );
  return <DraftDialog close={close} />;
}

function DraftDialog({ close }: { close(): void }) {
  const model = useDraft();
  const { removePrize, form, locked } = model;
  const secondary = removePrize !== null;
  return (
    <ConfigProvider locale={zhCN}>
      <PaperModal
        open
        width={1120}
        title="发起抽奖"
        closable={false}
        onCancel={close}
        footer={null}
        keyboard={!secondary}
        mask={{ closable: !secondary }}
        focusable={{ trap: !secondary }}
        wrapProps={{ inert: secondary }}
        className={[home.previewDialog, activity.modal, styles.modal, ticket.palette].join(' ')}
        classNames={{
          container: activity.frame + ' ' + home.previewScrollbar + ' ' + styles.frame,
          header: home.visuallyHidden,
          mask: activity.mask
        }}
      >
        <div className={activity.toolbar + ' ' + styles.toolbar}>
          <h2>发起抽奖</h2>
          <button
            type="button"
            className={controls.close + ' ' + activity.close}
            aria-label="关闭发起抽奖"
            onClick={close}
          >
            <span aria-hidden="true" className={controls.closeIcon} />
          </button>
        </div>
        <Form
          layout="vertical"
          autoComplete="off"
          requiredMark={false}
          form={form}
          initialValues={initial}
          disabled={locked}
          scrollToFirstError={{ focus: true, block: 'center' }}
          className={activity.grid + ' ' + styles.grid}
        >
          <div className={activity.formContent}>
            <Settings model={model} />
            <Prizes model={model} />
          </div>
          <Preview model={model} />
        </Form>
      </PaperModal>
    </ConfigProvider>
  );
}
