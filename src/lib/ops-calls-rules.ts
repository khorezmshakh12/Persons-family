// Operation HQ › Qo'ng'iroqlar (owner, 2026-12-15): pure rules of the call day —
// who must be called today, when the next call is due, which promises broke.
// Client-safe (no DB); the loader is src/lib/ops-calls.ts, tests in
// tests/ops-calls.test.ts. Day keys are 'YYYY-MM-DD' Tashkent days.

import { addDaysToKey } from '@/lib/time';
import { daysBetween } from '@/lib/billing';
import { weekdayOf } from '@/lib/work-days';

export const CALL_KINDS = ['debt', 'attendance', 'checkin', 'freeze', 'other'] as const;
export type CallKind = (typeof CALL_KINDS)[number];
export const CALL_RESULTS = ['paid', 'promised', 'no_answer', 'callback', 'refused', 'other'] as const;
export type CallResult = (typeof CALL_RESULTS)[number];
/** Results that make sense on a call that is not about money. */
export const NON_DEBT_RESULTS: readonly CallResult[] = ['no_answer', 'callback', 'other'];
export type PlanOrigin = 'manual' | 'promised' | 'no_answer' | 'callback';

/** How far ahead a call may be planned and a payment promised. */
export const PLAN_MAX_DAYS = 180;
export const PROMISE_MAX_DAYS = 120;
/** The «Rejali» list looks this many days ahead. */
export const PLAN_LOOKAHEAD = 7;
/** «Va'da bajarildi» window. */
export const PROMISE_WINDOW = 30;

/** Debt age buckets: 1–6 info, 7–14 accent, 15–30 soft red, 30+ red. */
export type DebtBucket = 'd1' | 'd7' | 'd15' | 'd30';
export const DEBT_BUCKETS: readonly DebtBucket[] = ['d30', 'd15', 'd7', 'd1'];
export function debtBucket(days: number): DebtBucket {
  if (days > 30) return 'd30';
  if (days >= 15) return 'd15';
  if (days >= 7) return 'd7';
  return 'd1';
}

/** Days off (Platforma › dam olish kunlari) in a form the browser can use. */
export type WorkOff = { weekly: number[]; days: string[] };
export const DEFAULT_WORK_OFF: WorkOff = { weekly: [0], days: [] };
export function offTesterOf(w: WorkOff): (day: string) => boolean {
  const dated = new Set(w.days);
  return (day) => dated.has(day) || w.weekly.includes(weekdayOf(day));
}

/** First working day strictly after `day` (gives up after 30 days off in a row). */
export function nextWorkingDay(day: string, isOff: (d: string) => boolean): string {
  let d = addDaysToKey(day, 1);
  for (let i = 0; i < 30 && isOff(d); i++) d = addDaysToKey(d, 1);
  return d;
}

/**
 * The next call day a result implies when nobody picked one:
 *  - promised → the first working day after the promised day (did they pay?);
 *  - no_answer / callback → the next working day;
 *  - paid / refused / other → no follow-up by itself.
 */
export function autoNextCallDay(result: CallResult, promisedDate: string | null, today: string, isOff: (d: string) => boolean): string | null {
  if (result === 'promised') return nextWorkingDay(promisedDate && promisedDate >= today ? promisedDate : today, isOff);
  if (result === 'no_answer' || result === 'callback') return nextWorkingDay(today, isOff);
  return null;
}

export const planOriginOf = (result: CallResult): PlanOrigin =>
  result === 'promised' || result === 'no_answer' || result === 'callback' ? result : 'manual';

/** A day a call may be planned on: today or later, not too far. */
export function planDayOk(day: string, today: string, maxDays = PLAN_MAX_DAYS): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && day >= today && day <= addDaysToKey(today, maxDays);
}

/** A promise is kept when a real payment came between the call day and the promised day (both inclusive). */
export function isPromiseKept(callDay: string, promised: string, payDays: readonly string[]): boolean {
  return payDays.some((p) => p >= callDay && p <= promised);
}

export type LastCall = { result: string; day: string; promised: string | null };

/** The last debt call was a promise, its day has passed, the student still owes and nothing was paid since the call. */
export function isBrokenPromise(last: LastCall | null, today: string, balance: number, payDays: readonly string[]): boolean {
  if (!last || last.result !== 'promised' || !last.promised) return false;
  if (last.promised >= today || balance >= 0) return false;
  return !payDays.some((p) => p >= last.day);
}

/** Promises whose day fell in the last `window` days (before today) and how many were kept. */
export function promiseStats(
  promises: readonly { day: string; promised: string; payDays: readonly string[] }[],
  today: string,
  window = PROMISE_WINDOW,
): { due: number; kept: number; pct: number | null } {
  const from = addDaysToKey(today, -window);
  const due = promises.filter((p) => p.promised < today && p.promised >= from);
  const kept = due.filter((p) => isPromiseKept(p.day, p.promised, p.payDays)).length;
  return { due: due.length, kept, pct: due.length ? Math.round((kept / due.length) * 100) : null };
}

// ---------------------------------------------------------------------------
// The tab's data
// ---------------------------------------------------------------------------

