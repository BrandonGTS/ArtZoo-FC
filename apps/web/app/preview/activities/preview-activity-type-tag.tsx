'use client';

import { ConfigProvider } from 'antd';
import { ActivityTypeTag } from '../../../components/activities/activity-type-tag';
import type { PreviewActivity } from './activities-preview-data';

export default function PreviewActivityTypeTag({ mode, scene }: Pick<PreviewActivity, 'mode' | 'scene'>) {
  return (
    <ConfigProvider>
      <ActivityTypeTag mode={mode} scene={scene} />
    </ConfigProvider>
  );
}
