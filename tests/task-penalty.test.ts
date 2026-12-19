import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  STAR_FREEZE_THRESHOLD,
  TASK_EXTENSION_REFUND_REASON,
  TASK_OVERDUE_CRON_REASON,
  TASK_REJECT_PENALTY_REASON,
  computeCronPenaltyRefund,
  isBalanceCritical,
  shouldResetPenaltyOnDeadlineEdit,
  shouldStampPenaltyOnReject,
} from '../src/lib/task-penalty';

const root = join(__dirname, '..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');

test('shouldResetPenaltyOnDeadlineEdit re-arms only for non-done tasks moved to a new future deadline', () => {
  const now = '2026-12-18T14:54:51.000Z';
  const oldDeadline = '2026-12-14T10:00:00.000Z';
  const futureDeadline = '2026-12-19T10:00:00.000Z';

  // Exact Shaxriyor scenario: rejected task given a new future deadline.
  assert.equal(
    shouldResetPenaltyOnDeadlineEdit({
      status: 'in_progress',
      oldDeadline,
      newDeadline: futureDeadline,
      now,
    }),
    true,
  );

  // Pending task with an earlier cron fine extended into the future.
  assert.equal(
    shouldResetPenaltyOnDeadlineEdit({
      status: 'pending',
      oldDeadline: '2026-12-17T19:01:00.000Z',
      newDeadline: '2026-12-21T19:01:00.000Z',
      now,
    }),
    true,
  );

  // Title/description edit without changing the deadline must NOT re-arm.
  assert.equal(
    shouldResetPenaltyOnDeadlineEdit({
      status: 'in_progress',
      oldDeadline,
      newDeadline: oldDeadline,
      now,
    }),
    false,
  );

  // Moving deadline to a time that is still in the past must NOT re-arm.
  assert.equal(
    shouldResetPenaltyOnDeadlineEdit({
      status: 'in_progress',
      oldDeadline,
      newDeadline: '2026-12-18T10:00:00.000Z',
      now,
    }),
    false,
  );

  // Editing a completed task never re-arms.
  assert.equal(
    shouldResetPenaltyOnDeadlineEdit({
      status: 'done',
      oldDeadline,
      newDeadline: futureDeadline,
      now,
    }),
    false,
  );
});

test('shouldStampPenaltyOnReject stamps only when the deadline has already passed', () => {
  const now = '2026-12-14T12:42:59.000Z';

  // Rejected BEFORE deadline: upcoming deadline must remain armed.
  assert.equal(
    shouldStampPenaltyOnReject({ deadline: '2026-12-15T10:00:00.000Z', now }),
    false,
  );

  // Rejected AFTER deadline: stamp so the overdue cron does not double-fine 2 minutes later.
  assert.equal(
    shouldStampPenaltyOnReject({ deadline: '2026-12-14T10:00:00.000Z', now }),
    true,
  );

  // Exact boundary (deadline === now): treated as already passed.
  assert.equal(shouldStampPenaltyOnReject({ deadline: now, now }), true);
});

test('computeCronPenaltyRefund refunds only unrefunded overdue-cron fines and never rejection fines', () => {
  // Single cron fine, not yet refunded.
  assert.equal(
    computeCronPenaltyRefund([{ delta: -50, reason: TASK_OVERDUE_CRON_REASON }]),
    50,
  );

  // Already refunded once -> idempotent 0.
  assert.equal(
    computeCronPenaltyRefund([
      { delta: -50, reason: TASK_OVERDUE_CRON_REASON },
      { delta: 50, reason: TASK_EXTENSION_REFUND_REASON },
    ]),
    0,
  );

  // Rejection penalty is a quality fine and must NEVER be refunded.
  assert.equal(
    computeCronPenaltyRefund([{ delta: -50, reason: TASK_REJECT_PENALTY_REASON }]),
    0,
  );

  // Mixed ledger: rejection fine stays, cron fine is refunded, reward ignored.
  assert.equal(
    computeCronPenaltyRefund([
      { delta: -50, reason: TASK_REJECT_PENALTY_REASON },
      { delta: -90, reason: TASK_OVERDUE_CRON_REASON },
      { delta: 80, reason: 'Vazifa bajarildi' },
    ]),
    90,
  );

  // Empty ledger -> 0.
  assert.equal(computeCronPenaltyRefund([]), 0);
});

test('isBalanceCritical enforces the -20 auto-freeze threshold', () => {
  assert.equal(STAR_FREEZE_THRESHOLD, -20);
  assert.equal(isBalanceCritical(-19), false);
  assert.equal(isBalanceCritical(-20), true);
  assert.equal(isBalanceCritical(-69), true);
  assert.equal(isBalanceCritical(0), false);
});

test('static guardrails: task penalty re-arming and instant freeze invariants hold', () => {
  const tasksSrc = read('src/lib/actions/tasks.ts');
  assert.match(tasksSrc, /star_penalty_applied_at = case/);
  assert.match(tasksSrc, /deadline is distinct from \$\{parsed\.data\.deadline\}::timestamptz/);
  assert.match(tasksSrc, /computeCronPenaltyRefund/);

  const starsWriteSrc = read('src/lib/stars-write.ts');
  assert.match(starsWriteSrc, /for update/i);
  assert.match(starsWriteSrc, /sessions_revoked_at = date_trunc\('second', now\(\)\)/);
  assert.match(starsWriteSrc, /revokeUserSessions\(userId,\s*\{\s*stampDb:\s*false\s*\}\)/);

  const authSrc = read('src/lib/actions/auth.ts');
  assert.match(authSrc, /frozen_reason === 'star_balance' \? 'accountFrozenStars' : 'accountDeactivated'/);

  const navBadgesSrc = read('src/lib/actions/nav-badges.ts');
  assert.match(navBadgesSrc, /kickoutReason/);
  assert.match(navBadgesSrc, /starFrozen/);

  const navCtxSrc = read('src/components/app-shell/nav-badges-context.tsx');
  assert.match(navCtxSrc, /kickoutReason/);
  assert.match(navCtxSrc, /window\.location\.replace/);

  const staffSrc = read('src/lib/actions/staff.ts');
  assert.match(staffSrc, /bumpNavBadgeSignal\(parsed\.data\.id\)/);
});
