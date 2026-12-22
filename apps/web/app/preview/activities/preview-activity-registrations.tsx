'use client';

import { type PreviewActivity, type PreviewRegistration } from './activities-preview-data';
import { usePreviewActivityPlanning } from './preview-activity-planning';
import { blockNewGame, previewActivityStatus } from './registration-rules';
export { previewActivitySeats } from './activities-preview-data';
export * from './registration-rules';

export function usePreviewActivityRegistration(activity: PreviewActivity) {
  const { gameRestricted, scoresUnavailable } = usePreviewActivityPlanning();
  const registration = activity.canceled ? undefined : activity.registration;
  return {
    roster: activity,
    registration,
    registeredCount: activity.registeredCount,
    withdrawn: !!activity.withdrawn,
    blocked: blockNewGame(activity.scene, !!registration, gameRestricted, scoresUnavailable)
  };
}

export type PersonalActivity = {
  activity: PreviewActivity;
  registration?: PreviewRegistration;
  wasRegistered: boolean;
  withdrawn: boolean;
  registeredCount: number;
  status: ReturnType<typeof previewActivityStatus>;
};
