export type Spot = { id: string; index: number };
export type HomeTarget = 'photo' | 'caption' | 'event' | 'ticket';
export type HomeArea = Exclude<HomeTarget, 'caption'>;
type HomeVisit = { path: string; account: string; fields: Map<string, unknown> } | null;
type ReturnPoint = { target: HomeTarget; top: number };
const returnField = 'home:return';

export function homeIndex(ids: readonly string[], spot?: Spot) {
  if (!spot || !ids.length) return 0;
  const index = ids.indexOf(spot.id);
  return index < 0 ? Math.min(spot.index, ids.length - 1) : index;
}

// The history entry carries only the opaque list key. Never retain cards or DOM nodes here.
export function rememberHome(visit: HomeVisit, account: string, target: HomeTarget, top: number) {
  if (visit?.path !== '/' || visit.account !== account) return;
  const mark = { target, top };
  visit.fields.set(returnField, mark);
  return mark;
}

export function homeReturn(visit: HomeVisit, account: string, area: HomeArea) {
  if (visit?.path !== '/' || visit.account !== account) return;
  const mark = visit.fields.get(returnField) as ReturnPoint | undefined;
  if (mark?.target === area || (area === 'photo' && mark?.target === 'caption')) return mark;
}

const buttons = {
  photo: '[data-home-photo]',
  caption: '[data-home-caption]',
  event: '[data-home-event] button, a[data-home-event]',
  ticket: '[data-home-tickets] [data-depth="0"] button, a[data-home-tickets]'
};

export const screenSelector = '[data-preview-page="home"]';

export function restoreHome(
  visit: HomeVisit,
  account: string,
  area: HomeArea,
  mark: ReturnPoint,
  view: Document
) {
  if (!visit || homeReturn(visit, account, area) !== mark) return;
  visit.fields.delete(returnField);
  const screen = view.querySelector<HTMLElement>(screenSelector);
  if (!screen || view.location.pathname !== '/') return;
  const element =
    screen.querySelector<HTMLElement>('[data-home-retry="' + area + '"]') ??
    screen.querySelector<HTMLElement>(buttons[mark.target]) ??
    screen.querySelector<HTMLElement>(buttons[area]);
  if (!element) return;
  // Loading may finish after the visitor has already moved on to a different control.
  const focus = view.activeElement;
  if (
    focus &&
    focus !== view.body &&
    focus !== screen &&
    focus !== element &&
    focus.getAttribute('data-home-retry') !== area
  )
    return;
  screen.scrollTo({ top: mark.top, behavior: 'instant' });
  element.focus({ preventScroll: true });
}
