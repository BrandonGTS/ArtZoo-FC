import { usePathname, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import type {
  PreviewAttendanceResult,
  PreviewSingleGameActivity
} from '../activities/activities-preview-data';
import { penaltiesPath } from '../preview-pages';
import { previewScenario, type RecordItem, type Scenario } from './penalties';
import {
  attendanceFor,
  decide,
  includeExamples,
  initialReviews,
  latest,
  pointChange,
  requestAttendance,
  requestPenalty,
  resultsFor,
  reviewNotice,
  reviewQueue,
  standingFor,
  type Review
} from './reviews';

export function useReviews(member: string | null, admin: boolean, name: string, demo: boolean) {
  const [list, update] = useState(() => initialReviews(demo));
  const [scenarios, remember] = useState<Record<string, Scenario>>({});
  const path = usePathname();
  const state = useSearchParams().get('state');
  const scenario = (member && scenarios[member]) || 'normal';
  const selected = state ? previewScenario(state) : scenario;
  if (member && path === penaltiesPath && scenarios[member] !== selected) {
    remember({ ...scenarios, [member]: selected });
    if (!demo || selected !== 'normal') update(includeExamples(list, member, selected));
  }
  const results = resultsFor(list, member);
  const queue = reviewQueue(list, admin, scenarios);
  return {
    scenario,
    standing: standingFor(list, member ?? '', member ? scenario : 'empty'),
    queue,
    recipient: demo ? queue.find((r) => r.notifiedAt !== undefined)?.member : undefined,
    results,
    last(id: string) {
      return member ? latest(list, member, id) : undefined;
    },
    history(review: Review) {
      if (!admin && review.member !== member) return [];
      return list
        .slice(list.indexOf(review) + 1)
        .filter((r) => r.member === review.member && r.record.id === review.record.id);
    },
    points(review: Review, approve = false) {
      const state = 'seat' in review.record ? (scenarios[review.member] ?? 'normal') : review.record.scenario;
      const { points, balance } = standingFor(list, review.member, state);
      return { points, next: approve ? Math.max(0, balance + pointChange(review.record)) : points };
    },
    submit(item: RecordItem, reason: string) {
      if (member) update((current) => requestPenalty(current, member, item, reason));
    },
    correct(
      activity: PreviewSingleGameActivity,
      seat: number,
      status: PreviewAttendanceResult,
      reason: string
    ) {
      if (member) update((current) => requestAttendance(current, member, activity, seat, status, reason));
    },
    attendance(activityId: string, seat: number) {
      return attendanceFor(list, member, activityId, seat);
    },
    resolve(review: Review, approved: boolean, reason: string) {
      const now = Date.now();
      update((current) => decide(current, review.id, admin, name, approved, reason, now));
    },
    notices(now: number) {
      return results.map((r) => reviewNotice(r, now));
    }
  };
}
