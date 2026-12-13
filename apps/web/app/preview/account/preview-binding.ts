export const groups = ['ArtZoo 部队群', 'ArtZoo 活动群'];
export type Bindings = { bound: string[]; issued: number[]; pending?: Command };
export type Command = { group: string; time: number };

// Numbers without an invitation share a sample profile but not its QQ edits or issue limit.
export function bindingFor(
  records: Record<string, Bindings>,
  phone: string,
  profile: string,
  owner: boolean
) {
  const demo = profile === 'demo';
  const key = demo ? 'demo:' + phone : profile;
  return {
    key,
    state: records[key] ?? { bound: owner && demo ? groups.slice(0, 1) : [], issued: [] }
  };
}

export function issueBinding(state: Bindings, group: string, now: number) {
  const recent = state.issued.filter((time) => now - time < 15 * 60_000);
  if (!groups.includes(group) || state.bound.includes(group) || recent.length >= 5) return null;
  return { ...state, issued: [...recent, now], pending: { group, time: now } };
}

export function secondsLeft(command: Command, now: number) {
  return Math.max(0, Math.ceil((command.time + 300_000 - now) / 1000));
}

export function confirmBinding(state: Bindings, command: Command, now: number) {
  if (
    !secondsLeft(command, now) ||
    state.pending?.time !== command.time ||
    state.pending.group !== command.group ||
    state.bound.includes(command.group)
  )
    return null;
  return { ...state, pending: undefined, bound: [...state.bound, command.group] };
}

export function unlinkGroup(state: Bindings, group: string): Bindings {
  return { ...state, pending: undefined, bound: state.bound.filter((item) => item !== group) };
}
