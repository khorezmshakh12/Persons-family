/**
 * Operation HQ › Qo'ng'iroqlar (owner, 2026-12-15: «Call day … qarzdor bo'lsa
 * qo'ng'iroq qilish kerak deb turishi kerak»). The rules of who is called
 * today, when the next call falls, which promises broke, and the guards.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  autoNextCallDay,
  buildCallsData,
  debtBucket,
  isBrokenPromise,
  isPromiseKept,
  nextWorkingDay,
  offTesterOf,
  planDayOk,
  promiseStats,
  type CallInfo,
  type CallsInput,
  type ResultItem,
} from '../src/lib/ops-calls-rules';

const TODAY = '2026-12-15'; // Tuesday
const sundayOff = offTesterOf({ weekly: [0], days: [] });

test('debt age buckets: 1–6, 7–14, 15–30, 30+', () => {
  assert.deepEqual([1, 6, 7, 14, 15, 30, 31, 90].map(debtBucket), ['d1', 'd1', 'd7', 'd7', 'd15', 'd15', 'd30', 'd30']);
});

test('next working day skips Sundays and dated days off', () => {
  assert.equal(nextWorkingDay('2026-12-15', sundayOff), '2026-12-16');
  assert.equal(nextWorkingDay('2026-12-19', sundayOff), '2026-12-21', 'Saturday → Monday');
  const holiday = offTesterOf({ weekly: [0], days: ['2026-12-21'] });
  assert.equal(nextWorkingDay('2026-12-19', holiday), '2026-12-22', 'Sunday and a holiday Monday → Tuesday');
});

test('auto next call: promise → working day after it; no answer / call back → next working day; else none', () => {
  assert.equal(autoNextCallDay('promised', '2026-12-18', TODAY, sundayOff), '2026-12-19');
  assert.equal(autoNextCallDay('promised', '2026-12-19', TODAY, sundayOff), '2026-12-21', 'Saturday promise → Monday');
  assert.equal(autoNextCallDay('no_answer', null, '2026-12-19', sundayOff), '2026-12-21');
  assert.equal(autoNextCallDay('callback', null, TODAY, sundayOff), '2026-12-16');
  for (const r of ['paid', 'refused', 'other'] as const) assert.equal(autoNextCallDay(r, null, TODAY, sundayOff), null);
});

test('plan days: today or later, never in the past, not beyond the limit', () => {
  assert.ok(planDayOk(TODAY, TODAY));
  assert.ok(planDayOk('2026-12-16', TODAY));
  assert.ok(!planDayOk('2026-12-14', TODAY));
  assert.ok(!planDayOk('2027-12-15', TODAY));
  assert.ok(!planDayOk('15.12.2026', TODAY));
});

test('promise kept only when paid between the call and the promised day', () => {
  assert.ok(isPromiseKept('2026-12-01', '2026-12-05', ['2026-12-05']));
  assert.ok(isPromiseKept('2026-12-01', '2026-12-05', ['2026-12-01']));
  assert.ok(!isPromiseKept('2026-12-01', '2026-12-05', ['2026-12-06']), 'late payment is not a kept promise');
  assert.ok(!isPromiseKept('2026-12-01', '2026-12-05', ['2026-11-30']), 'payment before the call does not count');
});

test('broken promise: day passed, still owing, nothing paid since the call', () => {
  const last = { result: 'promised', day: '2026-12-08', promised: '2026-12-12' };
  assert.ok(isBrokenPromise(last, TODAY, -500_000, []));
  assert.ok(!isBrokenPromise(last, TODAY, -500_000, ['2026-12-10']), 'paid something after the call');
  assert.ok(!isBrokenPromise(last, TODAY, 0, []), 'debt is cleared');
  assert.ok(!isBrokenPromise({ ...last, promised: TODAY }, TODAY, -500_000, []), 'promised today: still in time');
  assert.ok(!isBrokenPromise({ ...last, result: 'no_answer' }, TODAY, -500_000, []));
  assert.ok(!isBrokenPromise(null, TODAY, -500_000, []));
});

test('promise-kept % counts only promises due in the last 30 days', () => {
  const s = promiseStats(
    [
      { day: '2026-12-01', promised: '2026-12-05', payDays: ['2026-12-04'] }, // kept
      { day: '2026-12-01', promised: '2026-12-10', payDays: [] }, // broken
      { day: '2026-12-01', promised: '2026-12-10', payDays: ['2026-12-11'] }, // late → broken
      { day: '2026-12-14', promised: '2026-12-20', payDays: [] }, // not due yet
      { day: '2026-10-01', promised: '2026-10-05', payDays: ['2026-10-05'] }, // too old
    ],
    TODAY,
  );
  assert.deepEqual(s, { due: 3, kept: 1, pct: 33 });
  assert.deepEqual(promiseStats([], TODAY), { due: 0, kept: 0, pct: null });
});

const call = (over: Partial<ResultItem>): ResultItem => ({
  id: Math.random().toString(36).slice(2),
  studentId: 'a',
  name: 'A',
  kind: 'debt',
  result: 'no_answer',
  day: '2026-12-10',
  at: '2026-12-10 10:00:00+00',
  promised: null,
  next: null,
  note: '',
  actor: 'Umida',
  ...over,
});
const info = (c: ResultItem): CallInfo => ({ result: c.result, kind: c.kind, day: c.day, at: c.at, promised: c.promised, note: c.note, actor: c.actor });
const input = (over: Partial<CallsInput>): CallsInput => ({
  today: TODAY,
  money: true,
  students: [],
  parents: new Map(),
  groups: new Map(),
  calls: [],
  lastDebt: new Map(),
  plans: [],
  payments: [],
  ...over,
});

test('debt queue: most overdue first, paid students drop out, each student counted once', () => {
  const promise = call({ studentId: 'b', result: 'promised', day: '2026-12-08', promised: '2026-12-12' });
  const d = buildCallsData(
    input({
      students: [
        { id: 'a', name: 'A', archived: false, balance: -300_000, openDays: 9, phone: '+998901111111' },
        { id: 'b', name: 'B', archived: false, balance: -500_000, openDays: 40, phone: '' },
        { id: 'c', name: 'C', archived: false, balance: 0, openDays: 0, phone: '' }, // paid
        { id: 'd', name: 'D', archived: true, balance: -100_000, openDays: 60, phone: '' }, // archived
        { id: 'e', name: 'E', archived: false, balance: -200_000, openDays: 3, phone: '' },
      ],
      parents: new Map([['a', { who: 'Ota (ota)', phone: '+998902222222' }]]),
      calls: [promise],
      lastDebt: new Map([['b', info(promise)]]),
      plans: [
        { id: 'p1', studentId: 'e', kind: 'debt', due: TODAY, note: '', origin: 'no_answer' },
        { id: 'p2', studentId: 'c', kind: 'debt', due: TODAY, note: '', origin: 'manual' }, // paid → hidden
        { id: 'p3', studentId: 'c', kind: 'checkin', due: '2026-12-17', note: 'Holidan xabar', origin: 'manual' },
      ],
    }),
  );
  assert.deepEqual(d.debtQueue.map((r) => [r.studentId, r.state, r.bucket]), [
    ['b', 'broken', 'd30'],
    ['a', 'due', 'd7'],
    ['e', 'planDue', 'd1'],
  ]);
  assert.equal(d.debtQueue[1].phone, '+998902222222', 'the parent is dialled first');
  assert.deepEqual(d.planned.map((p) => p.plan.id), ['p1', 'p3']);
  assert.deepEqual(d.brokenPromises.map((b) => [b.studentId, b.late]), [['b', 3]]);
  assert.deepEqual([d.kpis.needToday, d.kpis.needBroken, d.kpis.needPlanned, d.kpis.needDebt], [3, 1, 1, 1]);
  assert.deepEqual(d.buckets, { d30: 1, d15: 0, d7: 1, d1: 1 });
});

test('called today or waiting for a promise: not in today’s need', () => {
  const today = call({ studentId: 'a', day: TODAY, result: 'refused' });
  const waiting = call({ studentId: 'b', result: 'promised', day: '2026-12-14', promised: '2026-12-18' });
  const d = buildCallsData(
    input({
      students: [
        { id: 'a', name: 'A', archived: false, balance: -1, openDays: 10, phone: '' },
        { id: 'b', name: 'B', archived: false, balance: -1, openDays: 10, phone: '' },
      ],
      calls: [today, waiting],
      lastDebt: new Map([['a', info(today)], ['b', info(waiting)]]),
    }),
  );
  assert.deepEqual(d.debtQueue.map((r) => r.state).sort(), ['calledToday', 'promise']);
  assert.equal(d.kpis.needToday, 0);
  assert.equal(d.kpis.doneToday, 1);
});

test('every exported action in actions/ops-calls.ts checks auth and returns errors instead of throwing', () => {
  const src = readFileSync('src/lib/actions/ops-calls.ts', 'utf8');
  const fns = [...src.matchAll(/export async function (\w+)\([^)]*\)[^{]*\{([\s\S]*?)\n\}/g)];
  assert.ok(fns.length >= 7, `found ${fns.length} actions`);
  for (const [, name, body] of fns) {
    assert.match(body!, /requireEditor\(\)/, `${name} must check auth`);
    assert.match(body!, /catch \(error\)/, `${name} must catch DB errors`);
    assert.match(body!, /safeParse/, `${name} must validate its input`);
  }
  // Guarded transitions bail out when the row was already closed.
  assert.ok((src.match(/status = 'planned'/g) ?? []).length >= 4);
  assert.match(src, /if \(done\.count === 0\) throw new Gone\(\)/);
});

test('migration: one open plan per student and kind; results and kinds checked', () => {
  const m = readFileSync('supabase/migrations/20261215120000_ops_call_day.sql', 'utf8');
  assert.match(m, /^[\s\S]*?\nbegin;[\s\S]*commit;\s*$/);
  assert.match(m, /create unique index if not exists crm_call_plans_open_uq on crm_call_plans \(student_id, kind\) where status = 'planned'/);
  assert.match(m, /'paid', 'promised', 'no_answer', 'callback', 'refused', 'other'/);
  assert.match(m, /created_call_id uuid references crm_debt_calls\(id\) on delete cascade/);
});

test('every result has a label in uz, en and ru', () => {
  for (const loc of ['uz', 'en', 'ru']) {
    const ops = JSON.parse(readFileSync(`messages/${loc}.json`, 'utf8')).ops;
    for (const r of ['paid', 'promised', 'no_answer', 'callback', 'refused', 'other']) {
      assert.ok(ops.call[r], `${loc} ops.call.${r}`);
      assert.ok(ops.calls.res[r], `${loc} ops.calls.res.${r}`);
    }
  }
});
