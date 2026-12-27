export const loadDaily = () => import('./daily/daily-preview-content');
export const loadAlbum = () => import('./album/album-preview-content');
export const loadActivities = () => import('./activities/activities-preview-content');

export function preparePage(id: string) {
  const load =
    id === 'album'
      ? loadAlbum
      : id === 'daily'
        ? loadDaily
        : id === 'activities'
          ? loadActivities
          : undefined;
  void load?.().catch(() => {
    // Navigation will retry if speculative loading fails.
  });
}
