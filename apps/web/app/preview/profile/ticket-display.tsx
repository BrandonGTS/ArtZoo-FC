import { useState, type ReactNode } from 'react';
import PaperModal from '../../../components/ui/paper-modal';
import { profileDialog } from './profile-dialog';
import { useTicketDrag, type TicketTarget } from './use-ticket-drag';
import { Icon } from './preview-account';
import { Print, type Keepsake } from './keepsake';
import s from './ticket-display.module.css';

export const slots = ['01 · 首张', '02', '03'];
type Props = {
  collection: Keepsake[];
  selected: string[];
  save(ids: string[]): void;
  close(): void;
};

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

export default function TicketDisplay({ collection, selected, save, close }: Props) {
  const [draft, setDraft] = useState(selected);
  const [open, setOpen] = useState(true);
  const [active, select] = useState<number>();
  const [pending, pick] = useState<string>();
  const { drag, bindings } = useTicketDrag(place, draft.length);
  const remaining = collection.filter((item) => !draft.includes(item.id));
  const returning = drag?.to === 'collection';
  const update = (ids: string[]) => {
    setDraft(ids);
    select(undefined);
    pick(undefined);
  };

  function exchange(from: number, to: number) {
    const next = [...draft];
    [next[from], next[to]] = [next[to]!, next[from]!];
    update(next);
  }

  function place(id: string, to: TicketTarget) {
    if (to === 'collection') {
      update(draft.filter((current) => current !== id));
      return;
    }
    const from = draft.indexOf(id);
    if (from >= 0) exchange(from, to);
    else if (to >= draft.length) update([...draft, id]);
    else update(draft.map((current, index) => (index === to ? id : current)));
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
    } else if (active !== undefined && active < draft.length && index < draft.length) exchange(active, index);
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
    if (!remaining.length) return '拖回收藏或连点两次可取消展示';
    if (active === undefined)
      return draft.length ? '拖入展示，拖回收藏可取消展示' : '从下方拖入，第一张为封面';
    return active >= draft.length ? '从下方收藏中选择一张纪念券' : '选择收藏替换，再点此券取下';
  }

  return (
    <PaperModal
      open={open}
      afterClose={close}
      title="管理展示"
      width={1088}
      {...profileDialog}
      onCancel={() => setOpen(false)}
      cancelText="取消"
      okText="保存"
      onOk={() => {
        save(draft);
        setOpen(false);
      }}
      footer={(_, { CancelBtn, OkBtn }) => (
        <>
          <span className={s.privacy}>
            <Icon name="lock" />
            未展示的纪念券仅自己可见
          </span>
          <CancelBtn />
          <OkBtn />
        </>
      )}
    >
      <section className={s.showcase} aria-label="主页展示">
        <div className={s.heading}>
          <h3>主页展示</h3>
          <span aria-live="polite">
            {draft.length} / {slots.length}
          </span>
          <span role="status" className={s.hint}>
            {hint()}
          </span>
        </div>
        <div className={s.slots}>
          {slots.map((label, index) => {
            const item = collection.find((row) => row.id === draft[index]);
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
                    disabled={index > draft.length}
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
        aria-label="我的收藏"
        data-ticket-collection
        data-returning={returning || undefined}
      >
        <div className={s.heading}>
          <h3>我的收藏</h3>
          <span aria-live="polite">未展示 {remaining.length} 张</span>
        </div>
        <div className={s.collection} data-pause-page-wheel>
          {remaining.map((item) => (
            <TicketBox key={item.id} item={item} moving={drag?.item.id === item.id}>
              <button
                type="button"
                className={s.action}
                aria-label={item.title + '，' + item.prize}
                aria-pressed={pending === item.id}
                {...bindings(item, () => choose(item.id))}
              />
            </TicketBox>
          ))}
          {!remaining.length && <div className={s.empty}>所有纪念券都已展示，拖到这里可收回</div>}
        </div>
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
    </PaperModal>
  );
}
