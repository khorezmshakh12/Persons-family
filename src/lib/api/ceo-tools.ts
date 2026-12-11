import 'server-only';
import { sql } from '@/lib/db/client';
import type { Profile } from '@/lib/auth/session';
import { tashkentDayKey, tashkentMonthKey } from '@/lib/time';
import { ToolError } from '@/lib/api/core';
import { awardStarsAction, getStarLedgerAction } from '@/lib/actions/stars';
import { issueWarningAction } from '@/lib/actions/warnings';
import { approveTaskAction, rejectTaskAction, getVisibleTasksAction } from '@/lib/actions/tasks';
import { reviewKpiPlanAction } from '@/lib/actions/kpi-plan';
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
  if (r && typeof r === 'object' && 'error' in r && (r as { error?: unknown }).error) throw new ToolError(String((r as { error: unknown }).error));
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
];

export const CEO_TOOL_NAMES = CEO_TOOLS.map((t) => t.name);
