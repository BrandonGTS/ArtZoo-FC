'use client';

import { usePreviewAccount } from '../profile/preview-account';
import { useViewerState } from '../profile/preview-identity';
import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';
import {
  activityLifecycleExamples,
  previewActivities,
  type PreviewActivity
} from './activities-preview-data';
import type { PreviewActivityTemplate } from './preview-activity-draft';

const examples = [...previewActivities, ...activityLifecycleExamples];

const ActivityPlanning = createContext<{
  activities: readonly PreviewActivity[];
  saveActivities(items: readonly PreviewActivity[]): void;
  template: PreviewActivityTemplate | undefined;
  saveTemplate(template: PreviewActivityTemplate): void;
} | null>(null);

export function PreviewActivityPlanningProvider({ children }: { children: ReactNode }) {
  const { access } = usePreviewAccount();
  const [all, setActivities] = useState<readonly PreviewActivity[]>(examples);
  const activities = useMemo(
    () => (access.canHost ? all : all.map((activity) => ({ ...activity, owned: false }))),
    [all, access.canHost]
  );
  const [template, saveTemplate] = useViewerState<PreviewActivityTemplate | undefined>(() => undefined);
  return (
    <ActivityPlanning.Provider
      value={{
        activities,
        template: access.canHost ? template : undefined,
        saveTemplate: (value) => {
          if (access.canHost) saveTemplate(value);
        },
        saveActivities: (items) =>
          access.canHost &&
          setActivities((current) => {
            const byId = new Map(current.map((activity) => [activity.id, activity]));
            for (const activity of items) byId.set(activity.id, activity);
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
