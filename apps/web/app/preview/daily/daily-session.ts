export type DailyMember = {
  id: string;
  name: string;
  avatar: string;
  location: string[];
  active: boolean;
  duplicate?: boolean;
};
export function mentionOptions(people: DailyMember[]) {
  const active = people.filter((p) => p.active);
  const counts = new Map<string, number>();
  for (const { name } of active) counts.set(name, (counts.get(name) ?? 0) + 1);
  return active.map(({ id, name, avatar, location, duplicate }) => ({
    id,
    name,
    avatar,
    location: location.join('·'),
    label:
      duplicate || counts.get(name)! > 1 ? name + '（' + (location.at(-1) || id.slice(0, 8)) + '）' : name
  }));
}
