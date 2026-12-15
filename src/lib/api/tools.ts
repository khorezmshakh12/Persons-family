import 'server-only';
import { sql } from '@/lib/db/client';
import { getAuthState, type Profile } from '@/lib/auth/session';
import { canFor, canSeeFor, canSeeOpsMoney, isLeadershipRole } from '@/lib/permissions';
import { tashkentDayKey } from '@/lib/time';
import { getVisibleTasksAction, assignTaskAction, updateTaskStatusAction } from '@/lib/actions/tasks';
import { createTaskCommentAction, getTaskCommentsAction } from '@/lib/actions/task-comments';
import { getIssuesCenterAction, createIssueAction, addIssueCommentAction } from '@/lib/actions/issues';
import { getStudentCardAction } from '@/lib/actions/students';
import { getLeadCardAction, addLeadCommentAction } from '@/lib/actions/sales';
import { addGoalAction, toggleGoalAction } from '@/lib/actions/goals';
import { toggleTemplateTickAction } from '@/lib/actions/checklist-templates';
import { loadStudentsData } from '@/lib/ops-students';
import { loadSalesData } from '@/lib/ops-sales';
import { loadOpsStats, withoutMoney } from '@/lib/ops-stats';
import { loadChecklist } from '@/lib/checklist-data';
import { loadTeamChecklistStats } from '@/lib/checklist-stats';
import { ToolError, toDeadline } from '@/lib/api/core';
import { CEO_TOOLS } from '@/lib/api/ceo-tools';

export { ToolError };

/**
 * What an AI can do on the site, and nothing else: no SQL, no code, no
 * settings. Every tool runs as the key owner (lib/api/principal.ts), and
 * either calls the same Server Action the page uses — which checks the
 * person's permissions itself — or loads data behind the same check the page
 * does. `write` tools are offered only to 'edit' keys. Money-moving and
 * deleting actions are not tools here; the CEO's assistant gets them from
 * ceo-tools.ts.
 */
type Json = Record<string, unknown>;
type Ctx = { profile: Profile };
export type Tool = {
  name: string;
  description: string;
  write: boolean;
  input: { type: 'object'; properties: Json; required?: string[] };
  run: (args: Json, ctx: Ctx) => Promise<unknown>;
};


const str = (v: unknown, max = 2000) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = (v: unknown, def: number, min: number, max: number) => {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : def;
};
const has = (q: string, ...fields: (string | null | undefined)[]) => {
  if (!q) return true;
  const n = q.toLocaleLowerCase('uz');
  return fields.some((f) => (f ?? '').toLocaleLowerCase('uz').includes(n));
};
/** An action's `{ error }` result becomes a tool error the AI can read. */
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
function need(cond: boolean): asserts cond {
  if (!cond) throw new ToolError('forbidden: this person has no access to that part of the site');
}

const name = (f?: string | null, l?: string | null) => `${f ?? ''} ${l ?? ''}`.trim();

async function students(profile: Profile) {
  need(canSeeFor(profile, 'operations'));
  return (await loadStudentsData({ money: canSeeOpsMoney(profile) })).rows;
}
async function leads(profile: Profile) {
  need(canSeeFor(profile, 'operations'));
  return (await loadSalesData()).leads;
}

