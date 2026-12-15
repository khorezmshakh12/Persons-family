import 'server-only';
import { sql } from '@/lib/db/client';
import type { Profile } from '@/lib/auth/session';
import { tashkentDayKey, tashkentMonthKey, tashkentWeekKey } from '@/lib/time';
import { ToolError, toDeadline } from '@/lib/api/core';
import { awardStarsAction, getStarLedgerAction } from '@/lib/actions/stars';
import { issueWarningAction, assignPunishmentAction } from '@/lib/actions/warnings';
import { approveTaskAction, rejectTaskAction, getVisibleTasksAction, assignTaskAction, stopTaskRecurrenceAction, updateTaskAction, deleteTaskAction } from '@/lib/actions/tasks';
import { reviewKpiPlanAction, gradeKpiPlanAction } from '@/lib/actions/kpi-plan';
import { decideLeaveAction } from '@/lib/actions/hr-leave';
import { saveNewsAction, saveEventAction } from '@/lib/actions/team-life';
import { addChecklistFeedbackAction } from '@/lib/actions/checklist-feedback';
import { reviewGrowthStageAction } from '@/lib/actions/hr-growth';
import { updateEmploymentAction } from '@/lib/actions/hr';
import { loadAttention, loadCeoPulse, loadLastMonthTop3, loadLeaderboard } from '@/lib/aurora-dashboard';
import { loadTeamReport } from '@/lib/team-report-data';
import { loadPlansFor } from '@/lib/kpi-plan-data';
import { loadLeave } from '@/lib/hr-leave-data';
import { loadHrPeople } from '@/lib/hr-data';
import { loadGrowthTeam } from '@/lib/hr-growth-data';
import { loadProfileCard, loadWork } from '@/lib/profile-insights';
import { getStarBalances } from '@/lib/stars';
import { addFinanceEntryAction, updateFinanceEntryAction, deleteFinanceEntryAction } from '@/lib/actions/finance';
import { decideAdvanceAction, decideReimbursementAction, payAllRemainingAction, savePayRunNoteAction } from '@/lib/actions/pay-run';
import { setBpointAction } from '@/lib/actions/bpoint';
import { loadAdvances, loadPayLines, loadPayRun, loadPayRunLog, loadReimbursements, loadPayByMonth } from '@/lib/pay-run-data';
import { totals } from '@/lib/pay-run';
import { loadCashBoxes } from '@/lib/pay-cash';
import { loadMonitor } from '@/lib/monitor-data';
import { loadFinanceSnapshot } from '@/lib/aurora-dashboard';
import { loadClosePeriod } from '@/lib/acct-close';
import { loadFinInputs } from '@/lib/strategy-finance-data';
import { loadBpointGoals } from '@/lib/bpoint-data';
import {
  recordPaymentAction, updatePaymentAction, cancelPaymentAction, listPaymentsAction, manualChargeAction, cancelChargeAction,
  getOpenChargeAction, fixStudentBalanceAction, shiftPayDateAction, pauseBillingAction, updateStudentTermsAction,
  markPaidElsewhereAction, freezeStudentAction, archiveStudentAction, restoreStudentAction, sendStudentMessageAction,
} from '@/lib/actions/students';
import { addStudentNoteAction, getStudentNotesAction } from '@/lib/actions/student-notes';
import { logCallAction, planCallAction } from '@/lib/actions/ops-calls';
import { CALL_KINDS, CALL_RESULTS, type CallKind, type CallResult } from '@/lib/ops-calls-rules';
import { createLeadAction, moveLeadAction, convertLeadAction, sendLeadMessageAction, archiveLeadAction } from '@/lib/actions/sales';
import { loadSalesData } from '@/lib/ops-sales';
import { randomUUID } from 'node:crypto';
import { moveIssueAction, setIssueMetaAction, issueToTaskAction } from '@/lib/actions/issues';
import { saveEvaluationAction } from '@/lib/actions/self-development';
import { decideMarketOrderAction, getMarketAdminAction, getMarketInsightsAction, setMarketOrderFulfilledAction } from '@/lib/actions/market';
import { checkInKrAction, closeObjectiveAction } from '@/lib/actions/strategy-okr';
import { reviewLessonAction } from '@/lib/actions/lesson-review';
import { publishAnnouncementAction, clearAnnouncementAction } from '@/lib/actions/announcements';
import { loadPortfolio } from '@/lib/strategy-portfolio';
import { loadOkr } from '@/lib/strategy-okr-data';
import { loadHealth, loadDataQuality } from '@/lib/platform-health';



/**
 * CEO-only Agenix tools (owner, 2026-12-11): whatever the CEO can do on the
 * site, Agenix can do for the CEO — and for nobody else. Every tool still
 * goes through the same Server Action the page uses (its own permission
 * check, validation, notifications and audit), and every `write` tool needs
 * the CEO's in-chat approval before it runs (app/api/agenix/route.ts).
 *
 * Never offered to external API keys: only the in-site assistant gets them.
 */
type Json = Record<string, unknown>;
type Ctx = { profile: Profile };
export type CeoTool = {
  name: string;
  description: string;
  write: boolean;
  /** Moves money: the confirmation card highlights it. */
  money?: boolean;
  input: { type: 'object'; properties: Json; required?: string[] };
  run: (args: Json, ctx: Ctx) => Promise<unknown>;
};

const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown, def: number, min: number, max: number) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const isMonth = (s: string) => /^\d{4}-\d{2}$/.test(s);
const name = (f?: string | null, l?: string | null) => `${f ?? ''} ${l ?? ''}`.trim();

function ok<T>(r: T): T {
  if (r && typeof r === 'object' && 'error' in r && (r as { error?: unknown }).error) {
    // A task for someone on approved leave: say who and until when, so the
    // AI can move the deadline or pick someone else.
    const leave = (r as { leave?: { name: string; from: string; to: string } }).leave;
    if (leave) throw new ToolError(`assigneeOnLeave: ${leave.name} is on approved leave ${leave.from}..${leave.to} (not at work) — set the deadline after ${leave.to} or give it to someone else`);
    throw new ToolError(String((r as { error: unknown }).error));
  }
  return r;
}
function form(o: Record<string, string | undefined>): FormData {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) if (v !== undefined) f.set(k, v);
  return f;
}
/** Resolves a staff id; the model sometimes passes a name — refuse clearly. */
function staffId(v: unknown): string {
  const id = str(v, 60);
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ToolError('staff id expected (get it from staff_directory or search)');
  return id;
}

/** 'YYYY-MM' (or 'YYYY-MM-01') → 'YYYY-MM-01'; default this month. */
function period(v: unknown): string {
  const m = str(v, 10).slice(0, 7);
  return `${isMonth(m) ? m : tashkentMonthKey()}-01`;
}
/** A cash box code (4 digits) or undefined — the action checks it exists. */
const box = (v: unknown) => (/^\d{4}$/.test(str(v, 4)) ? str(v, 4) : undefined);
function money(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[\s,]/g, ''));
  if (!Number.isFinite(n) || n === 0 || Math.abs(n) > 1e10) throw new ToolError('amount: a non-zero number of so\'m');
  return Math.round(n);
}
const ENTRY_KINDS = ['adjustment', 'salary', 'advance', 'penalty'] as const;
const PAY_METHODS = ['cash', 'card', 'click', 'payme', 'uzum', 'transfer', 'other'] as const;
const dayOr = (v: unknown, def: string | null) => (isDay(str(v, 10)) ? str(v, 10) : def);
const uuidOr = (v: unknown) => (/^[0-9a-f-]{36}$/i.test(str(v, 60)) ? str(v, 60) : null);
const sid = (v: unknown) => {
  const id = uuidOr(v);
  if (!id) throw new ToolError('studentId expected (get it from list_students / search)');
  return id;
};
const SOM = (v: unknown) => Math.abs(money(v));

