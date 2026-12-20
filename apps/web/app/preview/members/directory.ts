export type DirectoryMember = {
  id: string;
  name: string;
  avatar: string;
  cover: string;
  coverX?: number;
  coverY?: number;
  version?: number;
  bio: string;
  membership: string;
  location: string[];
  jobs: string[];
};

export const categories = ['全部成员', '正式成员', '其他亲友'].map((label) => ({ key: label, label }));
export function directoryPage(members: DirectoryMember[], category: string, query: string, page: number) {
  const term = query.trim().toLowerCase();
  const matches = members.filter(
    (person) =>
      (category === '全部成员' || person.membership === category) && person.name.toLowerCase().includes(term)
  );
  const size = 9;
  const totalPages = Math.ceil(matches.length / size);
  const current = Math.max(1, Math.min(totalPages, page));
  return {
    total: matches.length,
    current,
    totalPages,
    people: matches.slice((current - 1) * size, current * size)
  };
}