const TOOLS: Tool[] = [
  // ───────────── read ─────────────
  {
    name: 'whoami',
    description: 'Who this API key acts for: name, position, AI access level, and which site sections they can see. Call first to know what is available.',
    write: false,
    input: { type: 'object', properties: {} },
    run: async (_a, { profile }) => {
      const sections = ['tasks', 'issues', 'operations', 'finance', 'hr', 'staff', 'strategy', 'accounting', 'lessonPlans', 'kpi'] as const;
      return {
        id: profile.id,
        name: name(profile.first_name, profile.last_name),
        position: profile.role,
        positions: profile.roles ?? [profile.role],
        today: tashkentDayKey(),
        sections: sections.filter((s) => canSeeFor(profile, s)),
      };
    },
  },
  {
    name: 'search',
    description: 'Search everything this person can see on the site at once: staff, their tasks, issues, students, leads and company news. Matches names, titles, phones and text.',
    write: false,
    input: { type: 'object', properties: { query: { type: 'string', description: 'Words to find (min 2 characters)' }, limit: { type: 'number', description: 'Per kind, default 8' } }, required: ['query'] },
    run: async (a, { profile }) => {
      const q = str(a.query, 100);
      if (q.length < 2) throw new ToolError('query: at least 2 characters');
      const lim = num(a.limit, 8, 1, 25);
      const pattern = `%${q}%`;
      const ops = canSeeFor(profile, 'operations');
      const [staff, tasks, center, st, ld, news] = await Promise.all([
        sql<{ id: string; first_name: string; last_name: string; role: string }[]>`
          select id, first_name, last_name, role::text as role from profiles
          where is_active and (first_name ilike ${pattern} or last_name ilike ${pattern} or (first_name || ' ' || last_name) ilike ${pattern})
          limit ${lim}`,
        getVisibleTasksAction(),
        getIssuesCenterAction(),
        ops ? students(profile) : Promise.resolve([]),
        ops ? leads(profile) : Promise.resolve([]),
        sql<{ id: string; title: string; created_at: string }[]>`
          select id, title, created_at::text from company_news
          where deleted_at is null and (publish_at is null or publish_at <= now()) and (title ilike ${pattern} or content ilike ${pattern})
          order by created_at desc limit ${lim}`.catch(() => []),
      ]);
      return {
        staff: staff.map((s) => ({ id: s.id, name: name(s.first_name, s.last_name), position: s.role })),
        tasks: tasks.filter((t) => has(q, t.title, t.description)).slice(0, lim).map((t) => ({ id: t.id, title: t.title, status: t.status, deadline: t.deadline })),
        issues: (center?.issues ?? []).filter((i) => has(q, i.title, i.description)).slice(0, lim).map((i) => ({ id: i.id, title: i.title, status: i.status, kind: i.kind })),
        students: st.filter((s) => has(q, s.name, s.phone, s.parent, s.father, s.mother, s.tgUsername)).slice(0, lim).map((s) => ({ id: s.id, name: s.name, phone: s.phone, status: s.status, balance: s.balance })),
        leads: ld.filter((l) => has(q, l.name, l.phone, l.course, l.tgUser)).slice(0, lim).map((l) => ({ id: l.id, name: l.name, phone: l.phone, course: l.course, owner: l.owner })),
        news,
      };
    },
  },
  {
    name: 'list_tasks',
    description: 'Tasks this person gave or received (open ones and this month\'s finished ones).',
    write: false,
    input: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'done', 'overdue', 'all'] }, query: { type: 'string' }, limit: { type: 'number' } } },
    run: async (a) => {
      const st = str(a.status) || 'open';
      const q = str(a.query, 100);
      const rows = (await getVisibleTasksAction())
        .filter((t) => (st === 'all' ? true : st === 'done' ? t.status === 'done' : st === 'overdue' ? t.is_overdue : t.status !== 'done'))
        .filter((t) => has(q, t.title, t.description));
      const ids = [...new Set(rows.flatMap((t) => [t.assigned_to, t.assigned_by]))];
      const people = ids.length ? await sql<{ id: string; first_name: string; last_name: string }[]>`select id, first_name, last_name from profiles where id in ${sql(ids)}` : [];
      const who = new Map(people.map((p) => [p.id, name(p.first_name, p.last_name)]));
      return rows.slice(0, num(a.limit, 50, 1, 200)).map((t) => ({
        id: t.id, title: t.title, description: t.description, status: t.status, overdue: t.is_overdue, deadline: t.deadline,
        assignee: who.get(t.assigned_to) ?? t.assigned_to, givenBy: who.get(t.assigned_by) ?? t.assigned_by, comments: t.comment_count,
      }));
    },
  },
  {
    name: 'get_task',
    description: 'One task with its comments.',
    write: false,
    input: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    run: async (a) => {
      const id = str(a.id, 60);
      const t = (await getVisibleTasksAction()).find((x) => x.id === id);
      if (!t) throw new ToolError('not found (or not visible to this person)');
      return { ...t, comments: await getTaskCommentsAction(id) };
    },
  },
  {
    name: 'list_issues',
    description: 'Issues / problems / ideas this person can see (managers see all).',
    write: false,
    input: { type: 'object', properties: { status: { type: 'string', description: 'Filter by status, e.g. new, accepted, in_progress, resolved, closed' }, query: { type: 'string' }, limit: { type: 'number' } } },
    run: async (a) => {
      const c = await getIssuesCenterAction();
      if (!c) throw new ToolError('forbidden');
      const st = str(a.status);
      const q = str(a.query, 100);
      return c.issues.filter((i) => (!st || i.status === st) && has(q, i.title, i.description)).slice(0, num(a.limit, 50, 1, 200));
    },
  },
  {
    name: 'list_goals',
    description: "This person's own goals (daily / weekly / monthly).",
    write: false,
    input: { type: 'object', properties: { scope: { type: 'string', enum: ['day', 'week', 'month'] }, period: { type: 'string', description: "Day YYYY-MM-DD, week = that week's Monday YYYY-MM-DD, month YYYY-MM; default: current and open ones" } } },
    run: async (a, { profile }) => {
      const scope = str(a.scope);
      const period = str(a.period, 12);
      return sql`
        select id, scope, period_key, title, done, to_char(due_date, 'YYYY-MM-DD') as due_date, carry_count
        from goals where user_id = ${profile.id}
          and (${scope} = '' or scope = ${scope})
          and (${period} = '' or period_key = ${period})
          and (${period} <> '' or not done or period_key >= ${tashkentDayKey().slice(0, 7)})
        order by period_key desc, created_at limit 200`;
    },
  },
  {
    name: 'my_checklist',
    description: "This person's checklist for today / this week / this month, with what is ticked.",
    write: false,
    input: { type: 'object', properties: {} },
    run: async (_a, { profile }) => loadChecklist(profile.id, profile.role),
  },
  {
    name: 'team_checklist',
    description: 'Checklist completion of every staff member (only for people allowed to monitor the team checklist).',
    write: false,
    input: { type: 'object', properties: { day: { type: 'string', description: 'YYYY-MM-DD, default today' } } },
    run: async (a, { profile }) => {
      need(canFor(profile, 'checklist.monitor'));
      const day = /^\d{4}-\d{2}-\d{2}$/.test(str(a.day)) ? str(a.day) : tashkentDayKey();
      const rows = await loadTeamChecklistStats(day);
      return rows.filter((r) => profile.role === 'ceo' || (!isLeadershipRole(r.role) && r.userId !== profile.id) || r.userId === profile.id);
    },
  },
  {
    name: 'list_students',
    description: 'Students (Operation HQ). Money figures only if this person may see them.',
    write: false,
    input: { type: 'object', properties: { query: { type: 'string' }, status: { type: 'string', enum: ['active', 'frozen', 'archived', 'debtors', 'all'] }, limit: { type: 'number' } } },
    run: async (a, { profile }) => {
      const st = str(a.status) || 'active';
      const q = str(a.query, 100);
      return (await students(profile))
        .filter((s) => (st === 'all' ? true : st === 'debtors' ? s.balance < 0 && s.status !== 'archived' : s.status === st))
        .filter((s) => has(q, s.name, s.phone, s.parent, s.father, s.mother, s.tgUsername))
        .slice(0, num(a.limit, 100, 1, 500));
    },
  },
  {
    name: 'get_student',
    description: 'One student card: contacts, groups, payments and history (as this person may see it).',
    write: false,
    input: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    run: async (a) => ok(await getStudentCardAction(str(a.id, 60))).card,
  },
  {
    name: 'list_leads',
    description: 'Open sales leads (Operation HQ › Sotuv).',
    write: false,
    input: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } } },
    run: async (a, { profile }) => {
      const q = str(a.query, 100);
      return (await leads(profile)).filter((l) => has(q, l.name, l.phone, l.course, l.tgUser, l.owner)).slice(0, num(a.limit, 100, 1, 500));
    },
  },
  {
    name: 'get_lead',
    description: 'One lead with comments, history and messages.',
    write: false,
    input: { type: 'object', properties: { id: { type: 'string' } }, required: ['id'] },
    run: async (a) => ok(await getLeadCardAction(str(a.id, 60))).card,
  },
  {
    name: 'ops_stats',
    description: 'Operation HQ statistics: students, leads and (if allowed) money collected, by period.',
    write: false,
    input: { type: 'object', properties: {} },
    run: async (_a, { profile }) => {
      const people = canFor(profile, 'operations.stats');
      const money = canFor(profile, 'operations.statsMoney');
      need(canSeeFor(profile, 'operations') && (people || money));
      const s = await loadOpsStats();
      return money ? s : withoutMoney(s);
    },
  },
  {
    name: 'staff_directory',
    description: 'Active staff: name and position (phone too for people who manage staff).',
    write: false,
    input: { type: 'object', properties: { query: { type: 'string' } } },
    run: async (a, { profile }) => {
      const q = str(a.query, 100);
      const phones = canSeeFor(profile, 'staff');
      const rows = await sql<{ id: string; first_name: string; last_name: string; role: string; phone: string; extra: string[] }[]>`
        select p.id, p.first_name, p.last_name, p.role::text as role, p.phone,
          array(select r.role::text from profile_roles r where r.user_id = p.id) as extra
        from profiles p where p.is_active order by p.first_name, p.last_name`;
      return rows
        .filter((r) => has(q, r.first_name, r.last_name, r.role))
        .map((r) => ({ id: r.id, name: name(r.first_name, r.last_name), position: r.role, extraPositions: r.extra, ...(phones ? { phone: r.phone } : {}) }));
    },
  },
  {
    name: 'company_news',
    description: 'Latest company news / team life posts.',
    write: false,
    input: { type: 'object', properties: { limit: { type: 'number' } } },
    run: async (a) =>
      sql`select id, title, content, created_at::text from company_news
          where deleted_at is null and (publish_at is null or publish_at <= now())
          order by created_at desc limit ${num(a.limit, 10, 1, 50)}`,
  },

  // ───────────── edit ─────────────
  {
    name: 'create_task',
    description: 'Give a task to a staff member (only if this person may assign tasks to them).',
    write: true,
    input: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        description: { type: 'string' },
        assigneeId: { type: 'string', description: 'Staff id from staff_directory / search' },
        deadline: { type: 'string', description: 'YYYY-MM-DD (18:00) or YYYY-MM-DDTHH:mm, Tashkent time' },
      },
      required: ['title', 'assigneeId', 'deadline'],
    },
    run: async (a) => {
      const prev = {} as Parameters<typeof assignTaskAction>[0];
      return ok(await assignTaskAction(prev, form({ title: str(a.title, 200), description: str(a.description), assignedTo: str(a.assigneeId, 60), deadline: toDeadline(str(a.deadline, 40)) })));
    },
  },
  {
    name: 'set_task_status',
    description: 'Move one of this person\'s own tasks to pending / in_progress / done.',
    write: true,
    input: { type: 'object', properties: { id: { type: 'string' }, status: { type: 'string', enum: ['pending', 'in_progress', 'done'] } }, required: ['id', 'status'] },
    run: async (a) => ok(await updateTaskStatusAction(form({ id: str(a.id, 60), status: str(a.status, 20) }))),
  },
  {
    name: 'comment_task',
    description: 'Add a comment to a task.',
    write: true,
    input: { type: 'object', properties: { taskId: { type: 'string' }, body: { type: 'string' } }, required: ['taskId', 'body'] },
    run: async (a) => {
      const prev = {} as Parameters<typeof createTaskCommentAction>[0];
      return ok(await createTaskCommentAction(prev, form({ taskId: str(a.taskId, 60), body: str(a.body) })));
    },
  },
  {
    name: 'create_issue',
    description: 'Report a problem or idea (Issues).',
    write: true,
    input: {
      type: 'object',
      properties: { title: { type: 'string' }, description: { type: 'string' }, kind: { type: 'string', description: 'problem (default) or idea' }, priority: { type: 'string', description: 'low, normal (default), high, urgent' } },
      required: ['title'],
    },
    run: async (a) => {
      const prev = {} as Parameters<typeof createIssueAction>[0];
      return ok(await createIssueAction(prev, form({ title: str(a.title, 200), description: str(a.description), kind: str(a.kind, 20) || undefined, priority: str(a.priority, 20) || undefined })));
    },
  },
  {
    name: 'comment_issue',
    description: 'Comment on an issue this person reported, is assigned to, or manages.',
    write: true,
    input: { type: 'object', properties: { issueId: { type: 'string' }, body: { type: 'string' } }, required: ['issueId', 'body'] },
    run: async (a) => ok(await addIssueCommentAction({ issueId: str(a.issueId, 60), body: str(a.body) })),
  },
  {
    name: 'add_goal',
    description: 'Add one of this person\'s own goals.',
    write: true,
    input: { type: 'object', properties: { scope: { type: 'string', enum: ['day', 'week', 'month'] }, period: { type: 'string', description: "day: YYYY-MM-DD; week: that week's Monday YYYY-MM-DD; month: YYYY-MM" }, title: { type: 'string' } }, required: ['scope', 'period', 'title'] },
    run: async (a) => ok(await addGoalAction(str(a.scope, 10), str(a.period, 12), str(a.title, 160))),
  },
  {
    name: 'set_goal_done',
    description: 'Mark one of this person\'s goals done or not done.',
    write: true,
    input: { type: 'object', properties: { id: { type: 'string' }, done: { type: 'boolean' } }, required: ['id', 'done'] },
    run: async (a) => ok(await toggleGoalAction(str(a.id, 60), a.done === true)),
  },
  {
    name: 'tick_checklist',
    description: 'Tick or untick an item of this person\'s checklist (ids from my_checklist).',
    write: true,
    input: { type: 'object', properties: { itemId: { type: 'string' }, cadence: { type: 'string', enum: ['daily', 'weekly', 'monthly'] }, done: { type: 'boolean' } }, required: ['itemId', 'cadence', 'done'] },
    run: async (a) => {
      const cadence = str(a.cadence, 10) as 'daily' | 'weekly' | 'monthly';
      return ok(await toggleTemplateTickAction(str(a.itemId, 60), cadence, a.done === true));
    },
  },
  {
    name: 'comment_lead',
    description: 'Add a comment to a sales lead.',
    write: true,
    input: { type: 'object', properties: { leadId: { type: 'string' }, body: { type: 'string' } }, required: ['leadId', 'body'] },
    run: async (a) => ok(await addLeadCommentAction({ leadId: str(a.leadId, 60), body: str(a.body) })),
  },
];

