import { usePathname } from 'next/navigation';
import { apiWrite, errorDetail, useAstra } from '../client';
import type { PreviewAccess } from '../profile/preview-access';
import { managementPath } from '../preview-pages';
import type { Announcement, Invitation, InviteDraft } from './desk';
import type { ManagedMember, MemberSettings } from './members';

export function useManagement(access: PreviewAccess) {
  const active = usePathname() === managementPath;
  const staff = active && access.admin;
  const owner = active && access.superAdmin;
  const scope = access.accountId;
  const board = useAstra<{ current: Announcement | null; items: Announcement[]; version: number }>(
    staff ? 'management/announcements' : 'announcement',
    scope
  );
  const invitations = useAstra<Invitation[]>(owner ? 'management/invitations' : null, scope);
  const accounts = useAstra<ManagedMember[]>(owner ? 'management/members' : null, scope);
  const groups = useAstra<{ name: string; enabled: boolean }[]>(owner ? 'management/groups' : null, scope);
  const errors = [staff && board.error, invitations.error, accounts.error, groups.error].filter(Boolean);
  async function submit(path: string, body: object, refresh: () => void) {
    try {
      await apiWrite('management/' + path, body);
      refresh();
    } catch (error) {
      return errorDetail(error).message;
    }
  }
  return {
    current: board.data?.current,
    announcements: board.data?.items ?? [],
    publish: (text: string) =>
      submit('announcements/publish', { text, version: board.data?.version }, board.refresh),
    display: (id: string | null) =>
      submit('announcements/display', { id, version: board.data?.version }, board.refresh),
    invites: invitations.data ?? [],
    async create(draft: InviteDraft) {
      const created = await apiWrite<Invitation>('management/invitations/create', draft);
      invitations.refresh();
      return created;
    },
    roster: () => accounts.data ?? [],
    adjust: (id: string, next: MemberSettings) => submit('members/update', { id, ...next }, accounts.refresh),
    groups: groups.data ?? [],
    notifyGroup: (name: string, enabled: boolean) =>
      submit('groups/notify', { name, enabled }, groups.refresh),
    errors,
    retry() {
      board.refresh();
      invitations.refresh();
      accounts.refresh();
      groups.refresh();
    }
  };
}