export type CallInfo = { result: CallResult; kind: CallKind; day: string; at: string; promised: string | null; note: string; actor: string };
export type PlanInfo = { id: string; kind: CallKind; due: string; note: string; origin: PlanOrigin };
/**
 * What a debtor row says:
 *  due — call today; planDue — the planned call is today or late;
 *  broken — the promised day passed unpaid; plan — a call is planned later;
 *  promise — waiting for the promised day; calledToday — done for today.
 */
export type DebtState = 'due' | 'planDue' | 'broken' | 'plan' | 'promise' | 'calledToday';

export type Contactable = {
  studentId: string;
  name: string;
  /** Parent «Ism (ota)», else ''. */
  who: string;
  /** Number to dial: the parent's, else the student's. */
  phone: string;
  group: string;
  /** Debt in so'm (0 when not owing). */
  amount: number;
};
export type DebtItem = Contactable & { days: number; bucket: DebtBucket; last: CallInfo | null; attempts: number; plan: PlanInfo | null; state: DebtState };
export type PlannedItem = Contactable & { plan: PlanInfo; /** today − due: > 0 late, 0 today, < 0 ahead. */ late: number; last: CallInfo | null };
export type BrokenItem = Contactable & { promised: string; callDay: string; late: number; attempts: number; last: CallInfo };
export type ResultItem = CallInfo & { id: string; studentId: string; name: string; next: string | null };

export type CallsData = {
  today: string;
  debtQueue: DebtItem[];
  planned: PlannedItem[];
  brokenPromises: BrokenItem[];
  results: ResultItem[];
  /** Last 7 days, oldest first: calls per result. */
  week: { day: string; counts: Record<CallResult, number> }[];
  buckets: Record<DebtBucket, number>;
  kpis: {
    /** Unique students: broken promise › planned call › debtor. */
    needToday: number;
    needDebt: number;
    needPlanned: number;
    needBroken: number;
    /** Unique students called today. */
    doneToday: number;
    promises: { due: number; kept: number; pct: number | null };
    /** Money paid on kept promises (30 days); null without the money permission. */
    promisePaid: number | null;
  };
  workOff: WorkOff;
  /** The loader failed (tables missing?) — the tab says so instead of «all good». */
  failed?: boolean;
};

export const emptyCallsData = (today: string, failed = false): CallsData => ({
  today,
  debtQueue: [],
  planned: [],
  brokenPromises: [],
  results: [],
  week: [],
  buckets: { d30: 0, d15: 0, d7: 0, d1: 0 },
  workOff: DEFAULT_WORK_OFF,
  kpis: { needToday: 0, needDebt: 0, needPlanned: 0, needBroken: 0, doneToday: 0, promises: { due: 0, kept: 0, pct: null }, promisePaid: null },
  ...(failed ? { failed } : {}),
});

export const zeroCounts = (): Record<CallResult, number> => ({ paid: 0, promised: 0, no_answer: 0, callback: 0, refused: 0, other: 0 });

export type CallsInput = {
  today: string;
  money: boolean;
  students: { id: string; name: string; archived: boolean; balance: number; openDays: number; phone: string }[];
  /** Parent contact with a phone: «Ism (ota)» + phone. */
  parents: Map<string, { who: string; phone: string }>;
  groups: Map<string, string>;
  /** Calls of the last ~120 days, newest first. */
  calls: ResultItem[];
  /** Last debt call per student, all time. */
  lastDebt: Map<string, CallInfo>;
  /** Open plans. */
  plans: (PlanInfo & { studentId: string })[];
  /** Real positive payments of the last ~75 days. */
  payments: { studentId: string; day: string; amount: number }[];
  workOff?: WorkOff;
};

const planOf = (p: PlanInfo): PlanInfo => ({ id: p.id, kind: p.kind, due: p.due, note: p.note, origin: p.origin });

