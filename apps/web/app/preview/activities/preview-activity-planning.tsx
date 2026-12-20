'use client';

import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { usePreviewAccount } from '../profile/preview-account';
import { ownsActivity } from './activities-preview-data';
import { unavailableSchedule } from './activity-session';

function usePlanning() {
  const { access, reviews } = usePreviewAccount();
  const host = access.canHost ? access.accountId : null;
  const schedule = unavailableSchedule;
  const gameRestricted = reviews.available && reviews.standing.restricted;
  const { register, move, withdraw, records, saveActivities, writeError } = schedule;
  const activities = schedule.items.map((item) => ({ ...item, owned: ownsActivity(item, host) }));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const update = () => setNow(Date.now());
    const timer = window.setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  return {
    activities,
    now,
    writeError,
    saveActivities,
    gameRestricted,
    template: schedule.template,
    saveTemplate: schedule.saveTemplate,
    registrations: {
      register,
      move,
      withdraw,
      records,
      gameRestricted
    }
  };
}

const ActivityPlanning = createContext<ReturnType<typeof usePlanning> | null>(null);
export function PreviewActivityPlanningProvider({ children }: { children: ReactNode }) {
  const plan = usePlanning();
  return <ActivityPlanning.Provider value={plan}>{children}</ActivityPlanning.Provider>;
}

export function usePreviewActivityPlanning() {
  const planning = useContext(ActivityPlanning);
  if (!planning) throw new Error('Missing activity planning provider');
  return planning;
}
