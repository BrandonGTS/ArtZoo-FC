'use client';

import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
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
import { errorDetail } from '../client';
import type { MediaProgress } from '../media-client';
import { prizeFile, type LotteryDraft, type PrizePhoto } from './lottery-create';
import { lotteryPublisher, openPublished } from './lottery-create-session';
import DiscardDraftModal from '../discard-draft-modal';
import PaperModal, { DialogCloseButton } from '../../../components/ui/paper-modal';
import DetailModal from '../detail-modal';
import home from '../home/home-preview.module.css';
import activity from '../activities/create-activity-dialog.module.css';
import detail from '../activities/activity-detail-dialog.module.css';
import { useLotteryPhone } from './use-lottery-phone';
import { Stamps, TicketFace } from './ticket';
import ticket from './tickets.module.css';
import styles from './create-lottery-dialog.module.css';

type Values = Omit<LotteryDraft, 'month' | 'drawDate'> & { month?: Dayjs; drawDate?: Dayjs };
const initial: Values = {
  title: '',
  kind: 'ORDINARY',
  audience: 'MEMBER',
  month: undefined,
  minDays: null,
  prizes: [{ name: '', quantity: 1 }]
};

const characterCount = (text: string) => Array.from(text.trim()).length;
const limit = (max: number) => ({
  validator: (_: unknown, value?: string) =>
    !value || characterCount(value) <= max
      ? Promise.resolve()
      : Promise.reject(new Error('请控制在 ' + max + ' 字以内。'))
});

