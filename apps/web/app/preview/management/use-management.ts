import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readPages } from '../paged-client';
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
  const accounts = useAstra<ManagedMember[]>(owner ? 'management/members' : null, scope);
  const groups = useAstra<{ name: string; enabled: boolean }[]>(owner ? 'management/groups' : null, scope);
  const errors = [staff && board.error, accounts.error, groups.error].filter(Boolean);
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
    roster: () => accounts.data ?? [],
    adjust: (id: string, next: MemberSettings) => submit('members/update', { id, ...next }, accounts.refresh),
    groups: groups.data ?? [],
    notifyGroup: (name: string, enabled: boolean) =>
      submit('groups/notify', { name, enabled }, groups.refresh),
    errors,
    retry() {
      board.refresh();
      accounts.refresh();
      groups.refresh();
    }
  };
}

type InviteList = { scope: string; items: Invitation[]; error?: string };
type Revocation = Pick<Invitation, 'id' | 'version'> & { revokedAt: number };

// Do not load invitation tokens for other admin sections or retain them after leaving the tab.
export function useInvitations(access: PreviewAccess) {
  const owner = usePathname() === managementPath && access.superAdmin;
  const scope = access.accountId;
  const [list, setList] = useState<InviteList>();
  const current = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    if (!owner) return;
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    try {
      const items = await readPages<Invitation>('management/invitations', signal);
      if (signal.aborted) return;
      setList({ scope, items });
      return items;
    } catch (error) {
      if (signal.aborted) return;
      setList((previous) => ({
        scope,
        items: previous?.scope === scope ? previous.items.map((row) => ({ ...row, token: '' })) : [],
        error: errorDetail(error).message
      }));
    }
  }, [owner, scope]);
  useEffect(() => {
    const check = () => {
      void refresh();
    };
    check();
    window.addEventListener('focus', check);
    return () => {
      current.current?.abort();
      window.removeEventListener('focus', check);
    };
  }, [refresh]);

  const snapshot = owner && list?.scope === scope ? list : undefined;
  return {
    invites: snapshot?.items ?? [],
    error: snapshot?.error,
    loading: owner && !snapshot,
    refresh,
    async create(draft: InviteDraft, requestId: string) {
      if (!owner) throw new Error('需要超级管理员权限。');
      const created = await apiWrite<Invitation>('management/invitations/create', draft, requestId);
      if (!created?.id) throw new Error('暂时无法确认创建结果。');
      current.current?.abort();
      setList((previous) => {
        const remaining =
          previous?.scope === scope ? previous.items.filter((item) => item.id !== created.id) : [];
        return { scope, items: [created, ...remaining] };
      });
      return created;
    },
    async revoke(item: Invitation, reason: string, requestId: string) {
      if (!owner) throw new Error('需要超级管理员权限。');
      const { id, version } = item;
      const patch = await apiWrite<Revocation>(
        'management/invitations/revoke',
        { id, version, reason: reason.trim() },
        requestId
      );
      if (patch?.id !== id || !Number.isFinite(patch.revokedAt) || !(patch.version > version))
        throw new Error('暂时无法确认撤回结果。');
      current.current?.abort();
      setList((previous) =>
        previous?.scope === scope
          ? {
              ...previous,
              items: previous.items.map((row) => (row.id === id ? { ...row, ...patch, token: '' } : row))
            }
          : previous
      );
    }
  };
}
