import 'server-only';
import { sql } from '@/lib/db/client';
import { LEAVE_AWAY_KINDS, awayTester, taskLeaveConflict, type LeaveKind, type LeaveSpan } from '@/lib/hr-leave';
import { tashkentDayKey } from '@/lib/time';

export { awayTester, taskLeaveConflict, fmtLeaveRange, fmtLeaveDots } from '@/lib/hr-leave';
export type { LeaveSpan } from '@/lib/hr-leave';

/** Approved vacation / sick / day-off spans overlapping [from, to] (Tashkent
 * day keys, inclusive), optionally for some people only. Computed at read
 * time from leave_requests, so a cancelled or reopened leave stops counting
 * at once. Fail-safe like work-calendar.ts: on any error nobody is away and
 * the old rules hold. */
export async function loadAwaySpans(from: string, to: string, userIds?: readonly string[]): Promise<LeaveSpan[]> {
  if (userIds && userIds.length === 0) return [];
  try {
    const rows = await sql<{ user_id: string; from_day: string; to_day: string; kind: LeaveKind }[]>`
      select user_id, from_day::text as from_day, to_day::text as to_day, kind::text as kind
      from leave_requests
      where status = 'approved'
        and kind::text in ${sql([...LEAVE_AWAY_KINDS])}
        and from_day <= ${to}::date and to_day >= ${from}::date
        ${userIds ? sql`and user_id in ${sql([...userIds])}` : sql``}`;
    return rows.map((r) => ({ userId: r.user_id, from: r.from_day, to: r.to_day, kind: r.kind }));
  } catch {
    return [];
  }
}

/** The approved away span covering `day` for this person, or null. */
export async function awayOn(userId: string, day: string = tashkentDayKey()): Promise<LeaveSpan | null> {
  return awayTester(await loadAwaySpans(day, day, [userId]))(userId, day);
}

/** Server check before giving `userId` a task due `deadlineDay` (null = no
 * deadline): the blocking away span, or null. */
export async function assigneeLeaveConflict(userId: string, deadlineDay: string | null): Promise<LeaveSpan | null> {
  const today = tashkentDayKey();
  const to = deadlineDay && deadlineDay > today ? deadlineDay : today;
  return taskLeaveConflict(await loadAwaySpans(today, to, [userId]), userId, today, deadlineDay);
}
