/** Pure helpers for the work calendar (client-safe, unit-tested). The data
 * side lives in work-calendar.ts. */

export type OffDay = { day: string; dayOff: boolean; botsOff: boolean; note: string };
export type WorkCalendar = { weeklyOff: number[]; botsWeeklyOff: number[]; days: OffDay[] };
export type BotSwitch = { job: string; enabled: boolean; offWeekdays: number[] };

/** 0 = Sunday … 6 = Saturday for a 'YYYY-MM-DD' Tashkent day key. */
export function weekdayOf(dayKey: string): number {
  return new Date(`${dayKey}T00:00:00Z`).getUTCDay();
}

/** Day-off test over a loaded calendar: a weekly day off or a dated one. */
export function dayOffTester(cal: WorkCalendar): (day: string) => boolean {
  const dated = new Set(cal.days.filter((d) => d.dayOff).map((d) => d.day));
  const weekly = new Set(cal.weeklyOff);
  return (day) => dated.has(day) || weekly.has(weekdayOf(day));
}

/** Why the bot `job` must stay quiet on `day`, or null when it may talk. */
export function botOffReasonFrom(cal: WorkCalendar, switches: BotSwitch[], job: string, day: string): string | null {
  const wd = weekdayOf(day);
  const sw = switches.find((s) => s.job === job);
  if (sw && !sw.enabled) return 'switched-off';
  if (sw?.offWeekdays.includes(wd)) return 'weekday-off';
  if (cal.botsWeeklyOff.includes(wd)) return 'bots-weekly-off';
  if (cal.days.some((d) => d.day === day && d.botsOff)) return 'bots-day-off';
  return null;
}

/** Only real weekday numbers, unique and sorted. */
export function cleanWeekdays(xs: readonly number[]): number[] {
  return [...new Set(xs.filter((x) => Number.isInteger(x) && x >= 0 && x <= 6))].sort((a, b) => a - b);
}
