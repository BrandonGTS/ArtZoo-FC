import { usePanelReady } from './tab-panels';
import { useListTransition } from '../use-list-transition';
import type { QueuePage, QueuePosition } from './queue';
import { Button, Input } from 'antd';
import { useId, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { ListPagination } from '../../../components/collection-controls';
import { useFeedbackMessage } from '../../../components/use-feedback-message';
import ContactModal from '../contact/contact-modal';
import MenuIcon from '../profile/menu-icon';
import shared from '../my-activities/my-activities.module.css';
import sheet from '../messages/messages.module.css';
import penalties from '../activity-penalties/penalties.module.css';
import s from './management.module.css';

// Keep feedback from a previous action clear of the next sheet, especially on short screens.
export function usePanel<T>() {
  const [selected, select] = useState<T>();
  const { contextHolder, notify } = useFeedbackMessage();
  const dismiss = useRef<() => void>(null);
  function open(next?: T) {
    dismiss.current?.();
    select(next);
  }
  function success(text: string) {
    dismiss.current?.();
    dismiss.current = notify('success', text);
  }
  return {
    selected,
    open,
    contextHolder,
    success,
    failure(text: string) {
      dismiss.current?.();
      dismiss.current = notify('error', text);
    }
  };
}

export function Chevron() {
  return (
    <span className={s.chevron}>
      <MenuIcon name="down" />
    </span>
  );
}

export function Tag({
  children,
  tone = 'muted'
}: {
  children: ReactNode;
  tone?: 'good' | 'muted' | 'staff' | 'alert' | 'friend';
}) {
  return (
    <span className={s.tag} data-tone={tone}>
      {children}
    </span>
  );
}

export function NewButton({ children, onClick }: { children: ReactNode; onClick(): void }) {
  return (
    <Button shape="round" type="primary" onClick={onClick} aria-haspopup="dialog">
      <span aria-hidden>＋</span>
      {children}
    </Button>
  );
}

export function Choices<T extends string>({
  label,
  options,
  value,
  choose
}: {
  label: string;
  options: readonly T[];
  value: T;
  choose: (option: T) => void;
}) {
  return (
    <div className={shared.period} role="group" aria-label={label}>
      {options.map((item) => (
        <button key={item} type="button" aria-pressed={item === value} onClick={() => choose(item)}>
          {item}
        </button>
      ))}
    </div>
  );
}

export function Records<T>({
  label,
  items,
  size = 4,
  remote,
  empty,
  inert,
  children
}: {
  inert?: boolean;
  label: string;
  items: T[];
  size?: number;
  remote?: { page: number; total: number; go(value: number): void };
  empty?: ReactNode;
  children(item: T): ReactNode;
}) {
  const [requested, go] = useState(1);
  const pages = Math.ceil((remote?.total ?? items.length) / size);
  const page = remote?.page ?? Math.max(1, Math.min(pages, requested));
  return (
    <>
      <section inert={inert} aria-busy={inert} className={sheet.sheet + ' ' + s.records} aria-label={label}>
        {items.length ? (
          (remote ? items : items.slice((page - 1) * size, page * size)).map(children)
        ) : (
          <div className={shared.empty} role="status">
            <MenuIcon name="resolved" />
            {empty}
          </div>
        )}
      </section>
      <ListPagination
        numbered
        label={label + '分页'}
        loading={inert}
        page={page}
        totalPages={pages}
        onPageChange={remote?.go ?? go}
        getScrollContainer={(el) => el.closest('[data-management-list]')}
      />
    </>
  );
}

export function useQueuePosition() {
  const [position, set] = useState({ history: false, requested: 1 });
  return { ...position, move: (history: boolean, requested: number) => set({ history, requested }) };
}
export function useQueueTransition<T>(
  query: { data?: QueuePage<T>; loading: boolean; error?: string },
  position: QueuePosition
) {
  const pending = !query.data && query.loading && !query.error;
  usePanelReady(pending);
  const snapshot = { data: query.data, history: position.history };
  const { display, beforeSwitch, holding } = useListTransition(snapshot, !!query.data, pending);
  return { data: display.data, frame: { history: display.history, holding, beforeSwitch } };
}

export function Queue<T>({
  data,
  kind,
  position,
  frame,
  children
}: {
  frame: ReturnType<typeof useQueueTransition>['frame'];
  data: QueuePage<T>;
  kind: string;
  position: QueuePosition;
  children(item: T): ReactNode;
}) {
  const { history, holding, beforeSwitch } = frame;
  const { move } = position;
  const { items, waiting, handled, page } = data;
  function select(next: boolean) {
    if (next === position.history) return;
    beforeSwitch();
    move(next, 1);
  }
  return (
    <>
      <div className={s.tools}>
        <div className={shared.period} role="group" aria-label="处理状态">
          <button type="button" aria-pressed={!position.history} onClick={() => select(false)}>
            待处理 <b className={s.count}>{waiting}</b>
          </button>
          <button type="button" aria-pressed={position.history} onClick={() => select(true)}>
            <MenuIcon name="history" />
            已处理
          </button>
        </div>
      </div>
      <Records
        inert={holding}
        key={String(history)}
        label={kind + '列表'}
        items={items}
        remote={{ page, total: history ? handled : waiting, go: (next) => move(history, next) }}
        empty={
          <>
            <p>
              暂无{history ? '已' : '待'}处理的{kind}
            </p>
            <span>{history ? '处理后的记录会保留在这里。' : '新提交的' + kind + '会显示在这里。'}</span>
            {!history && handled > 0 && (
              <Button shape="round" onClick={() => select(true)}>
                查看已处理
              </Button>
            )}
          </>
        }
      >
        {children}
      </Records>
    </>
  );
}

export function Dialog({
  title,
  children,
  close,
  covered,
  actions
}: {
  title: ReactNode;
  children: ReactNode;
  close(): void;
  covered?: boolean;
  actions?: ReactNode;
}) {
  return (
    <ContactModal
      title={title}
      busy={covered}
      close={close}
      actions={actions ?? <Button onClick={close}>关闭</Button>}
    >
      <div className={penalties.body + ' ' + s.dialog}>{children}</div>
    </ContactModal>
  );
}

export function Explanation({
  label,
  limit = 1000,
  unicode = false,
  required = true,
  value,
  change,
  placeholder,
  error
}: {
  label: string;
  limit?: number;
  unicode?: boolean;
  required?: boolean;
  value: string;
  change(text: string): void;
  placeholder: string;
  error?: string;
}) {
  const id = useId();
  return (
    <section>
      <label htmlFor={id}>
        <strong>{label}</strong>
        <span>
          {unicode
            ? Array.from(value.trim()).length
            : limit === 1000
              ? value.length
              : Array.from(value).length}{' '}
          / {limit}
        </span>
      </label>
      <Input.TextArea
        id={id}
        required={required}
        autoComplete="off"
        value={value}
        rows={limit === 1000 ? 3 : 5}
        placeholder={placeholder}
        maxLength={unicode ? undefined : limit === 1000 ? limit : limit * 2}
        onChange={(e) => change(e.target.value)}
        aria-invalid={!!error}
        aria-describedby={error ? id + '-error' : undefined}
      />
      {error && (
        <p id={id + '-error'} className={penalties.error} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function SectionIcon({ name }: { name: ComponentProps<typeof MenuIcon>['name'] }) {
  return (
    <span className={s.symbol}>
      <MenuIcon name={name} />
    </span>
  );
}