/**
 * The tools a key of this level may see and call. `ceo` adds the CEO-only
 * tools (lib/api/ceo-tools.ts) — set ONLY by the in-site assistant (Agenix)
 * for a person who holds the CEO role; external API keys never get them.
 */
export function toolsFor(level: 'read' | 'edit', opts: { ceo?: boolean } = {}): Tool[] {
  const all = opts.ceo ? [...TOOLS, ...(CEO_TOOLS as Tool[])] : TOOLS;
  return all.filter((t) => level === 'edit' || !t.write);
}

export const TOOL_NAMES = TOOLS.map((t) => t.name);
const CEO_NAMES = new Set(CEO_TOOLS.map((t) => t.name));
/** Tools whose confirmation card must stand out: they move money. */
export const MONEY_TOOLS = new Set(CEO_TOOLS.filter((t) => t.money).map((t) => t.name));

/** Runs one tool for the current API principal (caller has set it). */
export async function runTool(level: 'read' | 'edit', toolName: string, args: Json, opts: { ceo?: boolean } = {}): Promise<unknown> {
  const tool = toolsFor(level, opts).find((t) => t.name === toolName);
  if (!tool) throw new ToolError(TOOL_NAMES.includes(toolName) || CEO_NAMES.has(toolName) ? 'forbidden: not allowed for this person' : `unknown tool: ${toolName}`);
  const { profile } = await getAuthState();
  if (!profile) throw new ToolError('forbidden');
  // Second lock: a CEO tool runs only while the acting role really is CEO.
  if (CEO_NAMES.has(toolName) && profile.role !== 'ceo') throw new ToolError('forbidden: CEO only');
  try {
    return await tool.run(args ?? {}, { profile });
  } catch (e) {
    if (e instanceof ToolError) throw e;
    // A Server Action's redirect() / notFound() means "not for you" here.
    const digest = (e as { digest?: string })?.digest ?? '';
    if (digest.startsWith('NEXT_REDIRECT') || digest.startsWith('NEXT_HTTP_ERROR_FALLBACK')) throw new ToolError('forbidden');
    throw e;
  }
}
