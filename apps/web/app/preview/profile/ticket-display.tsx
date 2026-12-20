import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from 'antd';
import { beijingDateKey } from '@artzoo/domain';
import { ListPagination } from '../../../components/collection-controls';
import { useAstra, errorDetail } from '../client';
import { useOffline, offlineDraft } from '../use-offline';
import { invalidateTickets, useLotteryRefresh } from '../lotteries/lottery-signals';
import {
  collectionPath,
  readCollection,
  displayWriter,
  validSelection,
  sameSelection,
  moveKeepsake,
  displayable,
  type Collectible
} from './keepsake-client';
import home from '../home/home-preview.module.css';
import PaperModal from '../../../components/ui/paper-modal';
import { profileDialog } from './profile-dialog';
import { useTicketDrag, type TicketTarget } from './use-ticket-drag';
import { Icon } from './preview-account';
import { Print, type Keepsake } from './keepsake';
import s from './ticket-display.module.css';

export const slots = ['01 · 首张', '02', '03'];
function TicketBox({
  item,
  moving,
  target,
  children
}: {
  item?: Keepsake;
  moving?: boolean;
  target?: boolean;
  children: ReactNode;
}) {
  const [shine, hover] = useState(false);
  return (
    <div
      className={s.box}
      data-moving={moving || undefined}
      data-target={target || undefined}
      onPointerEnter={(e) => hover(e.pointerType === 'mouse')}
      onPointerLeave={() => hover(false)}
    >
      {item && (
        <div className={s.paper} aria-hidden="true">
          <Print item={item} miniature shine={shine} />
        </div>
      )}
      {children}
    </div>
  );
}

export default function TicketDisplay({ viewer, close }: { viewer: string; close(): void }) {
  const path = collectionPath(viewer);
  const { data, error, code, loading, refresh } = useAstra(path, viewer, 30000, readCollection);
  useLotteryRefresh(!!path, refresh);
  const offline = useOffline();
  const [open, setOpen] = useState(true);
  const [write] = useState(() => displayWriter(viewer));
  const [saving, mark] = useState(false);
  const active = useRef<AbortController>(undefined);
  const [draft, set] = useState<{ version: number; ids: string[] }>();
  const [failure, fail] = useState<{ message: string; conflict: boolean }>();
  const lost = code && ['FORBIDDEN', 'UNAUTHENTICATED', 'ACCOUNT_DISABLED', 'SESSION_CHANGED'].includes(code);
  if (lost && draft) set(undefined);
  const selected = draft?.ids ?? data?.selected ?? [];
  const stale =
    failure?.conflict ||
    !!(data && draft && (draft.version !== data.version || !validSelection(data.items, draft.ids)));
  const canSave =
    data && !stale && !saving && !loading && !offline && !sameSelection(data.selected, selected);
  useEffect(() => () => active.current?.abort(), []);
  function reload() {
    if (stale) set(undefined);
    fail(undefined);
    refresh();
  }
  async function save() {
    if (!canSave || !data || active.current) return;
    const request = new AbortController();
    active.current = request;
    mark(true);
    fail(undefined);
    try {
      await write(viewer, data, selected);
      if (!request.signal.aborted) {
        set(undefined);
        setOpen(false);
      }
      invalidateTickets();
    } catch (error) {
      if (request.signal.aborted) return;
      const detail = errorDetail(error);
      const conflict = detail.code === 'CONFLICT' || detail.code === 'NOT_FOUND';
      fail({ message: detail.message, conflict });
      if (conflict) invalidateTickets();
    } finally {
      if (!request.signal.aborted) mark(false);
      active.current = undefined;
    }
  }
  return (
    <PaperModal
      open={open}
      afterClose={close}
      title="管理展示"
      width={1088}
      {...profileDialog}
      onCancel={() => {
        if (!saving) setOpen(false);
      }}
      keyboard={!saving}
      mask={{ closable: !saving }}
      closable={!saving}
      cancelButtonProps={{ disabled: saving }}
      cancelText={data?.available ? '取消' : '关闭'}
      okText="保存"
      onOk={() => void save()}
      confirmLoading={saving}
      okButtonProps={{ disabled: !canSave }}
      footer={(_, { CancelBtn, OkBtn }) => (
        <>
          <span className={s.privacy}>
            <Icon name="lock" />
            未展示的纪念券仅自己可见
          </span>
          <CancelBtn />
          {!!data?.available && <OkBtn />}
        </>
      )}
    >
      {offline && <p role="status">{offlineDraft}</p>}
      {stale ? (
        <p role="alert">
          收藏或展示位置已有变化，请重新读取并选择。{' '}
          <Button disabled={offline || saving || loading} onClick={reload}>
            重新读取
          </Button>
        </p>
      ) : !data ? (
        loading ? (
          <p role="status">正在读取收藏…</p>
        ) : (
          <p role="alert">
            {error || '暂时无法查看收藏。'}{' '}
            <Button disabled={offline} onClick={reload}>
              重试
            </Button>
          </p>
        )
      ) : (
        <>
          {failure && <p role="alert">{failure.message} 请核对后再次保存。</p>}
          <Editor
            key={data.version}
            collection={data.items}
            draft={selected}
            busy={saving}
            setDraft={(ids) => {
              set({ version: data.version, ids });
              fail(undefined);
            }}
          />
        </>
      )}
    </PaperModal>
  );
}

