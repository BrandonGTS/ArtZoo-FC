import type { Contact } from '../../../apps/web/app/preview/contact/preview-contact';

type Member = 'owner' | 'guest' | 'friend';
type Viewer = Member | 'anonymous';

// Switching the displayed profile must not revive permissions from an earlier login.
export type PreviewLogin = { member: Member; demo: boolean; phone: string };
export const previewAdminPhone = '13900000612';
export function canManageContacts(viewer: Viewer, login?: PreviewLogin) {
  return viewer === 'owner' && login?.member === viewer && login.demo && login.phone === previewAdminPhone;
}

// Simulate the site's submission limits only for this tab's in-memory messages.
export function contactLimited(entries: Contact[], qq: string, now: number) {
  const recent = entries.filter((entry) => now - entry.createdAt < 60_000);
  return (
    recent.length >= 10 ||
    recent.some((entry) => entry.qq === qq) ||
    entries.filter((entry) => entry.qq === qq && now - entry.createdAt < 86400000).length >= 3
  );
}

export function processContact(entries: Contact[], id: string, name: string, at: number) {
  return entries.map((entry) =>
    entry.id === id && !entry.processed ? { ...entry, processed: { name, at } } : entry
  );
}