export const CEO_TOOLS: CeoTool[] = [
  // ───────────── read ─────────────
  {
    name: 'ceo_overview',
    description: 'CEO dashboard: company pulse (tasks, checklist, lesson plans, money snapshot) and the list of things needing attention right now.',
    write: false,
    input: { type: 'object', properties: {} },
    run: async (_a, { profile }) => {
      const v = { userId: profile.id, role: profile.role };
      const [pulse, attention] = await Promise.all([loadCeoPulse(), loadAttention(v)]);
      return { today: tashkentDayKey(), pulse, attention };
    },
  },
  {
    name: 'stars_leaderboard',
    description: 'Star (ball) ranking of staff this month, plus last month\'s top 3.',
    write: false,
    input: { type: 'object', properties: {} },
    run: async () => {
      const [board, top3] = await Promise.all([loadLeaderboard(), loadLastMonthTop3()]);
      return { thisMonth: board, lastMonthTop3: top3 };
    },
  },
  {
    name: 'star_history',
    description: 'One staff member\'s star (ball) balance and full ledger: every award and deduction with reason and who gave it.',
    write: false,
    input: { type: 'object', properties: { staffId: { type: 'string' } }, required: ['staffId'] },
    run: async (a) => {
      const id = staffId(a.staffId);
      const [ledger, balances] = await Promise.all([getStarLedgerAction(id), getStarBalances([id])]);
      return { balance: balances[id] ?? 0, ledger };
    },
  },
  {
    name: 'staff_profile',
    description: 'Full profile of a staff member as the CEO sees it: card (hire date, bio…), current work (tasks, checklist, KPI) and HR data.',
    write: false,
    input: { type: 'object', properties: { staffId: { type: 'string' } }, required: ['staffId'] },
    run: async (a) => {
      const id = staffId(a.staffId);
      const [card, work, hr] = await Promise.all([loadProfileCard(id), loadWork(id), loadHrPeople(id)]);
      return { card, work, hr: hr[0] ?? null };
    },
  },
  {
    name: 'team_report',
    description: 'Team performance report (tasks, checklist, KPI, lesson plans per person and department) for the week, month or quarter.',
    write: false,
    input: { type: 'object', properties: { range: { type: 'string', enum: ['week', 'month', 'quarter'] }, dept: { type: 'string', enum: ['top', 'com', 'acad', 'ops', 'fin', 'hr'] } } },
    run: async (a) => {
      const range = (['week', 'month', 'quarter'].includes(str(a.range)) ? str(a.range) : 'week') as 'week' | 'month' | 'quarter';
      const dept = (['top', 'com', 'acad', 'ops', 'fin', 'hr'].includes(str(a.dept)) ? str(a.dept) : null) as 'top' | null;
      return loadTeamReport(range, dept, true);
    },
  },
  {
    name: 'tasks_to_review',
    description: 'Tasks the CEO gave or received: by default the ones handed in and waiting for the CEO\'s approval or rejection; or open / overdue / all. For company-wide task numbers use team_report.',
    write: false,
    input: { type: 'object', properties: { status: { type: 'string', enum: ['submitted', 'open', 'overdue', 'all'] }, limit: { type: 'number' } } },
    run: async (a) => {
      const st = str(a.status) || 'submitted';
      const rows = (await getVisibleTasksAction()).filter((t) =>
        st === 'all' ? true : st === 'submitted' ? t.status === 'submitted' : st === 'overdue' ? t.is_overdue : t.status !== 'done',
      );
      const ids = [...new Set(rows.flatMap((t) => [t.assigned_to, t.assigned_by]))];
      const people = ids.length ? await sql<{ id: string; first_name: string; last_name: string }[]>`select id, first_name, last_name from profiles where id in ${sql(ids)}` : [];
      const who = new Map(people.map((p) => [p.id, name(p.first_name, p.last_name)]));
      return rows.slice(0, num(a.limit, 60, 1, 300)).map((t) => ({
        id: t.id, title: t.title, description: t.description, status: t.status, overdue: t.is_overdue, deadline: t.deadline,
        assignee: who.get(t.assigned_to) ?? t.assigned_to, givenBy: who.get(t.assigned_by) ?? t.assigned_by,
      }));
    },
  },
  {
    name: 'kpi_plans',
    description: 'Staff KPI plans for a month (default this month): status (draft / submitted / approved / returned), items, scenarios, percentages and grade.',
    write: false,
    input: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM, default this month' }, status: { type: 'string', description: 'Optional filter, e.g. submitted' } } },
    run: async (a) => {
      const m = isMonth(str(a.month, 7)) ? str(a.month, 7) : tashkentMonthKey();
      const st = str(a.status, 20);
      const plans = await loadPlansFor([`${m}-01`]);
      return st ? plans.filter((p) => p.status === st) : plans;
    },
  },
  {
    name: 'leave_requests',
    description: 'Staff leave / day-off requests with status (pending, approved, rejected…).',
    write: false,
    input: { type: 'object', properties: { status: { type: 'string', description: 'Optional filter, e.g. pending' } } },
    run: async (a) => {
      const st = str(a.status, 20);
      const rows = await loadLeave();
      return st ? rows.filter((r) => r.status === st) : rows;
    },
  },
  {
    name: 'warnings_list',
    description: 'Warnings (ogohlantirish) given to staff, newest first; optionally for one person.',
    write: false,
    input: { type: 'object', properties: { staffId: { type: 'string' }, limit: { type: 'number' } } },
    run: async (a) => {
      const id = a.staffId ? staffId(a.staffId) : '';
      return sql`
        select w.id, w.staff_id, s.first_name || ' ' || s.last_name as staff, w.reason, w.created_at::text as created_at,
               i.first_name || ' ' || i.last_name as issued_by
        from staff_warnings w
        join profiles s on s.id = w.staff_id
        left join profiles i on i.id = w.issued_by
        where (${id} = '' or w.staff_id::text = ${id})
        order by w.created_at desc limit ${num(a.limit, 50, 1, 300)}`;
    },
  },
  {
    name: 'growth_team',
    description: 'HR growth roadmaps of all staff: stages, what is waiting for review.',
    write: false,
    input: { type: 'object', properties: {} },
    run: async () => loadGrowthTeam(),
  },

  // ───────────── write (each needs the CEO's approval in the chat) ─────────────
  {
    name: 'give_stars',
    description: 'Give (positive) or take away (negative) stars / ball for a staff member. A reason is required; taking stars away also files a warning and notifies the person on Telegram.',
    write: true,
    input: {
      type: 'object',
      properties: { staffId: { type: 'string' }, delta: { type: 'number', description: 'e.g. 5 to give, -3 to take away; never 0' }, reason: { type: 'string', description: 'Why (min 3 characters); the person reads it' } },
      required: ['staffId', 'delta', 'reason'],
    },
    run: async (a) => {
      const delta = num(a.delta, 0, -1000, 1000);
      if (delta === 0) throw new ToolError('delta must not be 0');
      return ok(await awardStarsAction({}, form({ userId: staffId(a.staffId), delta: String(delta), reason: str(a.reason, 500) })));
    },
  },
  {
    name: 'issue_warning',
    description: 'Give a staff member a written warning (ogohlantirish). They are notified.',
    write: true,
    input: { type: 'object', properties: { staffId: { type: 'string' }, reason: { type: 'string' } }, required: ['staffId', 'reason'] },
    run: async (a) => ok(await issueWarningAction({}, form({ staffId: staffId(a.staffId), reason: str(a.reason, 1000) }))),
  },
  {
    name: 'approve_task',
    description: 'Approve a task that was handed in (status submitted). Stars for the task are settled as on the site.',
    write: true,
    input: { type: 'object', properties: { taskId: { type: 'string' } }, required: ['taskId'] },
    run: async (a) => ok(await approveTaskAction(form({ id: str(a.taskId, 60) }))),
  },
  {
    name: 'reject_task',
    description: 'Send a handed-in task back to the person with a reason (they must redo it).',
    write: true,
    input: { type: 'object', properties: { taskId: { type: 'string' }, reason: { type: 'string', description: 'What is wrong / what to fix' } }, required: ['taskId', 'reason'] },
    run: async (a) => ok(await rejectTaskAction({}, form({ id: str(a.taskId, 60), reason: str(a.reason, 1000) }))),
  },
  {
    name: 'review_kpi_plan',
    description: 'Approve or return a staff member\'s KPI plan and set the bonus percentages for the three scenarios (bad / good / great). Returning needs a note.',
    write: true,
    input: {
      type: 'object',
      properties: {
        planId: { type: 'string' },
        decision: { type: 'string', enum: ['approve', 'return'] },
        note: { type: 'string' },
        pctBad: { type: 'number', description: 'Percent for the bad scenario (usually negative or 0)' },
        pctGood: { type: 'number' },
        pctGreat: { type: 'number' },
      },
      required: ['planId', 'decision', 'pctBad', 'pctGood', 'pctGreat'],
    },
    run: async (a) =>
      ok(
        await reviewKpiPlanAction({
          planId: str(a.planId, 60),
          decision: str(a.decision) === 'return' ? 'return' : 'approve',
          note: str(a.note),
          pctBad: Number(a.pctBad),
          pctGood: Number(a.pctGood),
          pctGreat: Number(a.pctGreat),
        }),
      ),
  },
  {
    name: 'decide_leave',
    description: 'Approve or reject a staff leave / day-off request (rejecting should say why).',
    write: true,
    input: { type: 'object', properties: { requestId: { type: 'string' }, approve: { type: 'boolean' }, note: { type: 'string' } }, required: ['requestId', 'approve'] },
    run: async (a) => ok(await decideLeaveAction({ id: str(a.requestId, 60), approve: a.approve === true, note: str(a.note, 300) || undefined })),
  },
  {
    name: 'post_news',
    description: 'Publish company news / an announcement to staff (Jamoa hayoti). Optionally pinned, must-acknowledge, or for one department only.',
    write: true,
    input: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        content: { type: 'string' },
        pinned: { type: 'boolean' },
        mustAck: { type: 'boolean', description: 'Staff must press "read"' },
        audience: { type: 'string', enum: ['all', 'top', 'acad', 'com', 'ops', 'fin', 'hr'] },
        notify: { type: 'boolean', description: 'Telegram notification, default true' },
      },
      required: ['title', 'content'],
    },
    run: async (a) =>
      ok(
        await saveNewsAction({
          title: str(a.title, 200),
          content: str(a.content, 8000),
          pinned: a.pinned === true,
          mustAck: a.mustAck === true,
          audience: (['all', 'top', 'acad', 'com', 'ops', 'fin', 'hr'].includes(str(a.audience)) ? str(a.audience) : 'all') as 'all',
          notify: a.notify !== false,
        }),
      ),
  },
  {
    name: 'create_event',
    description: 'Add an event to the team calendar (meeting, holiday, training…).',
    write: true,
    input: {
      type: 'object',
      properties: { title: { type: 'string' }, description: { type: 'string' }, day: { type: 'string', description: 'YYYY-MM-DD' }, time: { type: 'string', description: 'HH:mm, optional' }, endDay: { type: 'string', description: 'YYYY-MM-DD, optional' } },
      required: ['title', 'day'],
    },
    run: async (a) => {
      const day = str(a.day, 10);
      if (!isDay(day)) throw new ToolError('day: YYYY-MM-DD');
      const time = /^\d{2}:\d{2}$/.test(str(a.time, 5)) ? str(a.time, 5) : null;
      const endDay = isDay(str(a.endDay, 10)) ? str(a.endDay, 10) : null;
      return ok(await saveEventAction({ title: str(a.title, 160), description: str(a.description), day, time, endDay } as Parameters<typeof saveEventAction>[0]));
    },
  },
  {
    name: 'checklist_feedback',
    description: 'Write feedback on a staff member\'s checklist for a day (they get notified).',
    write: true,
    input: { type: 'object', properties: { staffId: { type: 'string' }, day: { type: 'string', description: 'YYYY-MM-DD, default today' }, body: { type: 'string' } }, required: ['staffId', 'body'] },
    run: async (a) => {
      const day = isDay(str(a.day, 10)) ? str(a.day, 10) : tashkentDayKey();
      return ok(await addChecklistFeedbackAction({ userId: staffId(a.staffId), day, templateId: null, body: str(a.body, 2000) }));
    },
  },
  {
    name: 'review_growth_stage',
    description: 'Approve or return a stage of a staff member\'s HR growth roadmap (returning needs a note).',
    write: true,
    input: { type: 'object', properties: { staffId: { type: 'string' }, stageId: { type: 'string' }, approve: { type: 'boolean' }, note: { type: 'string' } }, required: ['staffId', 'stageId', 'approve'] },
    run: async (a) => ok(await reviewGrowthStageAction({ userId: staffId(a.staffId), stageId: str(a.stageId, 80), approve: a.approve === true, note: str(a.note, 500) || undefined })),
  },
  {
    name: 'set_hire_date',
    description: 'Set a staff member\'s hire date and probation end (HR).',
    write: true,
    input: { type: 'object', properties: { staffId: { type: 'string' }, hireDate: { type: 'string', description: 'YYYY-MM-DD; empty string clears; leave out to keep' }, probationUntil: { type: 'string', description: 'YYYY-MM-DD; empty string clears; leave out to keep' } }, required: ['staffId'] },
    run: async (a) => {
      const id = staffId(a.staffId);
      // A field the CEO did not mention keeps its current value.
      const [cur] = await sql<{ hire_date: string | null; probation_until: string | null }[]>`
        select hire_date::text, probation_until::text from profiles where id = ${id}`;
      if (!cur) throw new ToolError('staff not found');
      const pick = (v: unknown, old: string | null) => (v === undefined ? old : isDay(str(v, 10)) ? str(v, 10) : null);
      return ok(await updateEmploymentAction({ userId: id, hireDate: pick(a.hireDate, cur.hire_date), probationUntil: pick(a.probationUntil, cur.probation_until) }));
    },
  },
  // ───────────── finance (phase 2) — read ─────────────
  {
    name: 'payroll_month',
    description: 'Payroll for a month (Moliya): per person base, KPI, bonuses, deductions, carry, payable, paid, advances, remaining, flags; plus company totals, the pay-run note and status.',
    write: false,
    input: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM, default this month' }, staffId: { type: 'string', description: 'Optional: only this person' } } },
    run: async (a) => {
      const per = period(a.month);
      const one = a.staffId ? staffId(a.staffId) : undefined;
      const [lines, run] = await Promise.all([loadPayLines(per, one), loadPayRun(per)]);
      // Totals are computed here, never by the model. The company view is
      // compact (no per-entry detail) so it is never cut; ask per person for
      // the entries behind a line.
      const shown = one
        ? lines
        : lines.map((l) => ({
            staffId: l.staffId, name: l.name, role: l.role, base: l.base, kpi: l.kpi, bonuses: l.bonuses, deductions: l.deductions,
            carry: l.carry, payable: l.payable, paid: l.paid, advances: l.advances, remaining: l.remaining, flags: l.flags,
          }));
      return { period: per, totals: totals(lines), people: lines.length, run: { status: run.status, note: run.note, carried: run.carried }, lines: shown };
    },
  },
  {
    name: 'payroll_history',
    description: 'Payroll change log for a month: who added, edited or removed which entry and when.',
    write: false,
    input: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM' } } },
    run: async (a) => loadPayRunLog(period(a.month)),
  },
  {
    name: 'payroll_by_month',
    description: 'Totals per month over a range (payable, paid…) for the company or one person — for trends and comparisons.',
    write: false,
    input: { type: 'object', properties: { from: { type: 'string', description: 'YYYY-MM' }, to: { type: 'string', description: 'YYYY-MM, default this month' }, staffId: { type: 'string' } }, required: ['from'] },
    run: async (a) => loadPayByMonth(period(a.from), period(a.to), a.staffId ? staffId(a.staffId) : undefined),
  },
  {
    name: 'finance_ledger',
    description: 'Raw finance entries (oylik, avans, bonus, jarima, KPI, corrections…) with their ids — needed to edit or undo one. Filter by person and/or month.',
    write: false,
    input: { type: 'object', properties: { staffId: { type: 'string' }, month: { type: 'string', description: 'YYYY-MM' }, limit: { type: 'number' } } },
    run: async (a) => {
      const id = a.staffId ? staffId(a.staffId) : '';
      const per = a.month ? period(a.month) : '';
      return sql`
        select e.id, e.staff_id, trim(p.first_name || ' ' || p.last_name) as staff, e.title, e.amount, e.kind, e.source,
               e.period::text as period, e.method, e.note, e.created_at::text as created_at
        from finance_entries e join profiles p on p.id = e.staff_id
        where (${id} = '' or e.staff_id::text = ${id}) and (${per} = '' or e.period = ${per || null}::date)
        order by e.created_at desc limit ${num(a.limit, 80, 1, 500)}`;
    },
  },
  {
    name: 'advance_requests',
    description: 'Staff advance (avans) requests and their status; pending ones wait for the CEO.',
    write: false,
    input: { type: 'object', properties: { staffId: { type: 'string' }, status: { type: 'string', description: 'Optional filter, e.g. pending' } } },
    run: async (a) => {
      const rows = await loadAdvances(a.staffId ? staffId(a.staffId) : undefined);
      const st = str(a.status, 20);
      return st ? rows.filter((r) => (r as { status?: string }).status === st) : rows;
    },
  },
  {
    name: 'reimbursements',
    description: 'Staff expense reimbursement (kompensatsiya) requests and their status.',
    write: false,
    input: { type: 'object', properties: { staffId: { type: 'string' }, status: { type: 'string' } } },
    run: async (a) => {
      const rows = await loadReimbursements(a.staffId ? staffId(a.staffId) : undefined);
      const st = str(a.status, 20);
      return st ? rows.filter((r) => (r as { status?: string }).status === st) : rows;
    },
  },
  {
    name: 'finance_monitor',
    description: 'Finance Monitor for a month: every employee with their money operations and all transactions, compared with the previous month.',
    write: false,
    input: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM' }, staffId: { type: 'string', description: 'Optional: only the transactions of this person' } } },
    run: async (a) => {
      const m = await loadMonitor(period(a.month).slice(0, 7));
      const one = a.staffId ? staffId(a.staffId) : '';
      return one ? { ...m, employees: m.employees.filter((e) => e.id === one), transactions: m.transactions.filter((t) => t.staffId === one) } : m;
    },
  },
  {
    name: 'finance_overview',
    description: 'Short money snapshot for this month (given, paid, extras) and the cash boxes (to-pay-from codes).',
    write: false,
    input: { type: 'object', properties: {} },
    run: async (_a, { profile }) => {
      const [snap, boxes] = await Promise.all([loadFinanceSnapshot({ userId: profile.id, role: profile.role }), loadCashBoxes()]);
      return { snapshot: snap, cashBoxes: boxes };
    },
  },
  {
    name: 'accounting_month',
    description: 'Accounting (Buxgalteriya) month-close view: postings, depreciation, tax, cash and the close status for a month.',
    write: false,
    input: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM' } } },
    run: async (a) => loadClosePeriod(period(a.month).slice(0, 7)),
  },
  {
    name: 'strategy_finance',
    description: 'Strategy › Moliya inputs: revenue, costs and plan figures by month.',
    write: false,
    input: { type: 'object', properties: {} },
    run: async () => loadFinInputs(),
  },
  {
    name: 'bpoint_goals',
    description: 'A staff member\'s B-nuqta income goals (6 months / 1 year / 3 years) and progress.',
    write: false,
    input: { type: 'object', properties: { staffId: { type: 'string' } }, required: ['staffId'] },
    run: async (a) => loadBpointGoals(staffId(a.staffId)),
  },

  // ───────────── finance — write (money; each one confirmed) ─────────────
  {
    name: 'add_finance_entry',
    description: 'Write a money entry for a staff member in a payroll month: kind salary (oylik paid), advance (avans paid), penalty (jarima, amount is taken off) or adjustment (bonus / other). Payments need the cash box they left from (finance_overview lists cash boxes).',
    write: true,
    money: true,
    input: {
      type: 'object',
      properties: {
        staffId: { type: 'string' },
        kind: { type: 'string', enum: [...ENTRY_KINDS] },
        title: { type: 'string', description: 'e.g. Oylik, Avans, Bonus, Jarima' },
        amount: { type: 'number', description: 'so\'m, positive (a penalty is stored as a deduction automatically)' },
        month: { type: 'string', description: 'Payroll month YYYY-MM, default this month' },
        method: { type: 'string', description: 'Cash box code (4 digits) for salary / advance payments' },
        note: { type: 'string' },
      },
      required: ['staffId', 'kind', 'title', 'amount'],
    },
    run: async (a) => {
      const kind = (ENTRY_KINDS as readonly string[]).includes(str(a.kind)) ? str(a.kind) : 'adjustment';
      const amt = Math.abs(money(a.amount));
      const r = ok(
        await addFinanceEntryAction(undefined, form({
          staffId: staffId(a.staffId), kind, title: str(a.title, 200), amount: String(kind === 'penalty' ? -amt : amt),
          period: period(a.month), method: box(a.method), note: str(a.note, 1000) || undefined,
        })),
      );
      return { ok: true, entryId: r?.entryId, undo: 'delete_finance_entry with this entryId' };
    },
  },
  {
    name: 'edit_finance_entry',
    description: 'Change a hand-written finance entry (title, amount, note, its month, cash box). The kind stays. Ids from finance_ledger.',
    write: true,
    money: true,
    input: {
      type: 'object',
      properties: { entryId: { type: 'string' }, title: { type: 'string' }, amount: { type: 'number', description: 'so\'m, plain positive number' }, month: { type: 'string', description: 'YYYY-MM, to move it' }, method: { type: 'string' }, note: { type: 'string' } },
      required: ['entryId', 'title', 'amount'],
    },
    run: async (a) =>
      ok(await updateFinanceEntryAction(undefined, form({
        entryId: str(a.entryId, 60), title: str(a.title, 200), amount: String(Math.abs(money(a.amount))),
        period: a.month ? period(a.month) : undefined, method: box(a.method), note: str(a.note, 1000) || undefined,
      }))),
  },
  {
    name: 'delete_finance_entry',
    description: 'Remove (undo) a hand-written finance entry or withdraw an approved advance. Ids from finance_ledger.',
    write: true,
    money: true,
    input: { type: 'object', properties: { entryId: { type: 'string' } }, required: ['entryId'] },
    run: async (a) => ok(await deleteFinanceEntryAction(undefined, form({ entryId: str(a.entryId, 60) }))),
  },
  {
    name: 'decide_advance',
    description: 'Approve or reject a staff advance (avans) request. Approving pays it from a cash box and holds it back from a month (default this month).',
    write: true,
    money: true,
    input: {
      type: 'object',
      properties: { requestId: { type: 'string' }, approve: { type: 'boolean' }, note: { type: 'string' }, month: { type: 'string', description: 'Month it is held back from, YYYY-MM' }, method: { type: 'string', description: 'Cash box code' } },
      required: ['requestId', 'approve'],
    },
    run: async (a) =>
      ok(await decideAdvanceAction({ id: str(a.requestId, 60), approve: a.approve === true, note: str(a.note, 500), targetPeriod: a.month ? period(a.month) : undefined, method: box(a.method) })),
  },
  {
    name: 'decide_reimbursement',
    description: 'Approve (added to a month\'s pay) or reject a staff expense reimbursement request.',
    write: true,
    money: true,
    input: { type: 'object', properties: { requestId: { type: 'string' }, approve: { type: 'boolean' }, note: { type: 'string' }, month: { type: 'string', description: 'YYYY-MM' } }, required: ['requestId', 'approve'] },
    run: async (a) => ok(await decideReimbursementAction({ id: str(a.requestId, 60), approve: a.approve === true, note: str(a.note, 500), targetPeriod: a.month ? period(a.month) : undefined })),
  },
  {
    name: 'pay_all_remaining',
    description: 'Pay everyone what is still owed for a month in one go (Moliya › «Hammasini to\'lash»), from one cash box. Safe to repeat: pays only what is owed at that moment.',
    write: true,
    money: true,
    input: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM' }, method: { type: 'string', description: 'Cash box code' } }, required: ['month', 'method'] },
    run: async (a) => ok(await payAllRemainingAction({ period: period(a.month), method: box(a.method) })),
  },
  {
    name: 'payroll_note',
    description: 'Save the note on a month\'s payroll.',
    write: true,
    input: { type: 'object', properties: { month: { type: 'string' }, note: { type: 'string' } }, required: ['month', 'note'] },
    run: async (a) => ok(await savePayRunNoteAction({ period: period(a.month), note: str(a.note, 2000) })),
  },
  {
    name: 'grade_kpi_plan',
    description: 'Grade a finished month\'s KPI plan (bad / good / great). The KPI money for that month is computed from the plan\'s percentages (or a manual amount) and written to finance; re-grading replaces it.',
    write: true,
    money: true,
    input: {
      type: 'object',
      properties: { planId: { type: 'string' }, grade: { type: 'string', enum: ['bad', 'good', 'great'] }, amount: { type: 'number', description: 'Optional manual override in so\'m (signed)' }, note: { type: 'string' } },
      required: ['planId', 'grade'],
    },
    run: async (a) => {
      const g = str(a.grade);
      if (!['bad', 'good', 'great'].includes(g)) throw new ToolError('grade: bad, good or great');
      const amount = a.amount === undefined || a.amount === null || a.amount === '' ? null : Math.round(Number(a.amount));
      if (amount !== null && !Number.isFinite(amount)) throw new ToolError('amount: a number');
      return ok(await gradeKpiPlanAction({ planId: str(a.planId, 60), grade: g as 'good', amount, note: str(a.note, 2000) }));
    },
  },
  {
    name: 'fine_for_warning',
    description: 'Attach a fine (jarima, so\'m) to an existing warning of a staff member (ids from warnings_list).',
    write: true,
    money: true,
    input: { type: 'object', properties: { staffId: { type: 'string' }, warningId: { type: 'string' }, amount: { type: 'number' }, reason: { type: 'string' } }, required: ['staffId', 'warningId', 'amount'] },
    run: async (a) =>
      ok(await assignPunishmentAction({}, form({ staffId: staffId(a.staffId), warningId: str(a.warningId, 60), amount: String(Math.abs(money(a.amount))), reason: str(a.reason, 500) || undefined }))),
  },
  {
    name: 'set_bpoint',
    description: 'Set a staff member\'s B-nuqta income target for a horizon (6m, 1y or 3y), in so\'m.',
    write: true,
    money: true,
    input: { type: 'object', properties: { staffId: { type: 'string' }, horizon: { type: 'string', enum: ['6m', '1y', '3y'] }, amount: { type: 'number' }, note: { type: 'string' } }, required: ['staffId', 'horizon', 'amount'] },
    run: async (a) => {
      const h = str(a.horizon);
      if (!['6m', '1y', '3y'].includes(h)) throw new ToolError('horizon: 6m, 1y or 3y');
      return ok(await setBpointAction({ staffId: staffId(a.staffId), horizon: h as '1y', amount: Math.abs(money(a.amount)), note: str(a.note, 500) || undefined }));
    },
  },
  // ───────────── Operation HQ (phase 3) — read ─────────────
  {
    name: 'student_payments',
    description: 'Student payments received between two days (method, amount, who entered it), with ids for editing or cancelling.',
    write: false,
    input: { type: 'object', properties: { from: { type: 'string', description: 'YYYY-MM-DD' }, to: { type: 'string', description: 'YYYY-MM-DD, default today' }, query: { type: 'string', description: 'Optional: student name' } }, required: ['from'] },
    run: async (a) => {
      const from = dayOr(a.from, null);
      if (!from) throw new ToolError('from: YYYY-MM-DD');
      const r = ok(await listPaymentsAction({ from, to: dayOr(a.to, tashkentDayKey())! }));
      const q = str(a.query, 100).toLocaleLowerCase('uz');
      const rows = r.rows ?? [];
      return q ? rows.filter((x) => x.student.toLocaleLowerCase('uz').includes(q)) : rows;
    },
  },
  {
    name: 'student_open_charge',
    description: 'The student\'s current unpaid monthly charge (id, amount, date) — needed to cancel it or to freeze / archive without charging this month.',
    write: false,
    input: { type: 'object', properties: { studentId: { type: 'string' } }, required: ['studentId'] },
    run: async (a) => ok(await getOpenChargeAction(sid(a.studentId))).charge ?? null,
  },
  {
    name: 'student_notes',
    description: 'Notes written on a student card.',
    write: false,
    input: { type: 'object', properties: { studentId: { type: 'string' } }, required: ['studentId'] },
    run: async (a) => ok(await getStudentNotesAction(sid(a.studentId))).notes ?? [],
  },
  {
    name: 'sales_board',
    description: 'Sales (Sotuv) board: stages with their ids, groups, courses, staff and lead statistics (lost reasons, sources).',
    write: false,
    input: { type: 'object', properties: {} },
    run: async () => {
      const d = await loadSalesData();
      return { stages: d.stages, groups: d.groups, courses: d.courses, staff: d.staff, stats: d.stats, openLeads: d.leads.length };
    },
  },

  // ───────────── Operation HQ — write ─────────────
  {
    name: 'record_student_payment',
    description: 'Record a payment from a student (to\'lov qabul qilish): amount, method, day (default today, up to 60 days back). Optionally notify the parents on Telegram.',
    write: true,
    money: true,
    input: {
      type: 'object',
      properties: {
        studentId: { type: 'string' }, amount: { type: 'number', description: 'so\'m' }, method: { type: 'string', enum: [...PAY_METHODS] },
        date: { type: 'string', description: 'YYYY-MM-DD, default today' }, note: { type: 'string' }, notify: { type: 'boolean', description: 'Telegram receipt to parents, default false' },
      },
      required: ['studentId', 'amount', 'method'],
    },
    run: async (a) => {
      const method = (PAY_METHODS as readonly string[]).includes(str(a.method)) ? str(a.method) : null;
      if (!method) throw new ToolError(`method: one of ${PAY_METHODS.join(', ')}`);
      return ok(await recordPaymentAction({
        studentId: sid(a.studentId), amount: SOM(a.amount), method: method as 'cash', paidAt: dayOr(a.date, undefined as never) ?? undefined,
        note: str(a.note, 300), notify: a.notify === true, idem: randomUUID(),
      }));
    },
  },
  {
    name: 'edit_student_payment',
    description: 'Correct a student payment (amount, method, day). A reason is required. Ids from student_payments.',
    write: true,
    money: true,
    input: {
      type: 'object',
      properties: { paymentId: { type: 'string' }, amount: { type: 'number' }, method: { type: 'string', enum: [...PAY_METHODS] }, date: { type: 'string', description: 'YYYY-MM-DD' }, reason: { type: 'string' } },
      required: ['paymentId', 'amount', 'method', 'date', 'reason'],
    },
    run: async (a) => {
      const date = dayOr(a.date, null);
      if (!date) throw new ToolError('date: YYYY-MM-DD');
      return ok(await updatePaymentAction({ paymentId: str(a.paymentId, 60), amount: SOM(a.amount), method: str(a.method) as 'cash', paidAt: date, reason: str(a.reason, 300) }));
    },
  },
  {
    name: 'cancel_student_payment',
    description: 'Cancel (reverse) a student payment, with a reason. The balance goes back. Ids from student_payments.',
    write: true,
    money: true,
    input: { type: 'object', properties: { paymentId: { type: 'string' }, reason: { type: 'string' } }, required: ['paymentId', 'reason'] },
    run: async (a) => ok(await cancelPaymentAction({ paymentId: str(a.paymentId, 60), reason: str(a.reason, 300) })),
  },
  {
    name: 'charge_student',
    description: 'Take a manual charge (yechim) from a student\'s balance with a reason.',
    write: true,
    money: true,
    input: { type: 'object', properties: { studentId: { type: 'string' }, amount: { type: 'number' }, reason: { type: 'string' } }, required: ['studentId', 'amount', 'reason'] },
    run: async (a) => ok(await manualChargeAction({ studentId: sid(a.studentId), amount: SOM(a.amount), reason: str(a.reason, 200) })),
  },
  {
    name: 'cancel_student_charge',
    description: 'Cancel a charge (yechimni bekor qilish) fully, or partly with an amount. Charge id from student_open_charge or the student card.',
    write: true,
    money: true,
    input: { type: 'object', properties: { chargeId: { type: 'string' }, reason: { type: 'string' }, amount: { type: 'number', description: 'Optional: cancel only this much' } }, required: ['chargeId', 'reason'] },
    run: async (a) => ok(await cancelChargeAction({ chargeId: str(a.chargeId, 60), reason: str(a.reason, 300), amount: a.amount === undefined ? undefined : SOM(a.amount) })),
  },
  {
    name: 'fix_student_balance',
    description: 'Add to a student\'s balance without a payment (balans tuzatish, e.g. a credit for missed lessons), with a reason.',
    write: true,
    money: true,
    input: { type: 'object', properties: { studentId: { type: 'string' }, amount: { type: 'number' }, reason: { type: 'string' } }, required: ['studentId', 'amount', 'reason'] },
    run: async (a) => ok(await fixStudentBalanceAction({ studentId: sid(a.studentId), amount: SOM(a.amount), reason: str(a.reason, 200) })),
  },
  {
    name: 'set_student_terms',
    description: 'Set a student\'s monthly fee (null = follow the group tariff), billing start day, discount % with reason, and 1 or 2 installments.',
    write: true,
    money: true,
    input: {
      type: 'object',
      properties: {
        studentId: { type: 'string' }, fee: { type: 'number', description: 'so\'m per month; omit for the group tariff' }, start: { type: 'string', description: 'YYYY-MM-DD' },
        discountPct: { type: 'number' }, discountReason: { type: 'string' }, installments: { type: 'number', enum: [1, 2] },
      },
      required: ['studentId'],
    },
    run: async (a) =>
      ok(await updateStudentTermsAction({
        studentId: sid(a.studentId), fee: a.fee === undefined || a.fee === null ? null : SOM(a.fee), start: dayOr(a.start, null),
        discountPct: num(a.discountPct, 0, 0, 100), discountReason: str(a.discountReason, 200), installments: Number(a.installments) === 2 ? 2 : 1,
      })),
  },
  {
    name: 'shift_pay_day',
    description: 'Move a student\'s pay day to a new date (the next charge is taken on it). Optionally give back this period\'s charge if they did not come.',
    write: true,
    money: true,
    input: { type: 'object', properties: { studentId: { type: 'string' }, date: { type: 'string', description: 'YYYY-MM-DD' }, reason: { type: 'string' }, cancelChargeId: { type: 'string' } }, required: ['studentId', 'date', 'reason'] },
    run: async (a) => {
      const date = dayOr(a.date, null);
      if (!date) throw new ToolError('date: YYYY-MM-DD');
      return ok(await shiftPayDateAction({ studentId: sid(a.studentId), date, reason: str(a.reason, 200), cancelChargeId: uuidOr(a.cancelChargeId) }));
    },
  },
  {
    name: 'pause_billing',
    description: 'Stop charging a student until a day (or until reactivated), keeping the minus as it is. Reason required.',
    write: true,
    money: true,
    input: { type: 'object', properties: { studentId: { type: 'string' }, until: { type: 'string', description: 'YYYY-MM-DD or omit' }, reason: { type: 'string' } }, required: ['studentId', 'reason'] },
    run: async (a) => ok(await pauseBillingAction({ studentId: sid(a.studentId), until: dayOr(a.until, null), reason: str(a.reason, 200) })),
  },
  {
    name: 'freeze_student',
    description: 'Freeze a student (muzlatish) until a day or indefinitely; optionally give back this month\'s charge.',
    write: true,
    money: true,
    input: { type: 'object', properties: { studentId: { type: 'string' }, until: { type: 'string', description: 'YYYY-MM-DD or omit' }, cancelChargeId: { type: 'string' } }, required: ['studentId'] },
    run: async (a) => ok(await freezeStudentAction({ studentId: sid(a.studentId), until: dayOr(a.until, null), cancelChargeId: uuidOr(a.cancelChargeId) })),
  },
  {
    name: 'archive_student',
    description: 'Archive a student who left (reason required); optionally give back this month\'s charge. Reversible with restore_student.',
    write: true,
    money: true,
    input: { type: 'object', properties: { studentId: { type: 'string' }, reason: { type: 'string' }, note: { type: 'string' }, cancelChargeId: { type: 'string' } }, required: ['studentId', 'reason'] },
    run: async (a) => ok(await archiveStudentAction({ studentId: sid(a.studentId), reason: str(a.reason, 120), note: str(a.note, 500), cancelChargeId: uuidOr(a.cancelChargeId) })),
  },
  {
    name: 'restore_student',
    description: 'Bring an archived student back to active.',
    write: true,
    input: { type: 'object', properties: { studentId: { type: 'string' } }, required: ['studentId'] },
    run: async (a) => ok(await restoreStudentAction(sid(a.studentId))),
  },
  {
    name: 'mark_paid_elsewhere',
    description: 'Mark students as paid in another system (Faol qilish), with the source name and optionally a fee.',
    write: true,
    money: true,
    input: { type: 'object', properties: { studentIds: { type: 'array', items: { type: 'string' } }, source: { type: 'string' }, note: { type: 'string' }, fee: { type: 'number' } }, required: ['studentIds', 'source'] },
    run: async (a) => {
      const ids = (Array.isArray(a.studentIds) ? a.studentIds : []).map(sid);
      if (!ids.length) throw new ToolError('studentIds: at least one');
      return ok(await markPaidElsewhereAction({ studentIds: ids, source: str(a.source, 60), note: str(a.note, 300), fee: a.fee === undefined ? null : SOM(a.fee) }));
    },
  },
  {
    name: 'message_parents',
    description: 'Send a Telegram message to a student\'s linked parents through the CRM bot.',
    write: true,
    input: { type: 'object', properties: { studentId: { type: 'string' }, title: { type: 'string' }, body: { type: 'string' } }, required: ['studentId', 'body'] },
    run: async (a) => ok(await sendStudentMessageAction({ studentId: sid(a.studentId), templateId: null, title: str(a.title, 120), body: str(a.body, 3000) })),
  },
  {
    name: 'log_debt_call',
    description:
      'Log a call to a student or parent. kind: debt (default) / attendance / checkin / freeze / other. result: paid / promised / no_answer / callback / refused / other (non-debt calls: no_answer / callback / other). promisedDate = the day they promise to pay; nextCallDay = when to call again (left empty: promise → the working day after it, no_answer / callback → next working day). Closes the open planned call of that kind.',
    write: true,
    input: {
      type: 'object',
      properties: {
        studentId: { type: 'string' },
        kind: { type: 'string', enum: [...CALL_KINDS] },
        result: { type: 'string', enum: [...CALL_RESULTS] },
        promisedDate: { type: 'string', description: 'YYYY-MM-DD' },
        nextCallDay: { type: 'string', description: 'YYYY-MM-DD, optional' },
        note: { type: 'string' },
      },
      required: ['studentId', 'result'],
    },
    run: async (a) => {
      const r = (CALL_RESULTS as readonly string[]).includes(str(a.result)) ? (str(a.result) as CallResult) : 'other';
      const k = (CALL_KINDS as readonly string[]).includes(str(a.kind)) ? (str(a.kind) as CallKind) : 'debt';
      return ok(await logCallAction({ studentId: sid(a.studentId), kind: k, result: r, promisedDate: dayOr(a.promisedDate, null), nextCallDay: dayOr(a.nextCallDay, null), note: str(a.note, 500) }));
    },
  },
  {
    name: 'plan_call',
    description: 'Plan a call to a student (or move the open planned call of that kind) for a day: today or later.',
    write: true,
    input: {
      type: 'object',
      properties: { studentId: { type: 'string' }, kind: { type: 'string', enum: [...CALL_KINDS] }, dueDay: { type: 'string', description: 'YYYY-MM-DD' }, note: { type: 'string' } },
      required: ['studentId', 'dueDay'],
    },
    run: async (a) => {
      const k = (CALL_KINDS as readonly string[]).includes(str(a.kind)) ? (str(a.kind) as CallKind) : 'debt';
      return ok(await planCallAction({ studentId: sid(a.studentId), kind: k, dueDay: str(a.dueDay, 10), note: str(a.note, 300) }));
    },
  },
  {
    name: 'add_student_note',
    description: 'Write a note on a student card; with remindAt it comes back on the dashboard that day.',
    write: true,
    input: { type: 'object', properties: { studentId: { type: 'string' }, body: { type: 'string' }, remindAt: { type: 'string', description: 'YYYY-MM-DD, optional' } }, required: ['studentId', 'body'] },
    run: async (a) => ok(await addStudentNoteAction({ studentId: sid(a.studentId), body: str(a.body, 2000), remindAt: dayOr(a.remindAt, null) })),
  },
  {
    name: 'create_lead',
    description: 'Add a sales lead (name, phone, source; optional course, age, group, level, preferred days/time). A phone already on an open lead is reported instead of duplicated.',
    write: true,
    input: {
      type: 'object',
      properties: {
        name: { type: 'string' }, phone: { type: 'string' }, source: { type: 'string', enum: ['insta', 'ref', 'walk', 'call', 'site', 'other'] },
        course: { type: 'string' }, age: { type: 'number' }, groupId: { type: 'string' }, level: { type: 'string' },
        prefDays: { type: 'string', enum: ['odd', 'even', 'daily', 'weekend', ''] }, prefTime: { type: 'string', description: 'HH:mm' },
      },
      required: ['name', 'phone', 'source'],
    },
    run: async (a) => {
      const src = ['insta', 'ref', 'walk', 'call', 'site', 'other'].includes(str(a.source)) ? str(a.source) : 'other';
      const r = ok(await createLeadAction({
        name: str(a.name, 120), phone: str(a.phone, 30), source: src as 'other', course: str(a.course, 120), age: a.age ? num(a.age, 0, 1, 99) : null,
        groupId: uuidOr(a.groupId), level: str(a.level, 40), prefDays: (['odd', 'even', 'daily', 'weekend'].includes(str(a.prefDays)) ? str(a.prefDays) : '') as '',
        prefTime: /^\d{2}:\d{2}$/.test(str(a.prefTime, 5)) ? str(a.prefTime, 5) : '',
      }));
      return r.dup ? { duplicate: r.dup, note: 'Not added: this phone is already on an open lead.' } : r;
    },
  },
  {
    name: 'move_lead',
    description: 'Move a lead to another stage of the sales board (stage ids from sales_board). The lost stage needs a reason.',
    write: true,
    input: { type: 'object', properties: { leadId: { type: 'string' }, stageId: { type: 'string', description: 'Stage id; empty = back to Telegram (bot leads only)' }, lostReason: { type: 'string' } }, required: ['leadId'] },
    run: async (a) => ok(await moveLeadAction({ id: str(a.leadId, 60), sectionId: uuidOr(a.stageId), lostReason: str(a.lostReason, 120) })),
  },
  {
    name: 'convert_lead',
    description: 'Turn a lead into a student (O\'quvchi qilish) with a monthly fee and start day.',
    write: true,
    money: true,
    input: { type: 'object', properties: { leadId: { type: 'string' }, fee: { type: 'number', description: 'so\'m per month' }, start: { type: 'string', description: 'YYYY-MM-DD' } }, required: ['leadId', 'fee', 'start'] },
    run: async (a) => {
      const start = dayOr(a.start, null);
      if (!start) throw new ToolError('start: YYYY-MM-DD');
      return ok(await convertLeadAction({ id: str(a.leadId, 60), fee: SOM(a.fee), start }));
    },
  },
  {
    name: 'message_lead',
    description: 'Send a Telegram message to a lead linked to the CRM bot.',
    write: true,
    input: { type: 'object', properties: { leadId: { type: 'string' }, body: { type: 'string' } }, required: ['leadId', 'body'] },
    run: async (a) => ok(await sendLeadMessageAction({ leadId: str(a.leadId, 60), body: str(a.body, 3000) })),
  },
  {
    name: 'archive_lead',
    description: 'Archive a lead (it can be restored from the archive on the site).',
    write: true,
    input: { type: 'object', properties: { leadId: { type: 'string' } }, required: ['leadId'] },
    run: async (a) => ok(await archiveLeadAction(str(a.leadId, 60))),
  },
  // ───────────── the rest of the site (phase 4) — read ─────────────
  {
    name: 'self_dev_reports',
    description: 'Self-development reports for a month: what each person did, and the CEO\'s score / rating if already evaluated (ids for evaluate_self_dev).',
    write: false,
    input: { type: 'object', properties: { month: { type: 'string', description: 'YYYY-MM, default this month' }, unrated: { type: 'boolean', description: 'Only the ones not yet scored' } } },
    run: async (a) =>
      sql`
        select sd.id, sd.user_id, trim(p.first_name || ' ' || p.last_name) as staff, sd.month::text as month, sd.achievements, sd.value_added,
               sd.kind, sd.hours, sd.evidence_url, sd.ceo_score, sd.ceo_rating
        from self_development sd join profiles p on p.id = sd.user_id
        where sd.month = ${period(a.month)}::date and (${a.unrated !== true} or sd.ceo_score is null)
        order by p.first_name`,
  },
  {
    name: 'market_admin',
    description: 'Market (do\'kon) admin view: items with stock and prices in stars, and orders waiting for a decision; plus insights.',
    write: false,
    input: { type: 'object', properties: {} },
    run: async () => {
      const [admin, insights] = await Promise.all([getMarketAdminAction(), getMarketInsightsAction()]);
      return { admin, insights };
    },
  },
  {
    name: 'strategy_overview',
    description: 'Strategy portfolio: every strategy space with delivery, OKR health and what is next; with okrSpaceId also that space\'s objectives and key results (live values).',
    write: false,
    input: { type: 'object', properties: { okrSpaceId: { type: 'string' } } },
    run: async (a) => {
      const today = tashkentDayKey();
      const portfolio = await loadPortfolio(true, today, tashkentWeekKey());
      const id = uuidOr(a.okrSpaceId);
      return { portfolio, okr: id ? await loadOkr(id, true) : undefined };
    },
  },
  {
    name: 'platform_health',
    description: 'Site health: scheduled jobs, errors, Telegram failures and data-quality problems.',
    write: false,
    input: { type: 'object', properties: {} },
    run: async () => {
      const [health, quality] = await Promise.all([loadHealth(), loadDataQuality()]);
      return { health, quality };
    },
  },

  // ───────────── the rest of the site — write ─────────────
  {
    name: 'assign_task_full',
    description: 'Give a task with everything the CEO can set: star reward on time, star penalty if late, proof file required, weekly / monthly repeat.',
    write: true,
    input: {
      type: 'object',
      properties: {
        title: { type: 'string' }, description: { type: 'string' }, assigneeId: { type: 'string' },
        deadline: { type: 'string', description: 'YYYY-MM-DD (18:00) or YYYY-MM-DDTHH:mm, Tashkent' },
        starReward: { type: 'number' }, starPenalty: { type: 'number' }, requiresProof: { type: 'boolean' }, repeat: { type: 'string', enum: ['', 'weekly', 'monthly'] },
      },
      required: ['title', 'assigneeId', 'deadline'],
    },
    run: async (a) =>
      ok(await assignTaskAction({} as Parameters<typeof assignTaskAction>[0], form({
        title: str(a.title, 200), description: str(a.description), assignedTo: staffId(a.assigneeId), deadline: toDeadline(str(a.deadline, 40)),
        starReward: a.starReward ? String(num(a.starReward, 0, 0, 100000)) : undefined, starPenalty: a.starPenalty ? String(num(a.starPenalty, 0, 0, 100000)) : undefined,
        requiresProof: a.requiresProof === true ? 'true' : undefined, repeat: ['weekly', 'monthly'].includes(str(a.repeat)) ? str(a.repeat) : undefined,
      }))),
  },
  {
    name: 'stop_task_repeat',
    description: 'Stop a repeating task from being created again.',
    write: true,
    input: { type: 'object', properties: { taskId: { type: 'string' } }, required: ['taskId'] },
    run: async (a) => ok(await stopTaskRecurrenceAction(str(a.taskId, 60))),
  },
  {
    // Owner 2026-12-11: «muddatini o'zgartirishga harakat qildi, bo'lmadi».
    // Same Server Action as the task drawer's «Tahrirlash»: only the fields
    // passed change, the rest are kept from the task as it is now.
    name: 'edit_task',
    description: 'Change a task the CEO gave: move the deadline (muddat), rename it, change the description, give it to someone else, change the star reward / penalty or the proof-file rule. Pass only what changes. Task ids from list_tasks. For several tasks call it once per task.',
    write: true,
    input: {
      type: 'object',
      properties: {
        taskId: { type: 'string' },
        deadline: { type: 'string', description: 'new deadline, YYYY-MM-DD (18:00) or YYYY-MM-DDTHH:mm, Tashkent' },
        title: { type: 'string' }, description: { type: 'string' }, assigneeId: { type: 'string' },
        starReward: { type: 'number' }, starPenalty: { type: 'number' }, requiresProof: { type: 'boolean' },
      },
      required: ['taskId'],
    },
    run: async (a, { profile }) => {
      const id = uuidOr(a.taskId);
      if (!id) throw new ToolError('taskId expected (get it from list_tasks)');
      const [t] = await sql<{ title: string; description: string | null; assigned_to: string; assigned_by: string; deadline: Date | string; requires_proof: boolean; by_name: string | null }[]>`
        select t.title, t.description, t.assigned_to, t.assigned_by, t.deadline, t.requires_proof,
               trim(coalesce(p.first_name, '') || ' ' || coalesce(p.last_name, '')) as by_name
        from tasks t left join profiles p on p.id = t.assigned_by where t.id = ${id}`;
      if (!t) throw new ToolError('task not found');
      // The site's own rule (updateTaskAction): only whoever gave the task edits it.
      if (t.assigned_by !== profile.id) throw new ToolError(`only the person who gave this task can edit it — it was given by ${t.by_name || 'someone else'}`);
      return ok(await updateTaskAction({} as Parameters<typeof updateTaskAction>[0], form({
        id,
        title: a.title !== undefined && str(a.title, 200) ? str(a.title, 200) : t.title,
        description: a.description !== undefined ? str(a.description) : (t.description ?? ''),
        assignedTo: a.assigneeId !== undefined ? staffId(a.assigneeId) : t.assigned_to,
        deadline: a.deadline !== undefined ? toDeadline(str(a.deadline, 40)) : new Date(t.deadline).toISOString(),
        starReward: a.starReward !== undefined ? String(num(a.starReward, 0, 0, 100000)) : undefined,
        starPenalty: a.starPenalty !== undefined ? String(num(a.starPenalty, 0, 0, 100000)) : undefined,
        requiresProof: String(a.requiresProof !== undefined ? a.requiresProof === true : t.requires_proof),
      })));
    },
  },
  {
    name: 'delete_task',
    description: 'Delete a task the CEO gave (the person is told on Telegram). Cannot be undone — prefer edit_task when the task only needs a new deadline or text.',
    write: true,
    input: { type: 'object', properties: { taskId: { type: 'string' } }, required: ['taskId'] },
    run: async (a) => ok(await deleteTaskAction(form({ id: str(a.taskId, 60) }))),
  },
  {
    name: 'move_issue',
    description: 'Move an issue (murojaat) to a stage: new, accepted, in_progress, resolved, closed — with an optional note to the reporter.',
    write: true,
    input: { type: 'object', properties: { issueId: { type: 'string' }, stage: { type: 'string', enum: ['new', 'accepted', 'in_progress', 'resolved', 'closed'] }, note: { type: 'string' } }, required: ['issueId', 'stage'] },
    run: async (a) => ok(await moveIssueAction({ id: str(a.issueId, 60), to: str(a.stage) as 'accepted', note: str(a.note, 1000) || undefined })),
  },
  {
    name: 'set_issue_details',
    description: 'Set an issue\'s priority (urgent / high / normal), kind (problem / request / idea), responsible person, or root cause.',
    write: true,
    input: {
      type: 'object',
      properties: { issueId: { type: 'string' }, priority: { type: 'string', enum: ['urgent', 'high', 'normal'] }, kind: { type: 'string', enum: ['problem', 'request', 'idea'] }, assigneeId: { type: 'string' }, rootCause: { type: 'string' } },
      required: ['issueId'],
    },
    run: async (a) =>
      ok(await setIssueMetaAction({
        id: str(a.issueId, 60),
        priority: (['urgent', 'high', 'normal'].includes(str(a.priority)) ? str(a.priority) : undefined) as 'high' | undefined,
        kind: (['problem', 'request', 'idea'].includes(str(a.kind)) ? str(a.kind) : undefined) as 'idea' | undefined,
        assignedTo: a.assigneeId === undefined ? undefined : uuidOr(a.assigneeId),
        rootCause: a.rootCause === undefined ? undefined : str(a.rootCause, 1000),
      })),
  },
  {
    name: 'issue_to_task',
    description: 'Turn an issue into a task for a staff member with a deadline (the issue moves to in progress).',
    write: true,
    input: { type: 'object', properties: { issueId: { type: 'string' }, assigneeId: { type: 'string' }, deadline: { type: 'string', description: 'YYYY-MM-DD or YYYY-MM-DDTHH:mm' } }, required: ['issueId', 'assigneeId', 'deadline'] },
    run: async (a) => ok(await issueToTaskAction({ id: str(a.issueId, 60), assigneeId: staffId(a.assigneeId), deadline: toDeadline(str(a.deadline, 40)) })),
  },
  {
    name: 'evaluate_self_dev',
    description: 'Evaluate a self-development report: score (points, no upper limit), written rating, stars (target total for this report) and an optional bonus in so\'m. Ids from self_dev_reports.',
    write: true,
    money: true,
    input: {
      type: 'object',
      properties: { reportId: { type: 'string' }, staffId: { type: 'string' }, score: { type: 'number' }, rating: { type: 'string' }, stars: { type: 'number' }, bonusAmount: { type: 'number', description: 'so\'m, optional' } },
      required: ['reportId', 'staffId', 'score'],
    },
    run: async (a) =>
      ok(await saveEvaluationAction({}, form({
        id: str(a.reportId, 60), userId: staffId(a.staffId), ceoScore: String(num(a.score, 0, 0, 1_000_000)), ceoRating: str(a.rating, 2000) || undefined,
        starAward: a.stars === undefined ? undefined : String(num(a.stars, 0, 0, 100000)), bonusAmount: a.bonusAmount === undefined ? undefined : String(Math.abs(money(a.bonusAmount))),
      }))),
  },
  {
    name: 'decide_market_order',
    description: 'Approve or reject a Market order (paid in stars; rejecting refunds the stars).',
    write: true,
    input: { type: 'object', properties: { orderId: { type: 'string' }, approve: { type: 'boolean' }, note: { type: 'string' } }, required: ['orderId', 'approve'] },
    run: async (a) => ok(await decideMarketOrderAction({}, form({ orderId: str(a.orderId, 60), status: a.approve === true ? 'approved' : 'rejected', note: str(a.note, 500) || undefined }))),
  },
  {
    name: 'market_order_handed_over',
    description: 'Mark an approved Market order as handed over to the person (or undo that).',
    write: true,
    input: { type: 'object', properties: { orderId: { type: 'string' }, handedOver: { type: 'boolean' } }, required: ['orderId', 'handedOver'] },
    run: async (a) => ok(await setMarketOrderFulfilledAction(str(a.orderId, 60), a.handedOver === true)),
  },
  {
    name: 'okr_checkin',
    description: 'This week\'s check-in for a key result: current value (manual KRs), confidence (on / risk / off) and a note.',
    write: true,
    input: { type: 'object', properties: { krId: { type: 'string' }, value: { type: 'number' }, confidence: { type: 'string', enum: ['on', 'risk', 'off'] }, note: { type: 'string' } }, required: ['krId', 'confidence'] },
    run: async (a) =>
      ok(await checkInKrAction({ krId: str(a.krId, 60), value: typeof a.value === 'number' ? a.value : null, confidence: (['on', 'risk', 'off'].includes(str(a.confidence)) ? str(a.confidence) : 'on') as 'on', note: str(a.note, 500) })),
  },
  {
    name: 'close_objective',
    description: 'Close a strategy objective at quarter end with a score 0–1 and a short retro.',
    write: true,
    input: { type: 'object', properties: { objectiveId: { type: 'string' }, score: { type: 'number', description: '0 to 1' }, retro: { type: 'string' } }, required: ['objectiveId', 'score'] },
    run: async (a) => ok(await closeObjectiveAction({ id: str(a.objectiveId, 60), score: Math.min(1, Math.max(0, Number(a.score) || 0)), retro: str(a.retro, 1000) })),
  },
  {
    name: 'review_lesson_plan',
    description: 'Mark a teacher\'s lesson plan good, or send it back with a note.',
    write: true,
    input: { type: 'object', properties: { lessonId: { type: 'string' }, verdict: { type: 'string', enum: ['ok', 'needs_work'] }, note: { type: 'string' } }, required: ['lessonId', 'verdict'] },
    run: async (a) => ok(await reviewLessonAction({ lessonId: str(a.lessonId, 60), verdict: str(a.verdict) === 'needs_work' ? 'needs_work' : 'ok', note: str(a.note, 2000) })),
  },
  {
    name: 'site_banner',
    description: 'Show a short banner message at the top of the site for everyone (max 300 characters), or clear it.',
    write: true,
    input: { type: 'object', properties: { message: { type: 'string', description: 'Empty = remove the banner' } } },
    run: async (a) => {
      const m = str(a.message, 300);
      return m ? ok(await publishAnnouncementAction({}, form({ message: m }))) : ok(await clearAnnouncementAction());
    },
  },
];

export const CEO_TOOL_NAMES = CEO_TOOLS.map((t) => t.name);
