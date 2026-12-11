import 'server-only';
import { sql } from '@/lib/db/client';
import { loadPayLines } from '@/lib/pay-run-data';
import { totals } from '@/lib/pay-run';

/**
 * Human lines for Agenix's confirmation card: ids become names / titles,
 * amounts get thousand separators, so the CEO approves what they can read
 * (owner: every money change shows the person, the sum and the month).
 * Keys are i18n field names (agenix.fields.*) in the browser.
 */
export type Line = [key: string, value: string];
type Call = { id: string; name: string; input: Record<string, unknown> };

const isUuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
export const som = (n: number) => `${Math.round(n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} so'm`;

/** Inputs shown as they are (anything else that is an id is resolved or hidden). */
const PLAIN = [
  'title', 'text', 'body', 'content', 'description', 'reason', 'note', 'status', 'decision', 'deadline', 'period', 'month',
  'day', 'time', 'endDay', 'hireDate', 'probationUntil', 'done', 'approve', 'priority', 'audience', 'pinned', 'mustAck',
  'pctBad', 'pctGood', 'pctGreat', 'horizon', 'kind', 'method', 'date', 'start', 'until', 'discountPct', 'discountReason', 'installments', 'source', 'result', 'promisedDate', 'remindAt', 'name', 'phone', 'course', 'lostReason', 'notify', 'stage', 'starReward', 'starPenalty', 'requiresProof', 'repeat', 'score', 'rating', 'stars', 'message', 'verdict', 'confidence', 'value', 'retro', 'handedOver', 'rootCause', 'grade', 'category', 'comment',
];
const MONEY = ['amount', 'sum', 'fee', 'price', 'bonusAmount'];


