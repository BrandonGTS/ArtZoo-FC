import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { readPages } from '../paged-client';
import { apiWrite, errorDetail, useAstra } from '../client';
import type { PreviewAccess } from '../profile/preview-access';
import { managementPath } from '../preview-pages';
import type { Announcement, Invitation, InviteDraft } from './desk';
import type { ManagedMember, MemberAudit } from './members';

export function useManagement(access: PreviewAccess) {
  const active = usePathname() === managementPath;
  const staff = active && access.admin;
  const owner = active && access.superAdmin;
  const scope = access.accountId;
  const board = useAstra<{ current: Announcement | null; items: Announcement[]; version: number }>(
    staff ? 'management/announcements' : 'announcement',
    scope,
    30000
  );
  const reload = board.refresh;
  useEffect(() => {
    const onFocus = () => {
      if (!document.hidden) reload();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('online', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('online', onFocus);
    };
  }, [reload]);
  async function announcement(path: 'display' | 'publish', body: object, version: number, requestId: string) {
    try {
      const saved = await apiWrite<{ version: number }>(
        'management/announcements/' + path,
        { ...body, version },
        requestId
      );
      if (saved?.version !== version + 1) return '无法确认公告保存结果，请重试。';
      reload();
    } catch (e) {
      const problem = errorDetail(e);
      if (problem.code === 'CONFLICT' || problem.code === 'NOT_FOUND') reload();
      return problem.message;
    }
  }
  const groups = useAstra<{ name: string; enabled: boolean }[]>(owner ? 'management/groups' : null, scope);
  const errors = [staff && board.error, groups.error].filter(Boolean);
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
    announcementVersion: board.data?.version,
    announcementError: board.error,
    announcementLoading: board.loading,
    reloadAnnouncement: reload,
    announcement,
    groups: groups.data ?? [],
    notifyGroup: (name: string, enabled: boolean) =>
      submit('groups/notify', { name, enabled }, groups.refresh),
    errors,
    retry() {
      board.refresh();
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

type Rows<T> = { key: string; revision: number; items?: T[]; error?: string };

// Lists and audit entries are scoped to the signed-in owner and the selected member.
function useMemberRows<T extends { id: string }>(access: PreviewAccess, path: string) {
  const owner = usePathname() === managementPath && access.superAdmin;
  const scoped =
    path + (path.includes('?') ? '&' : '?') + 'expectedViewer=' + encodeURIComponent(access.accountId);
  const key = access.accountId + ':' + path;
  const [rows, setRows] = useState<Rows<T>>();
  const [revision, change] = useState(0);
  useEffect(() => {
    if (!owner) return;
    const controller = new AbortController();
    const { signal } = controller;
    void readPages<T>(scoped, signal).then(
      (items) => {
        if (!signal.aborted) setRows({ key, revision, items });
      },
      (reason: unknown) => {
        if (!signal.aborted) setRows({ key, revision, error: errorDetail(reason).message });
      }
    );
    return () => controller.abort();
  }, [owner, key, scoped, revision]);
  useEffect(() => {
    if (!owner || !path.startsWith('management/members/history?')) return;
    const events = new AbortController();
    const options = { signal: events.signal };
    const trigger = () => {
      if (!document.hidden) change((value) => value + 1);
    };
    window.addEventListener('focus', trigger, options);
    window.addEventListener('online', trigger, options);
    document.addEventListener('visibilitychange', trigger, options);
    return () => events.abort();
  }, [owner, path]);
  const current = owner && rows?.key === key ? rows : undefined;
  return {
    items: current?.items ?? [],
    error: current?.error,
    loading: owner && current?.revision !== revision,
    refresh: () => change((value) => value + 1)
  };
}

export function useManagedMembers(access: PreviewAccess) {
  return useMemberRows<ManagedMember>(access, 'management/members');
}
export function useMemberHistory(access: PreviewAccess, memberId: string) {
  return useMemberRows<MemberAudit>(access, 'management/members/history?id=' + encodeURIComponent(memberId));
}
