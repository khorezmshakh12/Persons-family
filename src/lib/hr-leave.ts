/**
 * HR › Ta'til va Ishga olish (Core'dan ko'chgan, owner 2026-11-21).
 * Ta'til: xodim so'raydi → CEO / COO / HR (leave.review) tasdiqlaydi yoki
 * izoh bilan rad etadi; qaror bekor qilinsa yana «kutilmoqda» bo'ladi.
 * Ishga olish: vakansiya, ariza / suhbat / offer soni, yopish va qayta ochish.
 * Client-safe.
 */

export const LEAVE_KINDS = ['vacation', 'sick', 'day_off', 'remote'] as const;
export type LeaveKind = (typeof LEAVE_KINDS)[number];
export const LEAVE_KIND_LABEL: Record<LeaveKind, string> = {
  vacation: 'Ta’til',
  sick: 'Kasallik',
  day_off: 'Bir kunlik ruxsat',
  remote: 'Masofadan ish',
};

export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';
export const LEAVE_STATUS_LABEL: Record<LeaveStatus, string> = {
  pending: 'Kutilmoqda',
  approved: 'Tasdiqlangan',
  rejected: 'Rad etilgan',
  cancelled: 'Bekor qilingan',
};

export type LeaveRow = {
  id: string;
  userId: string;
  name: string;
  kind: LeaveKind;
  from: string;
  to: string;
  days: number;
  reason: string | null;
  status: LeaveStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  note: string | null;
  createdAt: string;
};

export type Vacancy = {
  id: string;
  title: string;
  dept: string;
  seats: number;
  status: 'open' | 'closed';
  openedAt: string;
  closedAt: string | null;
  applicants: number;
  interviews: number;
  offers: number;
  note: string | null;
};

/** Inclusive day count between two YYYY-MM-DD keys. */
export function leaveDays(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export const fmtDayKey = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.${d.slice(0, 4)}`;

/* ─── Ta'tilda = ishda emas (owner 2026-12-15) ─────────────────────────────
 * CEO / HR tasdiqlagan ta'til, kasallik yoki bir kunlik ruxsat kunlari xodim
 * ishda emas: o'sha kunlari checklist, vazifa, hisobot va eslatmalar talab
 * qilinmaydi, unga yangi vazifa berilmaydi. «Masofadan ish» — ish kuni.
 * Hammasi o'qish paytida leave_requests'dan hisoblanadi: ruxsat bekor qilinsa
 * yoki qayta ochilsa (status → pending) talablar o'z-o'zidan qaytadi. */

export const LEAVE_AWAY_KINDS = ['vacation', 'sick', 'day_off'] as const satisfies readonly LeaveKind[];

export type LeaveSpan = {
  userId: string;
  /** First day away, YYYY-MM-DD (Tashkent), inclusive. */
  from: string;
  /** Last day away, YYYY-MM-DD (Tashkent), inclusive. */
  to: string;
  kind: LeaveKind;
  /** When given, only 'approved' counts. Loaders return approved spans only. */
  status?: LeaveStatus;
};

/** Does this span make the person "away" (approved + vacation/sick/day off)? */
export function isAwaySpan(s: LeaveSpan): boolean {
  return (LEAVE_AWAY_KINDS as readonly string[]).includes(s.kind) && (s.status === undefined || s.status === 'approved');
}

/** (userId, day) → the approved away span covering that day, or null. */
export function awayTester(spans: readonly LeaveSpan[]): (userId: string, day: string) => LeaveSpan | null {
  const byUser = new Map<string, LeaveSpan[]>();
  for (const s of spans) {
    if (!isAwaySpan(s) || s.from > s.to) continue;
    if (!byUser.has(s.userId)) byUser.set(s.userId, []);
    byUser.get(s.userId)!.push(s);
  }
  return (userId, day) => byUser.get(userId)?.find((s) => s.from <= day && day <= s.to) ?? null;
}

/** The away span blocking a new / moved task: the assignee is away today, or
 * the deadline day falls inside an away span. Null when the task may go ahead. */
export function taskLeaveConflict(
  spans: readonly LeaveSpan[],
  userId: string,
  today: string,
  deadlineDay: string | null,
): LeaveSpan | null {
  const away = awayTester(spans);
  return away(userId, today) ?? (deadlineDay ? away(userId, deadlineDay) : null);
}

const MONTHS_SHORT_UZ = ['yan', 'fev', 'mar', 'apr', 'may', 'iyn', 'iyl', 'avg', 'sen', 'okt', 'noy', 'dek'];

/** «16–20 dek», «28 noy – 3 dek», «16 dek» — a calm short range for chips. */
export function fmtLeaveRange(from: string, to: string): string {
  const d = (k: string) => Number(k.slice(8, 10));
  const m = (k: string) => MONTHS_SHORT_UZ[Number(k.slice(5, 7)) - 1];
  if (from === to) return `${d(from)} ${m(from)}`;
  if (from.slice(0, 7) === to.slice(0, 7)) return `${d(from)}–${d(to)} ${m(to)}`;
  return `${d(from)} ${m(from)} – ${d(to)} ${m(to)}`;
}

/** «16.12 – 20.12» (or «16.12» for one day). */
export function fmtLeaveDots(from: string, to: string): string {
  const f = (k: string) => `${k.slice(8, 10)}.${k.slice(5, 7)}`;
  return from === to ? f(from) : `${f(from)} – ${f(to)}`;
}

const MONTHS_LONG_UZ = ['yanvar', 'fevral', 'mart', 'aprel', 'may', 'iyun', 'iyul', 'avgust', 'sentabr', 'oktabr', 'noyabr', 'dekabr'];

/** Short range in the UI language: uz «16–20 dek», en «Dec 16 – Dec 20». */
export function fmtLeaveRangeFor(locale: string, from: string, to: string): string {
  if (locale === 'uz') return fmtLeaveRange(from, to);
  const f = (k: string) =>
    new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' }).format(new Date(`${k}T00:00:00Z`));
  return from === to ? f(from) : `${f(from)} – ${f(to)}`;
}

/** One day in the UI language: uz «21-dekabr», en «December 21». */
export function fmtDayLongFor(locale: string, day: string): string {
  if (locale === 'uz') return `${Number(day.slice(8, 10))}-${MONTHS_LONG_UZ[Number(day.slice(5, 7)) - 1]}`;
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
}

/** The first day back after a span (the day after `to`). */
export function dayAfter(day: string): string {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}
