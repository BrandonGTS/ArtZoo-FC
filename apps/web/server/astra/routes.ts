import { managementDesk } from './management/desk';
import { robotSettings } from './qq/groups';
import { qqAccount } from './qq/account';
import { lotteries } from './lotteries/endpoints';
import { lifecycle } from './management/lifecycle';
import { appealWrites } from './scores/appeals';
import { reviewReads } from './scores/reviews';
import { scoreReads } from './scores/read';
import { attendanceCommands } from './scores/attendance';
import { activityBookings } from './activities/booking';
import { activityPeople } from './activities/personal';
import { activityPublishing } from './activities/publish';
import { activityTemplates } from './activities/templates';
import { activityReads } from './activities/read';
import { albumFeatures } from './albums/featured';
import { albumWrites } from './albums/service';
import { albumReads } from './albums/read';
import { wishWrites } from './wishes/service';
import { wishReads } from './wishes/read';
import { dailyReads } from './daily/read';
import { dailyWrites } from './daily/service';
import { contacts } from './management/contacts';
import { announcements } from './management/announcements';
import { greetings } from './greetings';
import { notificationCommands } from './messages/service';
import { profiles } from './profiles';
import { mediaCommands } from './media/commands';
import { managementMembers } from './management/members';
import { invitations } from './auth/invitations';
import { codes } from './auth/sms';
import { accessRecovery } from './auth/recovery';
import { authentication } from './auth/service';
import { reject, type Registry } from './contract';

export const endpoints: Registry = {
  ...managementDesk,
  ...robotSettings,
  ...qqAccount,
  ...lotteries,
  ...lifecycle,
  ...appealWrites,
  ...reviewReads,
  ...scoreReads,
  ...attendanceCommands,
  ...activityBookings,
  ...activityPeople,
  ...activityPublishing,
  ...activityTemplates,
  ...activityReads,
  ...albumFeatures,
  ...albumWrites,
  ...albumReads,
  ...wishWrites,
  ...wishReads,
  ...dailyReads,
  ...dailyWrites,
  ...contacts,
  ...announcements,
  ...greetings,
  ...notificationCommands,
  ...profiles,
  ...mediaCommands,
  ...managementMembers,
  ...authentication,
  ...invitations,
  ...codes,
  ...accessRecovery,
  'system/ready': {
    access: 'public',
    async run(tx) {
      if (!(await tx.astraSystem.findUnique({ where: { marker: 'astra' } })))
        reject('SERVICE_UNAVAILABLE', '服务暂时不可用。', 503);
      return { ready: true };
    }
  }
};
