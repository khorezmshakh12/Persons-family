import 'server-only';
import { sql } from '@/lib/db/client';
import { tashkentDayKey } from '@/lib/time';
import {
  LEAD_PERIODS,
  SPEED_SINCE,
  leadPeriodRange,
  median,
  percent,
  type LeadPeriodKey,
} from '@/lib/ops-lead-periods';

// Operation HQ › Statistika › Lidlar (owner, 2026-12-15): funnel, sources,
// lost reasons, speed-to-lead and per-owner figures from crm_leads. Every
// count is SQL over real columns; a lead belongs to a period by the Tashkent
// day it came in (created_at). Archived (deleted) leads are left out.
//
// Stage model (migrations 20261015120000 / 20261023140000, actions/sales.ts):
//   * Bog'lanildi  — first_contact_at is set by any move, comment, message or
//     trial booking; a trial or a join also counts as contacted.
//   * Sinovga yozildi — trial_date is not null.
//   * O'qishga yozildi — converted_student_id, a 'joined' stage or status 'won'.
//   * Rad etdi — a 'lost' stage or status 'lost' (and not joined).
// «Sinovga keldi» is not shown: crm_attendance.is_trial belongs to students,
// not leads, and nothing links a trial visit back to its lead.

export type LeadFunnel = {
  leads: number;
  contacted: number;
  trial: number;
  joined: number;
  joinedTrial: number;
  lost: number;
};
export type LeadSource = { source: string; leads: number; trial: number; joined: number };
export type LeadOwner = {
  id: string | null;
  name: string;
  leads: number;
  trials: number;
  joined: number;
  medianMin: number | null;
  measured: number;
};
export type LeadSpeed = {
  /** Leads with a measurable reply time (since SPEED_SINCE, not entered by staff already contacted). */
  measured: number;
  medianMin: number | null;
  within1h: number;
  /** Replied, or still waiting for more than an hour — the 1-hour denominator. */
  due1h: number;
  within1hPct: number;
  /** Entered by staff as already contacted (first_contact_at = created_at): no reply time. */
  instant: number;
};
export type LeadStats = {
  from: string;
  to: string;
  funnel: LeadFunnel;
  sources: LeadSource[];
  lost: { reason: string; n: number }[];
  speed: LeadSpeed;
  owners: LeadOwner[];
};
export type LeadWaiting = {
  id: string;
  name: string;
  phone: string;
  source: string;
  hours: number;
};
export type LeadStatsData = {
  day: string;
  speedSince: string;
  periods: Record<LeadPeriodKey, LeadStats>;
  /** Open leads nobody has contacted yet, oldest first (max 30). */
  waiting: LeadWaiting[];
  waitingTotal: number;
  waiting24: number;
};

const emptyFunnel = (): LeadFunnel => ({
  leads: 0,
  contacted: 0,
  trial: 0,
  joined: 0,
  joinedTrial: 0,
  lost: 0,
});
const emptySpeed = (): LeadSpeed => ({
  measured: 0,
  medianMin: null,
  within1h: 0,
  due1h: 0,
  within1hPct: 0,
  instant: 0,
});

export function emptyLeadStats(day: string): LeadStatsData {
  const one = (k: LeadPeriodKey): LeadStats => ({
    ...leadPeriodRange(k, day),
    funnel: emptyFunnel(),
    sources: [],
    lost: [],
    speed: emptySpeed(),
    owners: [],
  });
  const periods: Record<LeadPeriodKey, LeadStats> = {
    week: one('week'),
    month: one('month'),
    d30: one('d30'),
    d90: one('d90'),
  };
  return { day, speedSince: SPEED_SINCE, periods, waiting: [], waitingTotal: 0, waiting24: 0 };
}

