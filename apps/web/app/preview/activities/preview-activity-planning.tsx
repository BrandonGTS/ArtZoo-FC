'use client';

import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { usePreviewAccount } from '../profile/preview-account';
import { activityChanged } from './activity-client';

function usePlanning() {
  const { reviews, access } = usePreviewAccount();
  const gameRestricted = reviews.available && reviews.standing.restricted;
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: number;
    const update = () => {
      window.clearTimeout(timer);
      const time = Date.now();
      setNow(time);
      timer = window.setTimeout(update, 60_000 - (time % 60_000));
    };
    timer = window.setTimeout(update, 60_000 - (Date.now() % 60_000));
    document.addEventListener('visibilitychange', update);
    window.addEventListener(activityChanged, update);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener(activityChanged, update);
    };
  }, []);
  return { now, gameRestricted, scoresUnavailable: access.signed && !reviews.available };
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
