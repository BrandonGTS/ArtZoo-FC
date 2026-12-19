'use client';

import { usePreviewAccount } from '../profile/preview-account';
import { useViewerState } from '../profile/preview-identity';
import { createContext, type ReactNode, useContext, useState } from 'react';
import {
  activityLifecycleExamples,
  ownsActivity,
  previewActivities,
  type PreviewActivity
} from './activities-preview-data';
import type { PreviewActivityTemplate } from './preview-activity-draft';

const ActivityPlanning = createContext<{
  gameRestricted: boolean;
  activities: readonly PreviewActivity[];
  saveActivities(items: readonly PreviewActivity[]): void;
  template: PreviewActivityTemplate | undefined;
  saveTemplate(template: PreviewActivityTemplate): void;
} | null>(null);

export function PreviewActivityPlanningProvider({ children }: { children: ReactNode }) {
  const { access, viewer, reviews } = usePreviewAccount();
  const gameRestricted = reviews.standing.restricted;
  const host = access.canHost ? (viewer.accountId ?? access.viewer) : null;
  const [all, setActivities] = useState<readonly PreviewActivity[]>(() => [
    ...previewActivities,
    ...activityLifecycleExamples
  ]);
  const activities = all.map((item) => ({ ...item, owned: ownsActivity(item, host) }));
  const [template, saveTemplate] = useViewerState<PreviewActivityTemplate | undefined>(() => undefined);
  return (
    <ActivityPlanning.Provider
      value={{
        activities,
        gameRestricted,
        template: host ? template : undefined,
        saveTemplate: (value) => host && saveTemplate(value),
        saveActivities: (items) =>
          host &&
          setActivities((current) => {
            const byId = new Map(current.map((activity) => [activity.id, activity]));
            for (const item of items) {
              const prior = byId.get(item.id);
              if (!prior && item.scene === 'GAME' && gameRestricted) continue;
              if (!prior || ownsActivity(prior, host)) byId.set(item.id, { ...item, creatorId: host });
            }
            return Array.from(byId.values());
          })
      }}
    >
      {children}
    </ActivityPlanning.Provider>
  );
}

export function usePreviewActivityPlanning() {
  const planning = useContext(ActivityPlanning);
  if (!planning) throw new Error('Missing preview activity planning provider');
  return planning;
}
