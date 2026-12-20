'use client';
import { BrowserInputPolicy } from './browser-input-policy';

import { ConfigProvider } from 'antd';
import { UserOperationProvider } from './user-operation-provider';
import zhCN from 'antd/locale/zh_CN';
// DatePicker derives month names from Day.js, separately from AntD's UI locale.
import 'dayjs/locale/zh-cn';
import ControlFocusProvider from './control-focus-provider';

import { AuthSessionProvider } from './auth-session';
import SiteHelpProvider from './site-help/site-help-provider';
import DemoBootstrap from './site-help/demo-bootstrap';
import { QuickLinksStateProvider } from './quick-links/quick-links-state';
import { MessageStateProvider } from './messages/message-state';
import { ActivityEditFeedbackProvider } from './activities/activity-edit-feedback';

// Shared visual foundation and server-backed account session.
import { artzooTheme } from './astra-theme';
export { artzooTheme };

export default function Providers({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <ConfigProvider locale={zhCN} theme={artzooTheme} button={{ autoInsertSpace: false }}>
      <UserOperationProvider>
        <BrowserInputPolicy />
        <ControlFocusProvider />
        <AuthSessionProvider>
          <SiteHelpProvider>
            <MessageStateProvider>
              <ActivityEditFeedbackProvider>
                <DemoBootstrap>
                  <QuickLinksStateProvider>{children}</QuickLinksStateProvider>
                </DemoBootstrap>
              </ActivityEditFeedbackProvider>
            </MessageStateProvider>
          </SiteHelpProvider>
        </AuthSessionProvider>
      </UserOperationProvider>
    </ConfigProvider>
  );
}
