// Operation HQ › Statistika › Lidlar (owner, 2026-12-15): the period presets
// and the small maths the lead statistics share. Pure (day keys in, numbers
// out) so it is unit-tested without a DB; the SQL lives in ops-lead-stats.ts.

export type LeadPeriodKey = 'week' | 'month' | 'd30' | 'd90';

/** Order the presets appear in (bu hafta · bu oy · 30 kun · 90 kun). */
export const LEAD_PERIODS: LeadPeriodKey[] = ['week', 'month', 'd30', 'd90'];

/** Speed-to-lead is measured from this Tashkent day on. The 2026-10-23
 * migration (ops_sales) back-filled first_contact_at = created_at for every
 * older lead, so their "0 minutes" is not a real reply time. */
export const SPEED_SINCE = '2026-10-23';

function addDays(key: string, days: number): string {
  return new Date(Date.parse(`${key}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** Inclusive Tashkent day range of a preset ending `today` ('YYYY-MM-DD'). */
export function leadPeriodRange(key: LeadPeriodKey, today: string): { from: string; to: string } {
  if (key === 'month') return { from: `${today.slice(0, 8)}01`, to: today };
  if (key === 'week') {
    const dow = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
    return { from: addDays(today, -((dow + 6) % 7)), to: today };
  }
  return { from: addDays(today, key === 'd30' ? -29 : -89), to: today };
}

/** Median of the finite numbers, or null when there are none. */
export function median(xs: readonly number[]): number | null {
  const v = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** Whole percent of part / whole; 0 when there is nothing to divide by. */
export function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

/** «12 daq», «3 soat 5 daq», «2 kun 4 soat» — caller passes the unit words. */
export function splitMinutes(min: number): { d: number; h: number; m: number } {
  const total = Math.max(0, Math.round(min));
  return { d: Math.floor(total / 1440), h: Math.floor((total % 1440) / 60), m: total % 60 };
}