function Editor({
  collection,
  draft,
  setDraft,
  busy
}: {
  collection: Collectible[];
  draft: string[];
  setDraft(ids: string[]): void;
  busy: boolean;
}) {
  const [active, select] = useState<number>();
  const [pending, pick] = useState<string>();
  const [announcement, announce] = useState('');
  const [requested, page] = useState(1);
  const positions = useRef<HTMLDivElement>(null);
  const [nextFocus, focus] = useState<{ slot: number }>();
  const { drag, bindings, cancel } = useTicketDrag(place, draft.length);
  const remaining = collection.filter((item) => !draft.includes(item.id));
  const archived = remaining.filter((item) => !displayable(item)).length;
  const size = 16;
  const pages = Math.max(1, Math.ceil(remaining.length / size));
  const current = Math.min(requested, pages);
  const visible = remaining.slice((current - 1) * size, current * size);
  const returning = drag?.to === 'collection';
  useLayoutEffect(() => {
    if (!nextFocus) return;
    const el = positions.current?.querySelector<HTMLButtonElement>('[data-slot="' + nextFocus.slot + '"]');
    el?.focus({ preventScroll: true });
    el?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [nextFocus]);
  useEffect(() => {
    if (!drag && !pending && active === undefined) return;
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      event.preventDefault();
      cancel();
      select(undefined);
      pick(undefined);
      announce('已取消选择。');
    }
    document.addEventListener('keydown', escape, true);
    return () => document.removeEventListener('keydown', escape, true);
  }, [active, pending, drag, cancel]);

  function place(id: string, to: TicketTarget) {
    if (busy) return;
    const next = moveKeepsake(collection, draft, id, to);
    const title = collection.find((item) => item.id === id);
    if (!title || !displayable(title)) return;
    if (!sameSelection(next, draft)) {
      const index = next.indexOf(id);
      focus({ slot: index >= 0 ? index : Math.min(draft.indexOf(id), next.length) });
      announce(title.title + (index < 0 ? '已取消展示。' : '已放在展示位 ' + (index + 1) + '。'));
      setDraft(next);
    }
    select(undefined);
    pick(undefined);
  }

  function choose(id: string) {
    if (active !== undefined || draft.length < slots.length) place(id, active ?? draft.length);
    else pick(pending === id ? undefined : id);
  }

  function chooseSlot(position: number) {
    // Keep the cover and remaining tickets contiguous, even when several slots are empty.
    const index = Math.min(position, draft.length);
    if (pending) place(pending, index);
    else if (active === index) {
      const id = draft[index];
      if (id) place(id, 'collection');
      else select(undefined);
    } else if (active !== undefined && active < draft.length && index < draft.length)
      place(draft[active]!, index);
    else select(index);
  }

  function hint() {
    if (drag) {
      if (drag.to === 'collection') return '松开即可取消展示';
      if (drag.to === undefined)
        return drag.from === undefined ? '拖到展示位上松开' : '拖回下方收藏可取消展示';
      if (drag.from === drag.to) return '拖动排序，或拖回下方收藏';
      if (drag.to >= draft.length) return '松开即可添加';
      return drag.from === undefined ? `松开替换第 ${drag.to + 1} 张券` : '松开交换两张券的位置';
    }
    if (pending) return '展示位已满，点击上方要替换的券';
    if (!remaining.length && draft.length) return '拖回收藏或连点两次可取消展示';
    if (remaining.length === archived && !draft.length) return '存档仅自己可见，不能展示';
    if (active === undefined)
      return draft.length ? '拖入展示，拖回收藏可取消展示' : '从下方拖入，第一张为封面';
    return active >= draft.length ? '从下方收藏中选择一张纪念券' : '左右键交换，再点此券取下';
  }

  return (
    <>
      <span className={home.visuallyHidden} role="status">
        {announcement}
      </span>
      <section className={s.showcase} inert={busy} aria-label="主页展示">
        <div className={s.heading}>
          <h3>主页展示</h3>
          <span aria-live="polite">
            {draft.length} / {slots.length}
          </span>
          <span role="status" className={s.hint}>
            {hint()}
          </span>
        </div>
        <div className={s.slots} ref={positions}>
          {slots.map((label, index) => {
            const found = collection.find((row) => row.id === draft[index]);
            const item = found && displayable(found) ? found : undefined;
            const moving = drag?.from === index;
            return (
              <div className={s.slot} key={label}>
                <span className={s.label}>{label}</span>
                <TicketBox item={item} moving={moving} target={drag?.to === index && !moving}>
                  <button
                    type="button"
                    className={s.action}
                    data-slot={index}
                    data-empty={!item || undefined}
                    disabled={index > draft.length || (!item && remaining.length === archived)}
                    onKeyDown={(e) => {
                      if (
                        !item ||
                        active !== index ||
                        e.altKey ||
                        e.ctrlKey ||
                        e.metaKey ||
                        !['ArrowLeft', 'ArrowRight'].includes(e.key)
                      )
                        return;
                      e.preventDefault();
                      e.stopPropagation();
                      const to = index + (e.key === 'ArrowLeft' ? -1 : 1);
                      if (to >= 0 && to < draft.length) {
                        place(item.id, to);
                        select(to);
                      }
                    }}
                    aria-label={'展示位 ' + (index + 1) + (item ? '，' + item.title : '，添加纪念券')}
                    aria-pressed={active === index}
                    {...bindings(item, () => chooseSlot(index), index)}
                  >
                    {!item && <span aria-hidden="true">＋</span>}
                  </button>
                </TicketBox>
              </div>
            );
          })}
        </div>
      </section>
      <section
        className={s.library}
        inert={busy}
        aria-label="我的收藏"
        data-ticket-collection
        data-returning={returning || undefined}
      >
        <div className={s.heading}>
          <h3>我的收藏</h3>
          <span aria-live="polite">
            未展示 {remaining.length - archived} 张{archived > 0 && ' · 存档 ' + archived + ' 张'}
          </span>
        </div>
        <div className={s.collection} data-pause-page-wheel>
          {visible.map((item) =>
            displayable(item) ? (
              <TicketBox key={item.id} item={item} moving={drag?.item.id === item.id}>
                <button
                  type="button"
                  className={s.action}
                  aria-label={item.title + '，' + item.prize}
                  aria-pressed={pending === item.id}
                  {...bindings(item, () => choose(item.id))}
                />
              </TicketBox>
            ) : (
              <article key={item.id} className={s.archive}>
                <strong>已下架 · 存档</strong>
                <time dateTime={item.drawnAt}>{beijingDateKey(item.drawnAt)} 开奖</time>
              </article>
            )
          )}
          {!remaining.length && (
            <div className={s.empty}>
              {draft.length ? '所有纪念券都已展示，拖到这里可收回' : '暂无收藏的纪念券'}
            </div>
          )}
        </div>
        <ListPagination
          numbered
          label="纪念券收藏分页"
          page={current}
          totalPages={pages}
          onPageChange={(next) => {
            page(next);
            pick(undefined);
          }}
          getScrollContainer={(nav) =>
            nav.closest('[data-ticket-collection]')?.querySelector<HTMLElement>('[data-pause-page-wheel]') ??
            null
          }
        />
      </section>
      {drag && (
        <div
          aria-hidden="true"
          className={s.ghost}
          data-collection={drag.from === undefined || undefined}
          style={{
            width: drag.width,
            height: drag.height,
            translate: `${drag.left}px ${drag.top}px`
          }}
        >
          <Print item={drag.item} miniature />
        </div>
      )}
    </>
  );
}
