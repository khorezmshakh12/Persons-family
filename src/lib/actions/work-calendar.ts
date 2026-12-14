'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { getAuthState } from '@/lib/auth/session';
import { sql } from '@/lib/db/client';
import { logSystemAction } from '@/lib/audit-log';
import { BOT_JOB_KEYS } from '@/lib/bot-jobs';
import { tashkentDayKey } from '@/lib/time';
import { cleanWeekdays } from '@/lib/work-days';

// Platforma › Bot va dam olish kunlari (owner, 2026-12-14): only someone who
// HOLDS the CEO position changes it; COO sees it read-only. Every change is
// one row (or one flag) and is undone the same way it was made.

export type CalendarActionState = { error?: string } | undefined;

async function requireCeo() {
  const { user, profile } = await getAuthState();
  if (!user || !profile) return { error: 'sessionExpired' as const };
  const held = profile.roles ?? [profile.role];
  if (!held.includes('ceo')) return { error: 'forbidden' as const };
  return { id: profile.id };
}

const weekdays = z.array(z.number().int().min(0).max(6)).max(7);
const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Weekly days off (checklist + daily reports) and weekly "bots quiet" days. */
export async function setWeeklyCalendarAction(input: { weeklyOff: number[]; botsWeeklyOff: number[] }): Promise<CalendarActionState> {
  const g = await requireCeo();
  if ('error' in g) return g;
  const p = z.object({ weeklyOff: weekdays, botsWeeklyOff: weekdays }).safeParse(input);
  if (!p.success) return { error: 'invalidInput' };
  // At least one work day must stay, or nothing would ever be required.
  const off = cleanWeekdays(p.data.weeklyOff);
  if (off.length >= 7) return { error: 'noWorkDays' };
  const bots = cleanWeekdays(p.data.botsWeeklyOff);
  try {
    await sql`
      insert into work_calendar (id, weekly_off, bots_weekly_off, updated_by, updated_at)
      values (true, ${off}::smallint[], ${bots}::smallint[], ${g.id}, now())
      on conflict (id) do update set weekly_off = excluded.weekly_off, bots_weekly_off = excluded.bots_weekly_off,
        updated_by = excluded.updated_by, updated_at = now()`;
  } catch {
    return { error: 'saveFailed' };
  }
  logSystemAction('work_calendar', `weekly_off=${off.join(',')} bots_weekly_off=${bots.join(',')}`);
  revalidatePath('/', 'layout');
  return undefined;
}

/** Mark one date: day off and/or bots quiet, with a note. */
export async function setOffDayAction(input: { day: string; dayOff: boolean; botsOff: boolean; note: string }): Promise<CalendarActionState> {
  const g = await requireCeo();
  if ('error' in g) return g;
  const p = z
    .object({ day: dayKey, dayOff: z.boolean(), botsOff: z.boolean(), note: z.string().trim().max(200) })
    .safeParse(input);
  if (!p.success) return { error: 'invalidInput' };
  const v = p.data;
  // Past days are history (stats, reports already sent) — only today onward.
  if (v.day < tashkentDayKey()) return { error: 'pastDay' };
  try {
    if (!v.dayOff && !v.botsOff) {
      await sql`delete from off_days where day = ${v.day}::date`;
    } else {
      await sql`
        insert into off_days (day, day_off, bots_off, note, created_by)
        values (${v.day}::date, ${v.dayOff}, ${v.botsOff}, ${v.note}, ${g.id})
        on conflict (day) do update set day_off = excluded.day_off, bots_off = excluded.bots_off,
          note = excluded.note, created_by = excluded.created_by, created_at = now()`;
    }
  } catch {
    return { error: 'saveFailed' };
  }
  logSystemAction('off_day', `${v.day}: day_off=${v.dayOff} bots_off=${v.botsOff} ${v.note}`.trim());
  revalidatePath('/', 'layout');
  return undefined;
}

export async function removeOffDayAction(day: string): Promise<CalendarActionState> {
  const g = await requireCeo();
  if ('error' in g) return g;
  if (!dayKey.safeParse(day).success) return { error: 'invalidInput' };
  if (day < tashkentDayKey()) return { error: 'pastDay' };
  try {
    await sql`delete from off_days where day = ${day}::date`;
  } catch {
    return { error: 'saveFailed' };
  }
  logSystemAction('off_day', `${day}: removed`);
  revalidatePath('/', 'layout');
  return undefined;
}

/** One bot: on/off and the weekdays it stays quiet. */
export async function setBotSwitchAction(input: { job: string; enabled: boolean; offWeekdays: number[] }): Promise<CalendarActionState> {
  const g = await requireCeo();
  if ('error' in g) return g;
  const p = z.object({ job: z.string().max(80), enabled: z.boolean(), offWeekdays: weekdays }).safeParse(input);
  if (!p.success || !BOT_JOB_KEYS.has(p.data.job)) return { error: 'invalidInput' };
  const v = p.data;
  const off = cleanWeekdays(v.offWeekdays);
  try {
    await sql`
      insert into bot_switches (job, enabled, off_weekdays, updated_by, updated_at)
      values (${v.job}, ${v.enabled}, ${off}::smallint[], ${g.id}, now())
      on conflict (job) do update set enabled = excluded.enabled, off_weekdays = excluded.off_weekdays,
        updated_by = excluded.updated_by, updated_at = now()`;
  } catch {
    return { error: 'saveFailed' };
  }
  logSystemAction('bot_switch', `${v.job}: ${v.enabled ? 'on' : 'off'}${off.length ? ` quiet=${off.join(',')}` : ''}`);
  revalidatePath('/', 'layout');
  return undefined;
}
