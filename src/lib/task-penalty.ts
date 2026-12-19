/**
 * Pure, DB-free rules and shared constants for task star penalties and the
 * critical star-balance auto-freeze threshold.
 *
 * Kept free of `server-only` and DB imports so unit tests (`npm test`) can
 * verify every boundary directly without Postgres.
 */

/** A star balance at or below this locks the staff account out automatically. */
export const STAR_FREEZE_THRESHOLD = -20;

/** Ledger reason written by `/api/cron/task-overdue-penalties`. */
export const TASK_OVERDUE_CRON_REASON = 'Deadline bilan ishlanmagani uchun';

/** Ledger reason written by `settleTaskStars` when a task finishes late. */
export const TASK_LATE_COMPLETE_REASON = 'Vazifa kech bajarildi';

/** Ledger reason written by `rejectTaskAction` when a submission is rejected. */
export const TASK_REJECT_PENALTY_REASON = 'Vazifa rad etildi';

/** Ledger reason written by `settleTaskStars` when a stale cron penalty is
 * refunded after a deadline extension and on-time completion. */
export const TASK_EXTENSION_REFUND_REASON =
  'Muddat uzaytirilgani uchun avval yechilgan jarima qaytarildi';

function toEpochMs(value: Date | string | number): number {
  if (typeof value === 'number') return value;
  return value instanceof Date ? value.getTime() : Date.parse(value);
}

/**
 * Whether editing a task's deadline should clear `star_penalty_applied_at`
 * (and re-open `star_penalty` for editing).
 *
 * Re-arms ONLY when the task is still not `done`, the deadline genuinely
 * changed, and the new deadline lies strictly in the future (`> now`).
 * Fixing a typo on an already-overdue task or backdating a deadline never
 * re-arms an old fine.
 */
export function shouldResetPenaltyOnDeadlineEdit({
  status,
  oldDeadline,
  newDeadline,
  now,
}: {
  status: string;
  oldDeadline: Date | string | number;
  newDeadline: Date | string | number;
  now: Date | string | number;
}): boolean {
  if (status === 'done') return false;
  const oldMs = toEpochMs(oldDeadline);
  const newMs = toEpochMs(newDeadline);
  const nowMs = toEpochMs(now);
  if (!Number.isFinite(oldMs) || !Number.isFinite(newMs) || !Number.isFinite(nowMs)) {
    return false;
  }
  return newMs !== oldMs && newMs > nowMs;
}

/**
 * Whether rejecting a submitted task should stamp `star_penalty_applied_at`.
 *
 * A rejection penalty (`TASK_REJECT_PENALTY_REASON`) is a quality fine, not a
 * deadline fine. When the deadline is still in the future (`deadline > now`),
 * `star_penalty_applied_at` must stay NULL so the upcoming deadline stays
 * armed if the assignee misses it. When the deadline has ALREADY passed
 * (`deadline <= now`), stamping prevents the 15-minute overdue cron from
 * immediately firing a second fine for that same expired deadline; if the CEO
 * later sets a new future deadline, `updateTaskAction` re-arms it.
 */
export function shouldStampPenaltyOnReject({
  deadline,
  now,
}: {
  deadline: Date | string | number;
  now: Date | string | number;
}): boolean {
  const deadlineMs = toEpochMs(deadline);
  const nowMs = toEpochMs(now);
  if (!Number.isFinite(deadlineMs) || !Number.isFinite(nowMs)) return false;
  return deadlineMs <= nowMs;
}

/**
 * Computes the positive star amount to refund when a task finishes on time
 * after an earlier deadline extension.
 *
 * Only overdue-cron charges (`TASK_OVERDUE_CRON_REASON`) and prior extension
 * refunds (`TASK_EXTENSION_REFUND_REASON`) are summed. Rejection fines
 * (`TASK_REJECT_PENALTY_REASON`), rewards, and manual adjustments are ignored.
 * Idempotent: once refunded, the net sum is `0`, so the refund is `0`.
 */
export function computeCronPenaltyRefund(
  rows: readonly { delta: number; reason: string | null }[],
): number {
  let net = 0;
  for (const row of rows) {
    if (
      row.reason === TASK_OVERDUE_CRON_REASON ||
      row.reason === TASK_EXTENSION_REFUND_REASON
    ) {
      net += row.delta;
    }
  }
  return net < 0 ? -net : 0;
}

/** True when a staff member's star balance has reached or breached the auto-freeze threshold. */
export function isBalanceCritical(balance: number): boolean {
  return balance <= STAR_FREEZE_THRESHOLD;
}
