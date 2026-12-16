import PreviewAccountDialog from './account/preview-account-dialog';
import { PreviewIdentityProvider } from './profile/preview-identity';
import { PreviewAccountProvider } from './profile/preview-account';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import ActivitiesPreviewContent from './activities/activities-preview-content';
import { PreviewActivityPlanningProvider } from './activities/preview-activity-planning';
import { PreviewActivityRegistrationProvider } from './activities/preview-activity-registrations';
import { PreviewAlbums } from './album/preview-albums';
import AlbumPreviewContent from './album/album-preview-content';
import { DailySession } from './daily/daily-preview-feed';
import DailyPreviewContent from './daily/daily-preview-content';
import { GuestTicketProvider } from './lotteries/preview-tickets';
import PreviewContent from './home/preview-content';
import PreviewNavigation from './home/preview-navigation';

export default function PreviewLayout({ children }: { children: ReactNode }) {
  if (process.env.NODE_ENV !== 'development') notFound();

  const preview = (
    <PreviewActivityRegistrationProvider>
      <PreviewActivityPlanningProvider>
        <PreviewNavigation
          placeholder={<PreviewContent incoming />}
          pagePreviews={{
            daily: <DailyPreviewContent />,
            activities: <ActivitiesPreviewContent />,
            album: <AlbumPreviewContent />
          }}
        >
          {children}
        </PreviewNavigation>
      </PreviewActivityPlanningProvider>
    </PreviewActivityRegistrationProvider>
  );
  return (
    <PreviewIdentityProvider>
      <PreviewAccountProvider>
        <PreviewAccountDialog />
        <GuestTicketProvider>
          <PreviewAlbums>
            <DailySession>{preview}</DailySession>
          </PreviewAlbums>
        </GuestTicketProvider>
      </PreviewAccountProvider>
    </PreviewIdentityProvider>
  );
}