export async function loadLeadStats(today: string = tashkentDayKey()): Promise<LeadStatsData> {
  const out = emptyLeadStats(today);
  const spans = sql.json(LEAD_PERIODS.map((k) => ({ k, ...leadPeriodRange(k, today) })) as never);
  // One lead shape for every query below.
  const lx = () => sql`
    select l.id, l.owner_id, l.trial_date, l.first_contact_at, l.created_at, coalesce(l.lost_reason, '') as lost_reason,
      (l.created_at at time zone 'Asia/Tashkent')::date as day,
      coalesce(nullif(l.source, ''), nullif(src.name, ''), 'other') as source,
      (l.converted_student_id is not null or s.kind = 'joined' or l.status = 'won') as joined,
      (coalesce(s.kind, '') = 'lost' or l.status = 'lost') as lost
    from crm_leads l
    left join crm_lead_sections s on s.id = l.section_id
    left join crm_sources src on src.id = l.source_id
    where l.archived_at is null`;

  const [funnel, sources, lost, owners, waiting] = await Promise.all([
    sql<({ k: LeadPeriodKey } & LeadFunnel)[]>`
      with lx as (${lx()})
      select r.k, count(lx.id)::int as leads,
        count(lx.id) filter (where lx.first_contact_at is not null or lx.trial_date is not null or lx.joined)::int as contacted,
        count(lx.id) filter (where lx.trial_date is not null)::int as trial,
        count(lx.id) filter (where lx.joined)::int as joined,
        count(lx.id) filter (where lx.joined and lx.trial_date is not null)::int as "joinedTrial",
        count(lx.id) filter (where lx.lost and not lx.joined)::int as lost
      from jsonb_to_recordset(${spans}::jsonb) as r(k text, "from" date, "to" date)
      left join lx on lx.day between r."from" and r."to"
      group by r.k`,
    sql<({ k: LeadPeriodKey } & LeadSource)[]>`
      with lx as (${lx()})
      select r.k, lx.source, count(*)::int as leads,
        count(*) filter (where lx.trial_date is not null)::int as trial,
        count(*) filter (where lx.joined)::int as joined
      from jsonb_to_recordset(${spans}::jsonb) as r(k text, "from" date, "to" date)
      join lx on lx.day between r."from" and r."to"
      group by 1, 2 order by 3 desc, 2`,
    sql<{ k: LeadPeriodKey; reason: string; n: number }[]>`
      with lx as (${lx()})
      select r.k, lx.lost_reason as reason, count(*)::int as n
      from jsonb_to_recordset(${spans}::jsonb) as r(k text, "from" date, "to" date)
      join lx on lx.day between r."from" and r."to"
      where lx.lost and not lx.joined
      group by 1, 2 order by 3 desc, 2`,
    // Per period × current owner; reply minutes come back as a list so the
    // period median is the median of every lead, not of owner medians.
    sql<
      {
        k: LeadPeriodKey;
        id: string | null;
        name: string;
        leads: number;
        trials: number;
        joined: number;
        mins: number[];
        lateOpen: number;
        instant: number;
      }[]
    >`
      with lx as (${lx()})
      select r.k, lx.owner_id as id, coalesce(p.first_name || ' ' || p.last_name, '') as name,
        count(*)::int as leads,
        count(*) filter (where lx.trial_date is not null)::int as trials,
        count(*) filter (where lx.joined)::int as joined,
        coalesce(array_agg(round(extract(epoch from lx.first_contact_at - lx.created_at) / 60)::int)
          filter (where lx.day >= ${SPEED_SINCE}::date and lx.first_contact_at > lx.created_at), '{}') as mins,
        count(*) filter (where lx.day >= ${SPEED_SINCE}::date and lx.first_contact_at is null
          and lx.created_at < now() - interval '1 hour')::int as "lateOpen",
        count(*) filter (where lx.day >= ${SPEED_SINCE}::date and lx.first_contact_at = lx.created_at)::int as instant
      from jsonb_to_recordset(${spans}::jsonb) as r(k text, "from" date, "to" date)
      join lx on lx.day between r."from" and r."to"
      left join profiles p on p.id = lx.owner_id
      group by 1, 2, 3 order by 4 desc, 3`,
    sql<(LeadWaiting & { total: number; over24: number })[]>`
      select l.id, coalesce(l.name, '') as name, coalesce(l.phone, '') as phone,
        coalesce(nullif(l.source, ''), nullif(src.name, ''), 'other') as source,
        floor(extract(epoch from now() - l.created_at) / 3600)::int as hours,
        count(*) over ()::int as total,
        (count(*) filter (where l.created_at < now() - interval '24 hours') over ())::int as over24
      from crm_leads l
      left join crm_lead_sections s on s.id = l.section_id
      left join crm_sources src on src.id = l.source_id
      where l.archived_at is null and l.first_contact_at is null and l.converted_student_id is null
        and l.status = 'open' and coalesce(s.kind, '') not in ('joined', 'lost')
        and l.created_at < now() - interval '15 minutes'
      order by l.created_at
      limit 30`,
  ]);

  for (const f of funnel) {
    const { k, ...rest } = f;
    if (out.periods[k]) out.periods[k].funnel = rest;
  }
  for (const s of sources)
    out.periods[s.k]?.sources.push({
      source: s.source,
      leads: s.leads,
      trial: s.trial,
      joined: s.joined,
    });
  for (const l of lost) out.periods[l.k]?.lost.push({ reason: l.reason, n: l.n });

  for (const k of LEAD_PERIODS) {
    const rows = owners.filter((o) => o.k === k);
    const all = rows.flatMap((o) => o.mins ?? []);
    const within1h = all.filter((m) => m <= 60).length;
    const due1h = all.length + rows.reduce((a, o) => a + o.lateOpen, 0);
    out.periods[k].speed = {
      measured: all.length,
      medianMin: median(all),
      within1h,
      due1h,
      within1hPct: percent(within1h, due1h),
      instant: rows.reduce((a, o) => a + o.instant, 0),
    };
    out.periods[k].owners = rows.map((o) => ({
      id: o.id,
      name: o.name.trim(),
      leads: o.leads,
      trials: o.trials,
      joined: o.joined,
      medianMin: median(o.mins ?? []),
      measured: (o.mins ?? []).length,
    }));
  }

  out.waiting = waiting.map(({ id, name, phone, source, hours }) => ({
    id,
    name,
    phone,
    source,
    hours,
  }));
  out.waitingTotal = waiting[0]?.total ?? 0;
  out.waiting24 = waiting[0]?.over24 ?? 0;
  return out;
}
