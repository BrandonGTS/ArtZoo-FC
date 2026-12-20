import type {
  PreviewAttendanceResult,
  PreviewSingleGameActivity
} from '../activities/activities-preview-data';
import type { RecordItem, Standing } from './penalties';
import { attendanceFor, latest, pointChange, resultsFor, reviewNotice, type Review } from './reviews';

type ReviewWrites = {
  submit(item: RecordItem, reason: string): boolean;
  correct(
    activity: PreviewSingleGameActivity,
    seat: number,
    status: PreviewAttendanceResult,
    reason: string
  ): boolean;
  resolve(review: Review, approved: boolean, reason: string): boolean;
};

// A missing service cannot confirm an appeal or make a local change to someone's balance.
const unavailable: ReviewWrites = {
  submit: () => false,
  correct: () => false,
  resolve: () => false
};

export function useReviews(member: string | null = null, admin = false) {
  const list: Review[] = [];
  const standing: Standing = { items: [], points: 0, total: 0, completed: 0, revoked: 0, restricted: false };
  const results = resultsFor(list, member);
  return {
    available: false,
    standing,
    results,
    queue: admin ? list : [],
    ...unavailable,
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
      const points = standing.points;
      return { points, next: approve ? Math.max(0, points + pointChange(review.record)) : points };
    },
    attendance(activityId: string, seat: number) {
      return attendanceFor(list, member, activityId, seat);
    },
    notices(now: number) {
      return results.map((r) => reviewNotice(r, now));
    }
  };
}
