/**
 * Ta'tilda = ishda emas (owner 2026-12-15): on approved vacation / sick /
 * day-off days nothing is demanded from the person — no checklist, no new
 * task, no reminder or penalty — and it is all computed at read time from
 * leave_requests, so a cancelled or reopened leave brings everything back.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  LEAVE_AWAY_KINDS,
  awayTester,
  dayAfter,
  fmtDayLongFor,
  fmtLeaveDots,
  fmtLeaveRange,
  taskLeaveConflict,
  type LeaveSpan,
} from '../src/lib/hr-leave';

const U = 'u-1';
const span = (over: Partial<LeaveSpan> = {}): LeaveSpan => ({ userId: U, from: '2026-12-16', to: '2026-12-20', kind: 'vacation', ...over });

test('away kinds: vacation, sick and day off — remote is a work day', () => {
  assert.deepEqual([...LEAVE_AWAY_KINDS].sort(), ['day_off', 'sick', 'vacation']);
});

test('awayTester: inclusive bounds', () => {
  const away = awayTester([span()]);
  assert.equal(away(U, '2026-12-15'), null);
  assert.equal(away(U, '2026-12-16')?.kind, 'vacation');
  assert.equal(away(U, '2026-12-18')?.to, '2026-12-20');
  assert.equal(away(U, '2026-12-20')?.from, '2026-12-16');
  assert.equal(away(U, '2026-12-21'), null);
  assert.equal(away('someone-else', '2026-12-18'), null);
});

test('awayTester: sick and day off count, remote does not', () => {
  assert.ok(awayTester([span({ kind: 'sick' })])(U, '2026-12-17'));
  assert.ok(awayTester([span({ kind: 'day_off', from: '2026-12-17', to: '2026-12-17' })])(U, '2026-12-17'));
  assert.equal(awayTester([span({ kind: 'remote' })])(U, '2026-12-17'), null);
});

test('awayTester: only approved leave counts (pending / rejected / cancelled do not)', () => {
  assert.ok(awayTester([span({ status: 'approved' })])(U, '2026-12-17'));
  for (const status of ['pending', 'rejected', 'cancelled'] as const) {
    assert.equal(awayTester([span({ status })])(U, '2026-12-17'), null, status);
  }
});

test('awayTester: an inverted span is ignored', () => {
  assert.equal(awayTester([span({ from: '2026-12-20', to: '2026-12-16' })])(U, '2026-12-18'), null);
});

test('taskLeaveConflict: away today or deadline inside the leave blocks; after the leave is fine', () => {
  const spans = [span()];
  // Deadline inside the leave.
  assert.ok(taskLeaveConflict(spans, U, '2026-12-14', '2026-12-18'));
  assert.ok(taskLeaveConflict(spans, U, '2026-12-14', '2026-12-16'));
  assert.ok(taskLeaveConflict(spans, U, '2026-12-14', '2026-12-20'));
  // Before / after it.
  assert.equal(taskLeaveConflict(spans, U, '2026-12-14', '2026-12-15'), null);
  assert.equal(taskLeaveConflict(spans, U, '2026-12-14', '2026-12-21'), null);
  // Away today, whatever the deadline.
  assert.ok(taskLeaveConflict(spans, U, '2026-12-17', '2026-12-25'));
  assert.ok(taskLeaveConflict(spans, U, '2026-12-17', null));
  // Remote / cancelled never block.
  assert.equal(taskLeaveConflict([span({ kind: 'remote' })], U, '2026-12-17', '2026-12-18'), null);
  assert.equal(taskLeaveConflict([span({ status: 'cancelled' })], U, '2026-12-17', '2026-12-18'), null);
});

test('leave labels', () => {
  assert.equal(fmtLeaveRange('2026-12-16', '2026-12-20'), '16–20 dek');
  assert.equal(fmtLeaveRange('2026-11-28', '2026-12-03'), '28 noy – 3 dek');
  assert.equal(fmtLeaveRange('2026-12-16', '2026-12-16'), '16 dek');
  assert.equal(fmtLeaveDots('2026-12-16', '2026-12-20'), '16.12 – 20.12');
  assert.equal(dayAfter('2026-12-31'), '2027-01-01');
  assert.equal(fmtDayLongFor('uz', dayAfter('2026-12-20')), '21-dekabr');
});

const read = (p: string) => readFileSync(p, 'utf8');

test('every place that demands something from a person checks approved leave', () => {
  const files = [
    'src/lib/checklist-stats.ts',
    'src/lib/progress-board-data.ts',
    'src/app/[locale]/(app)/task-tracker/page.tsx',
    'src/app/[locale]/(app)/dashboard/page.tsx',
    'src/app/[locale]/(app)/tasks/page.tsx',
    'src/lib/actions/tasks.ts',
    'src/lib/actions/issues.ts',
    'src/app/api/cron/checklist-report/route.ts',
    'src/app/api/cron/task-deadline-reminders/route.ts',
    'src/app/api/cron/task-overdue-penalties/route.ts',
    'src/app/api/cron/kpi-reminders/route.ts',
    'src/app/api/cron/goals-reminders/route.ts',
    'src/app/api/cron/goals-report/route.ts',
    'src/app/api/cron/lesson-plan-check/route.ts',
    'src/app/api/cron/hr-reminders/route.ts',
  ];
  for (const f of files) assert.ok(read(f).includes("from '@/lib/leave-days'"), `${f} must use the leave helper`);
});

test('task create / edit refuse an assignee on leave', () => {
  const src = read('src/lib/actions/tasks.ts');
  assert.ok(src.includes("error: 'assigneeOnLeave'"));
  // Both assignTaskAction and updateTaskAction.
  assert.ok((src.match(/await leaveBlock\(/g) ?? []).length >= 2, 'assign + update must both check');
  // The late-completion fine is excused when the deadline fell inside the leave.
  assert.ok(src.includes('excusedByLeave'));
});

test('the leave loader reads approved away kinds only, fail-safe', () => {
  const src = read('src/lib/leave-days.ts');
  assert.ok(src.includes("status = 'approved'"));
  assert.ok(src.includes('LEAVE_AWAY_KINDS'));
  assert.ok(/catch\s*\{\s*return \[\];/.test(src), 'must fall back to nobody-away on error');
});

test('the leave i18n keys exist in every locale', () => {
  for (const l of ['uz', 'en', 'ru']) {
    const m = JSON.parse(read(`messages/${l}.json`));
    assert.ok(m.tasks.errors.assigneeOnLeave && m.tasks.errors.assigneeOnLeaveNow && m.tasks.onLeaveTag, l);
    assert.ok(m.cl.away.title.vacation && m.cl.away.sub && m.cl.away.chip.sick && m.cl.team.awayDay, l);
    assert.ok(m.iss.err.assigneeOnLeave, l);
  }
});