/** Everything the «Qo'ng'iroqlar» tab shows, from loaded rows (pure, unit-tested). */
export function buildCallsData(i: CallsInput): CallsData {
  const { today } = i;
  const payDays = new Map<string, string[]>();
  for (const p of i.payments) payDays.set(p.studentId, [...(payDays.get(p.studentId) ?? []), p.day]);
  const callsBy = new Map<string, ResultItem[]>();
  for (const c of i.calls) callsBy.set(c.studentId, [...(callsBy.get(c.studentId) ?? []), c]);
  const lastAny = (sid: string): CallInfo | null => callsBy.get(sid)?.[0] ?? null;
  const plansBy = new Map<string, (PlanInfo & { studentId: string })[]>();
  for (const p of i.plans) plansBy.set(p.studentId, [...(plansBy.get(p.studentId) ?? []), p]);
  const live = i.students.filter((s) => !s.archived);
  const byId = new Map(live.map((s) => [s.id, s]));
  const contact = (s: CallsInput['students'][number]): Contactable => {
    const par = i.parents.get(s.id);
    return { studentId: s.id, name: s.name, who: par?.who ?? '', phone: par?.phone || s.phone, group: i.groups.get(s.id) ?? '', amount: s.balance < 0 ? -s.balance : 0 };
  };
  const attemptsSince = (sid: string, from: string) => (callsBy.get(sid) ?? []).filter((c) => c.kind === 'debt' && c.day >= from).length;

  // Broken promises first — they decide a debtor's state.
  const brokenPromises: BrokenItem[] = [];
  const brokenIds = new Set<string>();
  for (const s of live) {
    const last = i.lastDebt.get(s.id) ?? null;
    if (!last || !isBrokenPromise(last, today, s.balance, payDays.get(s.id) ?? [])) continue;
    brokenIds.add(s.id);
    brokenPromises.push({
      ...contact(s),
      promised: last.promised!,
      callDay: last.day,
      late: daysBetween(last.promised!, today),
      attempts: attemptsSince(s.id, addDaysToKey(today, -s.openDays)),
      last,
    });
  }
  brokenPromises.sort((a, b) => b.late - a.late || b.amount - a.amount);

  const debtQueue: DebtItem[] = live
    .filter((s) => s.balance < 0 && s.openDays >= 1)
    .map((s) => {
      const last = i.lastDebt.get(s.id) ?? null;
      const plan = plansBy.get(s.id)?.find((p) => p.kind === 'debt') ?? null;
      const calledToday = (callsBy.get(s.id) ?? []).some((c) => c.kind === 'debt' && c.day === today);
      const state: DebtState = brokenIds.has(s.id)
        ? 'broken'
        : plan && plan.due <= today
          ? 'planDue'
          : plan
            ? 'plan'
            : calledToday
              ? 'calledToday'
              : last?.result === 'promised' && last.promised && last.promised >= today
                ? 'promise'
                : 'due';
      return {
        ...contact(s),
        days: s.openDays,
        bucket: debtBucket(s.openDays),
        last,
        attempts: attemptsSince(s.id, addDaysToKey(today, -s.openDays)),
        plan: plan ? planOf(plan) : null,
        state,
      };
    })
    .sort((a, b) => b.days - a.days || b.amount - a.amount);

  const horizon = addDaysToKey(today, PLAN_LOOKAHEAD);
  const planned: PlannedItem[] = i.plans
    .filter((p) => p.due <= horizon)
    .flatMap((p) => {
      const s = byId.get(p.studentId);
      // A debt call for someone who has paid is no longer needed.
      if (!s || (p.kind === 'debt' && s.balance >= 0)) return [];
      return [{ ...contact(s), plan: planOf(p), late: daysBetween(p.due, today), last: lastAny(s.id) }];
    })
    .sort((a, b) => b.late - a.late || a.name.localeCompare(b.name));

  // Today's need: each student once — broken › planned › debtor.
  const counted = new Set<string>();
  let needBroken = 0;
  let needPlanned = 0;
  let needDebt = 0;
  const take = (id: string) => !counted.has(id) && !!counted.add(id);
  for (const b of brokenPromises) if (take(b.studentId)) needBroken++;
  for (const p of planned) if (p.late >= 0 && take(p.studentId)) needPlanned++;
  for (const d of debtQueue) if (d.state === 'due' && take(d.studentId)) needDebt++;

  const doneToday = new Set(i.calls.filter((c) => c.day === today).map((c) => c.studentId)).size;

  const promises = i.calls
    .filter((c) => c.kind === 'debt' && c.result === 'promised' && c.promised)
    .map((c) => ({ day: c.day, promised: c.promised!, payDays: payDays.get(c.studentId) ?? [], studentId: c.studentId }));
  const stats = promiseStats(promises, today);
  let promisePaid: number | null = null;
  if (i.money) {
    const from = addDaysToKey(today, -PROMISE_WINDOW);
    const used = new Set<number>();
    let sum = 0;
    for (const p of promises) {
      if (p.promised >= today || p.promised < from) continue;
      i.payments.forEach((y, k) => {
        if (y.studentId === p.studentId && y.day >= p.day && y.day <= p.promised && !used.has(k)) {
          used.add(k);
          sum += y.amount;
        }
      });
    }
    promisePaid = sum;
  }

  const results = i.calls.filter((c) => c.day >= addDaysToKey(today, -PROMISE_WINDOW)).slice(0, 400);
  const week = Array.from({ length: 7 }, (_, k) => {
    const day = addDaysToKey(today, k - 6);
    const counts = zeroCounts();
    for (const c of i.calls) if (c.day === day) counts[c.result]++;
    return { day, counts };
  });
  const buckets: Record<DebtBucket, number> = { d30: 0, d15: 0, d7: 0, d1: 0 };
  for (const d of debtQueue) buckets[d.bucket]++;

  return {
    today,
    debtQueue,
    planned,
    brokenPromises,
    results,
    week,
    buckets,
    workOff: i.workOff ?? DEFAULT_WORK_OFF,
    kpis: { needToday: needBroken + needPlanned + needDebt, needDebt, needPlanned, needBroken, doneToday, promises: stats, promisePaid },
  };
}

/** Does this debtor row still need a call today? */
export const debtNeedsCall = (d: Pick<DebtItem, 'state'>) => d.state === 'due' || d.state === 'planDue' || d.state === 'broken';
