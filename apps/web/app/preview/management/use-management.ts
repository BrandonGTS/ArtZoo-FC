import { useState } from 'react';
import type { PreviewAccess } from '../profile/preview-access';
import {
  initialAnnouncements,
  makeInvite,
  publish,
  setCurrent,
  type InviteDraft,
  type JoinedMember
} from './desk';
import { useInvitations } from './preview-invitations';

export function useManagement(
  access: PreviewAccess,
  author: string,
  demo: boolean,
  people: Pick<JoinedMember, 'name' | 'location'>[]
) {
  const [board, update] = useState(() => initialAnnouncements(Date.now()));
  const { invites, add, enrolled } = useInvitations(access.superAdmin, people);
  const [enabled, toggle] = useState(true);
  const current = board.items.find((item) => item.id === board.current);
  return {
    current,
    changed: board.changed || demo,
    announcements: access.admin ? board.items : [],
    publish(text: string) {
      const post = { id: crypto.randomUUID(), author, createdAt: Date.now(), text };
      update((prev) => publish(prev, access.admin, post));
    },
    display(id: string | null) {
      update((prev) => setCurrent(prev, access.admin, id));
    },
    invites,
    enrolled,
    create(draft: InviteDraft) {
      const invite = makeInvite(draft, access.superAdmin, {
        id: crypto.randomUUID().slice(0, 8),
        author,
        createdAt: Date.now()
      });
      if (!invite) return;
      return add(invite);
    },
    enabled: access.superAdmin && enabled,
    notifyGroup(value: boolean) {
      if (access.superAdmin) toggle(value);
    }
  };
}
