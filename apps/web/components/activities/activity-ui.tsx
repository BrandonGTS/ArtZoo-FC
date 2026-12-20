'use client';

import Image from 'next/image';
import { Card } from 'antd';
import type { SeatRequirement } from '@artzoo/domain';
import { JOBS } from '../members/job-catalog';
import tank from './assets/tank.png';
import healer from './assets/healer.png';
import damage from './assets/damage.png';
import any from './assets/any.png';
import './activities.css';

export const roles = [
  { value: 'TANK', label: '防护', icon: tank },
  { value: 'HEALER', label: '治疗', icon: healer },
  { value: 'DAMAGE', label: '输出', icon: damage }
] as const;
export const anyIcon = any;
export function requirementLabel(value: SeatRequirement | null) {
  if (!value) return '空位';
  return value.kind === 'ANY'
    ? '不限'
    : value.kind === 'JOB'
      ? value.job
      : roles.find((role) => role.value === value.role)!.label;
}
export function RequirementIcon({ value }: { value: SeatRequirement | null }) {
  if (!value) return null;
  const icon =
    value.kind === 'ANY'
      ? any
      : value.kind === 'ROLE'
        ? roles.find((role) => role.value === value.role)!.icon
        : JOBS.find((job) => job.name === value.job)?.icon;
  return icon ? <Image src={icon} alt="" width={24} height={24} unoptimized /> : null;
}
export function ActivityPaper({
  children,
  className = ''
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card
      variant="borderless"
      classNames={{
        root: `paper-panel paper-activity activity-paper ${className}`,
        body: 'activity-paper-body'
      }}
    >
      {children}
    </Card>
  );
}
