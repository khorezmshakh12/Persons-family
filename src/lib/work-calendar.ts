import 'server-only';
import { sql } from '@/lib/db/client';
import { botOffReasonFrom, weekdayOf, type BotSwitch, type WorkCalendar } from '@/lib/work-days';

export { dayOffTester, botOffReasonFrom } from '@/lib/work-days';
export type { OffDay, WorkCalendar, BotSwitch } from '@/lib/work-days';

/** Dam olish kunlari + bot o'chirgichlari (Platforma › Bot va dam olish
 * kunlari). Every reader is fail-safe: if the tables are missing or the
 * query fails, the old rule holds — Sunday is a day off, every bot is on. */

const FALLBACK: WorkCalendar = { weeklyOff: [0], botsWeeklyOff: [], days: [] };

export async function loadWorkCalendar(from?: string, to?: string): Promise<WorkCalendar> {
  try {
    const [[cal], days] = await Promise.all([
      sql<{ weekly_off: number[]; bots_weekly_off: number[] }[]>`select weekly_off, bots_weekly_off from work_calendar where id`,
      sql<{ day: string; day_off: boolean; bots_off: boolean; note: string }[]>`
        select day::text as day, day_off, bots_off, note from off_days
        where day >= ${from ?? '2000-01-01'}::date and day <= ${to ?? '2100-01-01'}::date
        order by day`,
    ]);
    return {
      weeklyOff: (cal?.weekly_off ?? FALLBACK.weeklyOff).map(Number),
      botsWeeklyOff: (cal?.bots_weekly_off ?? []).map(Number),
      days: days.map((d) => ({ day: d.day, dayOff: d.day_off, botsOff: d.bots_off, note: d.note })),
    };
  } catch {
    return FALLBACK;
  }
}

/** Is this Tashkent day a day off (no daily checklist, no daily reports)?
 * The note for a dated day off, '' for a weekly one, null for a work day. */
export async function dayOffInfo(day: string): Promise<string | null> {
  const cal = await loadWorkCalendar(day, day);
  const d = cal.days.find((x) => x.day === day && x.dayOff);
  if (d) return d.note;
  return cal.weeklyOff.includes(weekdayOf(day)) ? '' : null;
}

export async function isDayOff(day: string): Promise<boolean> {
  return (await dayOffInfo(day)) !== null;
}

export async function loadBotSwitches(): Promise<BotSwitch[]> {
  try {
    const rows = await sql<{ job: string; enabled: boolean; off_weekdays: number[] }[]>`select job, enabled, off_weekdays from bot_switches`;
    return rows.map((r) => ({ job: r.job, enabled: r.enabled, offWeekdays: r.off_weekdays.map(Number) }));
  } catch {
    return [];
  }
}

/** Why the bot `job` must stay quiet on `day`, or null when it may talk. */
export async function botOffReason(job: string, day: string): Promise<string | null> {
  const [cal, switches] = await Promise.all([loadWorkCalendar(day, day), loadBotSwitches()]);
  return botOffReasonFrom(cal, switches, job, day);
}

/** Last run of each bot for Platforma › Bot va dam olish kunlari. crm-reports
 * logs one job name for its four kinds; the kind sits in the JSON detail. */
export async function loadBotLastRuns(keys: readonly string[]): Promise<Record<string, { at: string; ok: boolean; quiet: boolean }>> {
  try {
    const rows = await sql<{ job: string; kind: string | null; at: string; ok: boolean; quiet: boolean }[]>`
      select distinct on (job, kind) job, kind, at, ok, quiet from (
        select job, substring(detail from '"kind":"([a-z]+)"') as kind, to_char(started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, ok,
          (detail like '[jim:%' or detail like '%"skipped":"bot-off"%') as quiet
        from cron_runs where started_at > now() - interval '35 days'
      ) r
      order by job, kind, at desc`;
    const out: Record<string, { at: string; ok: boolean; quiet: boolean }> = {};
    for (const k of keys) {
      const [job, kind] = k.split(':');
      const r = rows.find((x) => x.job === job && (kind ? x.kind === kind : true));
      if (r) out[k] = { at: r.at, ok: r.ok, quiet: r.quiet };
    }
    return out;
  } catch {
    return {};
  }
}