function useDraft() {
  const { access } = usePreviewAccount();
  const [form] = Form.useForm<Values>();
  const values = Form.useWatch([], form) ?? initial;
  const [calendarNow, tick] = useState(() => new Date());
  const [removePrize, setRemovePrize] = useState<number | null>(null);
  const [writer] = useState(() => lotteryPublisher(access.accountId));
  const [pending, setPending] = useState(writer.pending);
  const [receiptOnly, setReceiptOnly] = useState(writer.receiptOnly);
  const [missing, setMissing] = useState(false);
  const [error, fail] = useState('');
  const [busy, mark] = useState(false);
  const [progress, report] = useState<MediaProgress>();
  const active = useRef<AbortController>(undefined);
  const mounted = useRef(false);
  const offline = useOffline();
  const prizes = values.prizes?.length ? values.prizes : initial.prizes;
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      active.current?.abort();
    };
  }, []);
  useEffect(() => {
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      const now = new Date();
      tick(now);
      timer = window.setTimeout(update, 60000 - (now.getTime() % 60000));
    };
    timer = window.setTimeout(update, 60000 - (Date.now() % 60000));
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  async function submit(fields?: Values) {
    if (!mounted.current || active.current || !access.canCreateLottery || offline || removePrize !== null)
      return;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    mark(true);
    report(undefined);
    fail('');
    setMissing(false);
    try {
      const draft = fields
        ? {
            ...fields,
            month: fields.month?.format('YYYY-MM') ?? null,
            drawDate: fields.drawDate?.format('YYYY-MM-DDTHH:mm') ?? ''
          }
        : undefined;
      const receipt = await writer.publish(access.accountId, signal, draft, report);
      if (!signal.aborted) openPublished(receipt.id);
    } catch (cause) {
      if (signal.aborted) return;
      const problem = errorDetail(cause);
      const notFound = writer.receiptOnly() && problem.code === 'NOT_FOUND';
      setMissing(notFound);
      setPending(writer.pending());
      fail(notFound ? '暂未查到上次发布，原请求可能仍在处理。' : problem.message);
      if (!writer.pending() && problem.fieldErrors) {
        const errors = problem.fieldErrors;
        const names = ['month', 'minDays', 'drawDate', 'kind', 'title', 'audience', 'claim'] as const;
        const fields = names.flatMap((name) => {
          const message = errors[name === 'drawDate' ? 'drawAt' : name];
          return message ? [{ name, errors: [message] }] : [];
        });
        form.setFields(fields);
      }
    } finally {
      if (!signal.aborted) mark(false);
      active.current = undefined;
    }
  }
  function reset() {
    if (!missing || busy || !receiptOnly) return;
    writer.forget();
    setReceiptOnly(false);
    setPending(false);
    fail('');
  }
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
    locked: busy || pending,
    busy,
    offline,
    progress,
    submit,
    error,
    reset,
    missing,
    pending,
    receiptOnly,
    clear: () => {
      if (!pending) fail('');
    }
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
  const { values, monthly, monthMax, calendarNow, locked } = model;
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
        <KindPicker disabled={locked} />
      </Form.Item>
      <Form.Item
        name="title"
        label="抽奖标题"
        rules={[{ required: true, whitespace: true, message: '请填写抽奖标题' }, limit(80)]}
      >
        <Input
          autoComplete="off"
          count={{ strategy: characterCount, max: 80, show: true }}
          placeholder="给这场抽奖起个名字"
        />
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
                    !v || v.format('YYYY-MM') >= beijingMonth(calendarNow)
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
                if (!Number.isFinite(time) || time <= calendarNow.getTime())
                  return Promise.reject(new Error('请选择未来的开奖时间'));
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

function PrizeImage({
  value,
  onChange,
  model,
  index
}: {
  value?: PrizePhoto;
  onChange?(value: PrizePhoto): void;
  model: Publication;
  index: number;
}) {
  const { notify, contextHolder } = useFeedbackMessage();
  const [failed, placeholder] = useState('');
  const url = value?.preview;
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url);
    },
    [url]
  );
  return (
    <>
      {contextHolder}
      <Upload.Dragger
        accept=".png,.jpg,.jpeg,.gif,.webp,.avif,.bmp,.tif,.tiff,.mpo"
        multiple={false}
        disabled={model.locked}
        showUploadList={false}
        beforeUpload={(file, files) => {
          if (files.length !== 1) {
            if (file === files[0]) notify('error', '每项请选择一张不超过 30 MiB 的图片。');
            return Upload.LIST_IGNORE;
          }
          try {
            if (!model.locked) onChange?.({ file: prizeFile(file), preview: URL.createObjectURL(file) });
          } catch (cause) {
            notify('error', errorDetail(cause).message);
          }
          return Upload.LIST_IGNORE;
        }}
      >
        <span className={home.visuallyHidden}>
          {(url ? '更换' : '选择') + '第 ' + index + ' 项奖品图片（可选）'}
        </span>
        {url ? (
          failed === url ? (
            <small>
              已选图片
              <br />
              暂不可预览
            </small>
          ) : (
            <Image unoptimized src={url} width={64} height={64} alt="" onError={() => placeholder(url)} />
          )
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
                  <Form.Item name={[name, 'photo']} noStyle>
                    <PrizeImage model={model} index={name + 1} />
                  </Form.Item>
                  {prizes[name]?.photo && (
                    <button
                      type="button"
                      disabled={locked}
                      onClick={() => form.setFieldValue(['prizes', name, 'photo'], undefined)}
                      aria-label={'清除奖品图片' + (name + 1)}
                    >
                      ×
                    </button>
                  )}
                </div>
                <Form.Item
                  name={[name, 'name']}
                  label="奖品名称"
                  rules={[{ required: true, whitespace: true, message: '请填写奖品名称' }, limit(80)]}
                >
                  <Input
                    autoComplete="off"
                    placeholder="填写奖品名称"
                    aria-label={'第 ' + (name + 1) + ' 项奖品名称'}
                  />
                </Form.Item>
                <Form.Item
                  name={[name, 'quantity']}
                  label="份数"
                  rules={[
                    { required: true, message: '请填写份数' },
                    { type: 'integer', min: 1, max: 1000, message: '请填 1 至 1,000 之间的整数' }
                  ]}
                >
                  <InputNumber
                    precision={0}
                    min={1}
                    max={1000}
                    aria-label={'第 ' + (name + 1) + ' 项奖品份数'}
                  />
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
              <span className={activity.caption}>图片选填，每项 1 张，最大 30 MiB</span>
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

function Publish({ model, phone = false }: { model: Publication; phone?: boolean }) {
  const { pending, busy, progress, offline, winners } = model;
  return (
    <button
      type={pending || phone ? 'button' : 'submit'}
      aria-busy={busy}
      disabled={busy || offline || winners > 1000}
      onClick={pending ? () => void model.submit() : phone ? () => model.form.submit() : undefined}
      className={detail.register + ' ' + activity.publish}
    >
      {busy
        ? pending
          ? '正在核对…'
          : progress && progress.completed < progress.count
            ? '正在上传…'
            : '正在发布…'
        : pending
          ? '核对并重试'
          : phone
            ? '确认发布'
            : '发布抽奖'}
    </button>
  );
}
function Preview({ model, phone }: { model: Publication; phone: boolean }) {
  const { values, monthly, prizes, winners, offline, pending, busy, progress, error } = model;
  const date = values.drawDate;
  const target = monthly ? values.minDays : null;
  return (
    <aside
      className={activity.preview + ' ' + styles.preview + (phone ? ' ' + ticket.grid : '')}
      aria-label="抽奖券预览"
    >
      <h3>抽奖券预览</h3>
      <article className={ticket.ticket} data-kind={values.kind}>
        <TicketFace
          title={values.title?.trim() || '抽奖标题'}
          creator="你"
          prizes={prizes.map((p) => ({
            imageUrl: p.photo?.preview,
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
        {phone && (
          <>
            {monthly && (
              <div>
                <dt>签到月份</dt>
                <dd>{values.month?.format('YYYY年MM月')}</dd>
              </div>
            )}
            <div>
              <dt>开奖时间（北京时间）</dt>
              <dd>{date?.format('YYYY-MM-DD HH:mm')}</dd>
            </div>
          </>
        )}
      </dl>
      {phone && (
        <section className={styles.review}>
          <h3>奖品清单</h3>
          {prizes.map((p, i) => (
            <div key={i}>
              {p.photo && <Image src={p.photo.preview} unoptimized alt="" width={44} height={44} />}
              <span>{p.name?.trim()}</span>
              <b>× {p.quantity}</b>
            </div>
          ))}
          {values.claim?.trim() && (
            <>
              <h3>领奖说明</h3>
              <p>{values.claim}</p>
            </>
          )}
        </section>
      )}
      {offline && (
        <p role="status" className={styles.error}>
          {offlineDraft}
        </p>
      )}
      {busy && progress && progress.completed < progress.count && (
        <label className={styles.progress} role="status">
          已上传 {progress.completed} / {progress.count} 张
          <progress value={progress.loaded} max={progress.total} />
        </label>
      )}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
      {!phone && <Publish model={model} />}
      <p className={activity.caption}>
        {pending
          ? '正在等待发布结果。重试会先查询原记录，未查到时再原样提交。'
          : '发布后不可修改，关闭后不保留草稿。'}
      </p>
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
          <p role="alert">仅正式成员可以发起抽奖。</p>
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
  return <DraftDialog key={access.accountId} close={close} />;
}

function DraftDialog({ close }: { close(): void }) {
  const model = useDraft();
  const { removePrize, form, locked, busy } = model;
  const { phone, toolbar } = useLotteryPhone(!model.receiptOnly);
  const [current, go] = useState(0);
  const step = model.pending ? 2 : current;
  const [discardOpen, setDiscardOpen] = useState(false);
  const [validating, check] = useState(false);
  const screen = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (phone && screen.current) screen.current.scrollTop = 0;
  }, [step, phone]);
  function cancel() {
    if (busy) return;
    if (phone && !model.pending && form.isFieldsTouched()) return setDiscardOpen(true);
    close();
  }
  function locateError() {
    const first = form.getFieldsError().find((field) => field.errors.length);
    if (!first) return;
    go(['prizes', 'claim'].includes(String(first.name[0])) ? 1 : 0);
    requestAnimationFrame(() => form.scrollToField(first.name, { focus: true, block: 'center' }));
  }
  async function next() {
    if (validating || locked || step >= 2) return;
    check(true);
    try {
      if (step === 0)
        await form.validateFields([
          'title',
          'kind',
          'audience',
          'drawDate',
          ...(model.monthly ? ['month', 'minDays'] : [])
        ]);
      else {
        await form.validateFields(['prizes', 'claim'], { recursive: true });
        if (model.winners > 1000) return;
      }
      go(step + 1);
    } catch {
      locateError();
    } finally {
      check(false);
    }
  }
  if (model.receiptOnly)
    return (
      <PaperModal
        open
        title="核对上次发布"
        closable={!busy}
        keyboard={!busy}
        mask={{ closable: false }}
        onCancel={close}
        footer={
          <>
            <Button disabled={busy} onClick={close}>
              返回列表
            </Button>
            {model.missing && (
              <Button onClick={model.reset} disabled={busy}>
                另建一场
              </Button>
            )}
            <Button
              loading={busy}
              disabled={model.offline}
              type="primary"
              onClick={() => void model.submit()}
            >
              查询发布结果
            </Button>
          </>
        }
      >
        <p>上次发布结果尚未确认。查询只会打开已经发布的抽奖，不会重新提交。</p>
        {model.error && <p role="alert">{model.error}</p>}
        {model.missing && <p>如果要另建一场，请先确认不会重复发布。</p>}
        {model.offline && <p role="status">已离线，请联网后重试。</p>}
      </PaperModal>
    );
  const secondary = removePrize !== null || discardOpen;
  return (
    <ConfigProvider locale={zhCN}>
      <DetailModal
        open
        width={phone ? '100%' : 1120}
        style={
          phone
            ? {
                position: 'fixed',
                top: 'var(--lottery-top, 0px)',
                left: 0,
                margin: 0,
                maxWidth: 'none',
                padding: 0
              }
            : undefined
        }
        title="发起抽奖"
        closable={false}
        onCancel={cancel}
        footer={null}
        keyboard={!secondary && !busy}
        mask={{ closable: !secondary && !busy }}
        focusable={{ trap: !secondary }}
        wrapProps={{ inert: secondary }}
        className={[
          home.previewDialog,
          activity.modal,
          styles.modal,
          ticket.palette,
          phone ? styles.phone : ''
        ].join(' ')}
        classNames={{
          container: activity.frame + ' ' + home.previewScrollbar + ' ' + styles.frame,
          header: home.visuallyHidden,
          mask: activity.mask
        }}
      >
        <div ref={toolbar} className={activity.toolbar + ' ' + styles.toolbar}>
          <h2>发起抽奖</h2>
          <DialogCloseButton disabled={busy} aria-label="关闭发起抽奖" onClick={cancel} />
        </div>
        {phone && (
          <ol className={styles.steps} aria-label="发起抽奖步骤" aria-live="polite">
            {['基本信息', '奖品', '确认发布'].map((name, i) => (
              <li key={name} aria-current={i === step ? 'step' : undefined} data-done={i < step || undefined}>
                <span>{i < step ? '✓' : i + 1}</span>
                {name}
              </li>
            ))}
          </ol>
        )}
        <Form
          layout="vertical"
          autoComplete="off"
          requiredMark={false}
          form={form}
          initialValues={initial}
          onFinish={
            phone
              ? (fields) => {
                  if (step === 2 && !locked) void model.submit(fields);
                }
              : model.submit
          }
          onFinishFailed={phone ? locateError : undefined}
          onKeyDown={
            phone
              ? (event) => {
                  if (
                    event.key === 'Enter' &&
                    event.target instanceof HTMLInputElement &&
                    !event.nativeEvent.isComposing &&
                    !event.target.closest('.ant-picker,.ant-select')
                  )
                    event.preventDefault();
                }
              : undefined
          }
          onValuesChange={model.clear}
          disabled={locked}
          scrollToFirstError={phone ? false : { focus: true, block: 'center' }}
          className={activity.grid + ' ' + styles.grid}
        >
          <div
            className={activity.formContent + ' ' + styles.fields}
            ref={screen}
            data-step={phone ? step : undefined}
          >
            <Settings model={model} />
            <Prizes model={model} />
            <section className={activity.section}>
              <Form.Item
                name="claim"
                label="领奖说明（选填）"
                rules={[limit(500)]}
                extra="仅中奖人揭晓后可见。请勿收集收件地址。"
              >
                <Input.TextArea
                  rows={2}
                  count={{ strategy: characterCount, max: 500, show: true }}
                  autoComplete="off"
                  placeholder="说明如何联系你领取奖品"
                />
              </Form.Item>
            </section>
            {phone && step === 0 && <p className={activity.caption}>发布后不可修改，关闭后不保留草稿。</p>}
          </div>
          {(!phone || step === 2) && <Preview model={model} phone={phone} />}
          {phone && (
            <div className={styles.footer}>
              {step > 0 && !model.pending && (
                <Button shape="round" disabled={locked || validating} onClick={() => go(step - 1)}>
                  上一步
                </Button>
              )}
              {step < 2 ? (
                <Button shape="round" type="primary" disabled={validating} onClick={() => void next()}>
                  {step === 0 ? '下一步 · 设置奖品' : '核对抽奖券'}
                </Button>
              ) : (
                <Publish model={model} phone />
              )}
            </div>
          )}
        </Form>
      </DetailModal>
      <DiscardDraftModal
        open={discardOpen}
        title="放弃本次抽奖草稿？"
        onCancel={() => setDiscardOpen(false)}
        onDiscard={close}
      />
    </ConfigProvider>
  );
}
