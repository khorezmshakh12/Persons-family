import 'server-only';
import { sql } from '@/lib/db/client';
import { addDaysToKey, tashkentDayKey } from '@/lib/time';
import { loadWorkCalendar } from '@/lib/work-calendar';
import { loadStudentsData, REAL_PAYMENT, type StudentsData } from '@/lib/ops-students';
import { buildCallsData, emptyCallsData, type CallInfo, type CallsData, type PlanInfo, type ResultItem } from '@/lib/ops-calls-rules';

export type { CallsData } from '@/lib/ops-calls-rules';
export { emptyCallsData } from '@/lib/ops-calls-rules';

// Operation HQ › Qo'ng'iroqlar (owner, 2026-12-15): debtors to call, planned
// calls, broken promises and every call result. Pass the page's already
// loaded `students` so this costs one extra query batch, not a second
// students load.

const PARENT_TAG: Record<string, string> = { father: ' (ota)', mother: ' (ona)', guardian: ' (vasiy)' };

/**
 * `money: false` (Sales manager) follows the students convention: each
 * student's debt (balance) stays visible, collected money does not
 * (kpis.promisePaid is null).
 */
export async function loadCallsData(opts: { money?: boolean; students?: StudentsData } = {}): Promise<CallsData> {
  const money = opts.money ?? true;
  const today = tashkentDayKey();
  try {
    const from = addDaysToKey(today, -120);
    const payFrom = addDaysToKey(today, -75);
    const [students, calls, lastDebt, plans, payments, parents, groups, cal] = await Promise.all([
      opts.students ? Promise.resolve(opts.students) : loadStudentsData({ money }),
      sql<(ResultItem & { kind: CallInfo['kind'] })[]>`
        select c.id, c.student_id as "studentId", coalesce(s.full_name, '') as name, c.kind, c.result,
          c.promised_date::text as promised, c.next_call_day::text as next, c.note,
          coalesce(p.first_name || ' ' || p.last_name, '') as actor, c.created_at::text as at,
          (c.created_at at time zone 'Asia/Tashkent')::date::text as day
        from crm_debt_calls c left join crm_students s on s.id = c.student_id left join profiles p on p.id = c.actor
        where c.created_at >= (${from}::date::timestamp at time zone 'Asia/Tashkent')
        order by c.created_at desc limit 4000`,
      sql<(CallInfo & { sid: string })[]>`
        select distinct on (c.student_id) c.student_id as sid, c.kind, c.result, c.promised_date::text as promised, c.note,
          coalesce(p.first_name || ' ' || p.last_name, '') as actor, c.created_at::text as at,
          (c.created_at at time zone 'Asia/Tashkent')::date::text as day
        from crm_debt_calls c left join profiles p on p.id = c.actor
        where c.kind = 'debt' order by c.student_id, c.created_at desc`,
      sql<(PlanInfo & { studentId: string })[]>`
        select id, student_id as "studentId", kind, due_day::text as due, note, origin
        from crm_call_plans where status = 'planned' order by due_day`,
      sql<{ studentId: string; day: string; amount: number }[]>`
        select y.student_id as "studentId", y.paid_at::text as day, y.amount from crm_payments y
        where y.student_id is not null and not y.is_refund and y.amount > 0 and y.paid_at >= ${payFrom} and ${REAL_PAYMENT()}`,
      sql<{ sid: string; name: string; phone: string; kind: string }[]>`
        select distinct on (student_id) student_id as sid, coalesce(name, '') as name, phone, kind from crm_contacts
        where student_id is not null and kind <> 'student' and coalesce(phone, '') <> ''
        order by student_id, is_primary desc, created_at`,
      sql<{ sid: string; name: string }[]>`
        select e.student_id as sid, string_agg(distinct g.name, ', ') as name
        from crm_enrollments e join crm_groups g on g.id = e.group_id
        where e.status = 'active' group by e.student_id`,
      loadWorkCalendar(today, addDaysToKey(today, 200)),
    ]);
    return buildCallsData({
      today,
      money,
      students: students.rows.map((s) => ({
        id: s.id,
        name: s.name,
        archived: s.status === 'archived',
        balance: s.balance,
        openDays: s.grade.openDays,
        phone: s.phone,
      })),
      parents: new Map(parents.map((p) => [p.sid, { who: `${p.name || p.phone}${PARENT_TAG[p.kind] ?? ''}`, phone: p.phone }])),
      groups: new Map(groups.map((g) => [g.sid, g.name])),
      calls: [...calls],
      lastDebt: new Map(lastDebt.map(({ sid, ...c }) => [sid, c])),
      plans: [...plans],
      payments: [...payments],
      workOff: { weekly: cal.weeklyOff, days: cal.days.filter((d) => d.dayOff).map((d) => d.day) },
    });
  } catch (error) {
    console.error('[ops-calls] load failed', error instanceof Error ? error.message : error);
    return emptyCallsData(today, true);
  }
}
