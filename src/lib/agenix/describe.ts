import 'server-only';
import { sql } from '@/lib/db/client';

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
  'pctBad', 'pctGood', 'pctGreat', 'kind', 'method', 'date', 'grade', 'category', 'comment',
];
const MONEY = ['amount', 'sum', 'fee', 'price'];

export async function describeCalls(calls: Call[]): Promise<Record<string, Line[]>> {
  const people = new Set<string>();
  const tasks = new Set<string>();
  const plans = new Set<string>();
  const leaves = new Set<string>();
  for (const c of calls) {
    for (const k of ['staffId', 'userId', 'assigneeId']) if (isUuid(c.input[k])) people.add(c.input[k] as string);
    if (isUuid(c.input.taskId)) tasks.add(c.input.taskId as string);
    if (isUuid(c.input.planId)) plans.add(c.input.planId as string);
    if (isUuid(c.input.requestId)) leaves.add(c.input.requestId as string);
  }
  const ids = (s: Set<string>) => [...s];
  const [p, t, k, l] = await Promise.all([
    people.size ? sql<{ id: string; n: string }[]>`select id, trim(first_name || ' ' || last_name) as n from profiles where id in ${sql(ids(people))}` : [],
    tasks.size ? sql<{ id: string; n: string }[]>`select id, title as n from tasks where id in ${sql(ids(tasks))}` : [],
    plans.size
      ? sql<{ id: string; n: string }[]>`select k.id, trim(p.first_name || ' ' || p.last_name) || ' · ' || to_char(k.month, 'YYYY-MM') as n
          from kpi_plans k join profiles p on p.id = k.user_id where k.id in ${sql(ids(plans))}`
      : [],
    leaves.size
      ? sql<{ id: string; n: string }[]>`select r.id, trim(p.first_name || ' ' || p.last_name) || ' · ' || r.from_day::text || ' — ' || r.to_day::text as n
          from leave_requests r join profiles p on p.id = r.user_id where r.id in ${sql(ids(leaves))}`
      : [],
  ]).catch(() => [[], [], [], []] as { id: string; n: string }[][]);
  const nameOf = new Map([...p, ...t, ...k, ...l].map((r) => [r.id, r.n]));

  const out: Record<string, Line[]> = {};
  for (const c of calls) {
    const lines: Line[] = [];
    const who = ['staffId', 'userId', 'assigneeId'].map((x) => c.input[x]).find(isUuid);
    if (who) lines.push(['person', nameOf.get(who) ?? '?']);
    if (isUuid(c.input.taskId)) lines.push(['task', nameOf.get(c.input.taskId) ?? '?']);
    if (isUuid(c.input.planId)) lines.push(['plan', nameOf.get(c.input.planId) ?? '?']);
    if (isUuid(c.input.requestId)) lines.push(['request', nameOf.get(c.input.requestId) ?? '?']);
    if (typeof c.input.delta === 'number') lines.push(['stars', `${c.input.delta > 0 ? '+' : ''}${c.input.delta}`]);
    for (const m of MONEY) if (typeof c.input[m] === 'number') lines.push(['amount', som(c.input[m] as number)]);
    for (const f of PLAIN) {
      const v = c.input[f];
      if (v === undefined || v === null || v === '') continue;
      lines.push([f, typeof v === 'boolean' ? (v ? '✓' : '✗') : String(v).slice(0, 400)]);
    }
    out[c.id] = lines;
  }
  return out;
}