export async function describeCalls(calls: Call[]): Promise<Record<string, Line[]>> {
  const people = new Set<string>();
  const tasks = new Set<string>();
  const plans = new Set<string>();
  const leaves = new Set<string>();
  const advances = new Set<string>();
  const reimb = new Set<string>();
  const entries = new Set<string>();
  const students = new Set<string>();
  const payments = new Set<string>();
  const charges = new Set<string>();
  const leads = new Set<string>();
  const issues = new Set<string>();
  const orders = new Set<string>();
  const reports = new Set<string>();
  for (const c of calls) {
    for (const k of ['staffId', 'userId', 'assigneeId']) if (isUuid(c.input[k])) people.add(c.input[k] as string);
    if (isUuid(c.input.taskId)) tasks.add(c.input.taskId as string);
    if (isUuid(c.input.planId)) plans.add(c.input.planId as string);
    if (isUuid(c.input.entryId)) entries.add(c.input.entryId as string);
    if (isUuid(c.input.studentId)) students.add(c.input.studentId as string);
    if (Array.isArray(c.input.studentIds)) for (const x of c.input.studentIds) if (isUuid(x)) students.add(x);
    if (isUuid(c.input.paymentId)) payments.add(c.input.paymentId as string);
    for (const k of ['chargeId', 'cancelChargeId']) if (isUuid(c.input[k])) charges.add(c.input[k] as string);
    if (isUuid(c.input.leadId)) leads.add(c.input.leadId as string);
    if (isUuid(c.input.issueId)) issues.add(c.input.issueId as string);
    if (isUuid(c.input.orderId)) orders.add(c.input.orderId as string);
    if (isUuid(c.input.reportId)) reports.add(c.input.reportId as string);
    if (isUuid(c.input.requestId)) (c.name === 'decide_advance' ? advances : c.name === 'decide_reimbursement' ? reimb : leaves).add(c.input.requestId as string);
  }
  type R = { id: string; n: string }[];
  const ids = (s: Set<string>) => [...s];
  const q = (set: Set<string>, run: (ids: string[]) => Promise<R>) => (set.size ? run(ids(set)).catch(() => [] as R) : Promise.resolve([] as R));
  const [p, t, k, l, adv, rb, en, st, pay, ch, ld, is, od, rp] = await Promise.all([
    q(people, (x) => sql<R>`select id, trim(first_name || ' ' || last_name) as n from profiles where id in ${sql(x)}`),
    q(tasks, (x) => sql<R>`select id, title as n from tasks where id in ${sql(x)}`),
    q(plans, (x) => sql<R>`select k.id, trim(p.first_name || ' ' || p.last_name) || ' · ' || to_char(k.month, 'YYYY-MM') as n from kpi_plans k join profiles p on p.id = k.user_id where k.id in ${sql(x)}`),
    q(leaves, (x) => sql<R>`select r.id, trim(p.first_name || ' ' || p.last_name) || ' · ' || r.from_day::text || ' — ' || r.to_day::text as n from leave_requests r join profiles p on p.id = r.user_id where r.id in ${sql(x)}`),
    q(advances, (x) => sql<R>`select r.id, trim(p.first_name || ' ' || p.last_name) || ' · ' || r.amount::bigint::text as n from advance_requests r join profiles p on p.id = r.staff_id where r.id in ${sql(x)}`),
    q(reimb, (x) => sql<R>`select r.id, trim(p.first_name || ' ' || p.last_name) || ' · ' || r.title || ' · ' || r.amount::bigint::text as n from reimbursements r join profiles p on p.id = r.staff_id where r.id in ${sql(x)}`),
    q(entries, (x) => sql<R>`select e.id, trim(p.first_name || ' ' || p.last_name) || ' · ' || e.title || ' · ' || e.amount::bigint::text || ' · ' || to_char(e.period, 'YYYY-MM') as n from finance_entries e join profiles p on p.id = e.staff_id where e.id in ${sql(x)}`),
    q(students, (x) => sql<R>`select id, full_name as n from crm_students where id in ${sql(x)}`),
    q(payments, (x) => sql<R>`select y.id, coalesce(s.full_name, '?') || ' · ' || y.amount::bigint::text || ' · ' || y.paid_at::text as n from crm_payments y left join crm_students s on s.id = y.student_id where y.id in ${sql(x)}`),
    q(charges, (x) => sql<R>`select id, amount::bigint::text || ' · ' || due_date::text as n from crm_charges where id in ${sql(x)}`),
    q(leads, (x) => sql<R>`select id, coalesce(name, '') || ' · ' || coalesce(phone, '') as n from crm_leads where id in ${sql(x)}`),
    q(issues, (x) => sql<R>`select id, title as n from issues where id in ${sql(x)}`),
    q(orders, (x) => sql<R>`select o.id, trim(p.first_name || ' ' || p.last_name) || ' · ' || i.name || ' · ' || o.star_cost::text || ' ★' as n from market_orders o join profiles p on p.id = o.user_id join market_items i on i.id = o.item_id where o.id in ${sql(x)}`),
    q(reports, (x) => sql<R>`select d.id, trim(p.first_name || ' ' || p.last_name) || ' · ' || to_char(d.month, 'YYYY-MM') as n from self_development d join profiles p on p.id = d.user_id where d.id in ${sql(x)}`),
  ]);
  // Sums inside the resolved text get thousand separators.
  const pretty = (rows: R) => rows.map((r) => ({ id: r.id, n: r.n.replace(/(^|· )(-?\d{4,})(?= ·|$)/g, (_m, a: string, d: string) => `${a}${som(Number(d))}`) }));
  // edit_task: the card shows the old deadline next to the new one.
  const moved = calls.filter((c) => c.name === 'edit_task' && isUuid(c.input.taskId) && typeof c.input.deadline === 'string').map((c) => c.input.taskId as string);
  const oldDeadline = new Map(
    (moved.length
      ? await sql<R>`select id, to_char(deadline at time zone 'Asia/Tashkent', 'YYYY-MM-DD HH24:MI') as n from tasks where id in ${sql(moved)}`.catch(() => [] as R)
      : []
    ).map((r) => [r.id, r.n]),
  );
  const nameOf = new Map([...p, ...t, ...k, ...l, ...pretty(adv), ...pretty(rb), ...pretty(en), ...st, ...pretty(pay), ...pretty(ch), ...ld, ...is, ...od, ...rp].map((r) => [r.id, r.n]));

  const out: Record<string, Line[]> = {};
  for (const c of calls) {
    const lines: Line[] = [];
    const who = ['staffId', 'userId', 'assigneeId'].map((x) => c.input[x]).find(isUuid);
    if (who) lines.push(['person', nameOf.get(who) ?? '?']);
    if (isUuid(c.input.taskId)) lines.push(['task', nameOf.get(c.input.taskId) ?? '?']);
    if (isUuid(c.input.planId)) lines.push(['plan', nameOf.get(c.input.planId) ?? '?']);
    if (isUuid(c.input.requestId)) lines.push(['request', nameOf.get(c.input.requestId) ?? '?']);
    if (isUuid(c.input.entryId)) lines.push(['entry', nameOf.get(c.input.entryId) ?? '?']);
    if (isUuid(c.input.studentId)) lines.push(['student', nameOf.get(c.input.studentId) ?? '?']);
    if (Array.isArray(c.input.studentIds)) lines.push(['students', c.input.studentIds.map((x) => (isUuid(x) ? nameOf.get(x) ?? '?' : '?')).join(', ')]);
    if (isUuid(c.input.paymentId)) lines.push(['payment', nameOf.get(c.input.paymentId) ?? '?']);
    for (const k of ['chargeId', 'cancelChargeId']) if (isUuid(c.input[k])) lines.push(['charge', nameOf.get(c.input[k] as string) ?? '?']);
    if (isUuid(c.input.leadId)) lines.push(['lead', nameOf.get(c.input.leadId) ?? '?']);
    if (isUuid(c.input.issueId)) lines.push(['issue', nameOf.get(c.input.issueId) ?? '?']);
    if (isUuid(c.input.orderId)) lines.push(['order', nameOf.get(c.input.orderId) ?? '?']);
    if (isUuid(c.input.reportId)) lines.push(['report', nameOf.get(c.input.reportId) ?? '?']);
    if (c.name === 'pay_all_remaining') {
      // What «pay everyone» will actually pay right now.
      const m = typeof c.input.month === 'string' && /^\d{4}-\d{2}/.test(c.input.month) ? `${c.input.month.slice(0, 7)}-01` : null;
      if (m) {
        const owed = (await loadPayLines(m).catch(() => [])).filter((x) => x.remaining > 0);
        lines.push(['people', String(owed.length)], ['amount', som(totals(owed).remaining)]);
      }
    }
    if (typeof c.input.delta === 'number') lines.push(['stars', `${c.input.delta > 0 ? '+' : ''}${c.input.delta}`]);
    for (const m of MONEY) if (typeof c.input[m] === 'number') lines.push([m === 'fee' || m === 'bonusAmount' ? m : 'amount', som(c.input[m] as number)]);
    for (const f of PLAIN) {
      const v = c.input[f];
      if (v === undefined || v === null || v === '') continue;
      if (f === 'deadline' && c.name === 'edit_task' && oldDeadline.has(c.input.taskId as string)) {
        lines.push([f, `${oldDeadline.get(c.input.taskId as string)} → ${String(v).replace('T', ' ').slice(0, 16)}`]);
        continue;
      }
      lines.push([f, typeof v === 'boolean' ? (v ? '✓' : '✗') : String(v).slice(0, 400)]);
    }
    out[c.id] = lines;
  }
  return out;
}
