'use client';

import type { DutyGroupKey } from '@artzoo/domain';
import { ConfigProvider, Tabs } from 'antd';
import type { ReactNode } from 'react';
import { artzooTheme } from '../../../components/astra-theme';
import type { PreviewActivitySeat } from './activities-preview-data';
import styles from './activity-detail-dialog.module.css';
import tabs from '../../../components/collection-controls.module.css';

const teams = ['A', 'B', 'C'] as const;
const seatsPerTeam = 8;

function seatTeam(seats: readonly PreviewActivitySeat[], index: number): DutyGroupKey | undefined {
  if (seats.length !== teams.length * seatsPerTeam) return undefined;
  return seats[index]?.groupKey ?? undefined;
}

export function previewSeatLabel(seats: readonly PreviewActivitySeat[], seatNumber: number) {
  const index = seatNumber - 1;
  const team = seatTeam(seats, index);
  if (!team) return `席位 ${seatNumber}`;

  const teamSeatNumber =
    seats.slice(0, index).filter((_, previous) => seatTeam(seats, previous) === team).length + 1;
  return `${team} 队 · 席位 ${teamSeatNumber}`;
}

type NumberedSeat = { seat: PreviewActivitySeat; seatNumber: number };

export default function PreviewActivityTeamTabs({
  seats,
  label,
  ownSeatNumber,
  children
}: {
  seats: readonly PreviewActivitySeat[];
  label: string;
  ownSeatNumber?: number;
  children(seats: readonly NumberedSeat[]): ReactNode;
}) {
  const numberedSeats = seats.map((seat, index) => ({ seat, seatNumber: index + 1 }));
  if (seats.length !== teams.length * seatsPerTeam || seats.some((seat) => !seat.groupKey))
    return children(numberedSeats);

  return (
    <ConfigProvider theme={artzooTheme}>
      <Tabs
        aria-label={label}
        className={styles.teamTabs + ' ' + tabs.tabControl}
        defaultActiveKey={ownSeatNumber ? seatTeam(seats, ownSeatNumber - 1) : teams[0]}
        tabBarGutter={0}
        animated={false}
        destroyOnHidden
        items={teams.map((team) => ({
          key: team,
          label: team + ' 队',
          children: children(
            numberedSeats.filter(({ seatNumber }) => seatTeam(seats, seatNumber - 1) === team)
          )
        }))}
      />
    </ConfigProvider>
  );
}
