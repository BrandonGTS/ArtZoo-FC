'use client';

import { usePreviewAccount } from '../profile/preview-account';
import { Deliveries } from '../messages/received';
import { createContext, type ReactNode, useContext, useState } from 'react';
import {
  activityLifecycleExamples,
  ownsActivity,
  previewActivities,
  type PreviewActivity,
  type PreviewRegistration
} from './activities-preview-data';
import type { PreviewActivityTemplate } from './preview-activity-draft';
import { book, rosterFor, saveSchedule, type ActivitySession, type Booking } from './activity-session';

function usePlanning() {
  const { access, viewer, names, reviews } = usePreviewAccount();
  const id = access.accountId;
  const gameRestricted = reviews.standing.restricted;
  const host = access.canHost ? id : null;
  const [state, update] = useState<ActivitySession>(() => ({
    activities: [...previewActivities, ...activityLifecycleExamples],
    roster: {},
    receipts: []
  }));
  const activities = state.activities.map((item) => ({ ...item, owned: ownsActivity(item, host) }));
  const [templates, remember] = useState<Record<string, PreviewActivityTemplate>>({});
  function change(activity: PreviewActivity, event: Booking) {
    const at = Date.now();
    const person = { id, name: viewer.name, restricted: gameRestricted };
    update((current) => book(current, activity.id, person, event, at));
  }
  return {
    id,
    receipts: state.receipts,
    plan: {
      activities,
      gameRestricted,
      template: host ? templates[host] : undefined,
      saveTemplate(value: PreviewActivityTemplate) {
        if (host) remember((old) => ({ ...old, [host]: value }));
      },
      saveActivities(items: readonly PreviewActivity[]) {
        const now = Date.now();
        update((current) => saveSchedule(current, items, host, gameRestricted, now));
      },
      registrations: {
        records: state.roster[id] ?? {},
        gameRestricted,
        roster: (activity: PreviewActivity) => rosterFor(state.roster, activity, id, names),
        register: (activity: PreviewActivity, selection: PreviewRegistration) =>
          change(activity, { action: 'register', selection }),
        move: (activity: PreviewActivity, from: PreviewRegistration, selection: PreviewRegistration) =>
          change(activity, { action: 'move', from, selection }),
        withdraw: (activity: PreviewActivity, selection: PreviewRegistration) =>
          change(activity, { action: 'withdraw', selection })
      }
    }
  };
}

const ActivityPlanning = createContext<ReturnType<typeof usePlanning>['plan'] | null>(null);

export function PreviewActivityPlanningProvider({ children }: { children: ReactNode }) {
  const { id, receipts, plan } = usePlanning();
  return (
    <ActivityPlanning.Provider value={plan}>
      <Deliveries items={receipts} accountId={id}>
        {children}
      </Deliveries>
    </ActivityPlanning.Provider>
  );
}

export function usePreviewActivityPlanning() {
  const planning = useContext(ActivityPlanning);
  if (!planning) throw new Error('Missing preview activity planning provider');
  return planning;
}
