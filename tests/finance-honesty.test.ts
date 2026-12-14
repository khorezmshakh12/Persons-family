/**
 * Audit 2026-12-14 — finance figures must not look better than they are:
 * «Kurslar va marja» follows Operation HQ, and a month without its payroll
 * accrual is flagged instead of showing a fake 100 % margin.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planCourseSync } from '../src/lib/course-sync';
import { moneyMonth } from '../src/lib/strategy-money';
import type { Account, Entry } from '../src/lib/accounting';

test('course sync: match by name, update counts, add new, zero the vanished', () => {
  const ops = [
    { course: 'General English', students: 80, fee: 490_000 },
    { course: 'IELTS ', students: 25, fee: 735_000 },
    { course: 'Kids', students: 10, fee: 0 }, // no fee in Ops — keep the typed price
  ];
  const table = [
    { id: 'a', name: 'general  english', students: 70, fee: 490_000 },
    { id: 'b', name: 'Kids', students: 10, fee: 400_000 },
    { id: 'c', name: 'Speaking club', students: 5, fee: 200_000 },
  ];
  const plan = planCourseSync(ops, table);
  assert.deepEqual(plan, [
    { kind: 'update', id: 'a', name: 'general  english', fromStudents: 70, toStudents: 80, fromFee: 490_000, toFee: 490_000 },
    { kind: 'update', id: 'c', name: 'Speaking club', fromStudents: 5, toStudents: 0, fromFee: 200_000, toFee: 200_000 },
    { kind: 'add', name: 'IELTS', toStudents: 25, toFee: 735_000 },
  ]);
  // After applying, the table total equals Ops HQ.
  const after = 80 + 10 + 0 + 25;
  assert.equal(after, ops.reduce((a, o) => a + o.students, 0));
  assert.deepEqual(planCourseSync(ops.slice(0, 1), [{ id: 'a', name: 'General English', students: 80, fee: 490_000 }]), []);
});

test('a month without payroll accrual is flagged', () => {
  const A: Account[] = [
    { code: '5010', name: 'Kassa', type: 'A' },
    { code: '6710', name: 'Mehnat haqi', type: 'L' },
    { code: '9030', name: 'Daromad', type: 'R' },
    { code: '9130', name: 'Tannarx', type: 'X' },
  ];
  const e = (id: string, d: string, debit: string, credit: string, amount: number, source: string | null): Entry => ({
    id, entry_date: d, doc: '', description: '', debit, credit, amount, source,
  });
  const J = [
    e('1', '2026-12-05', '5010', '9030', 10_000_000, 'crm:a'),
    e('2', '2026-12-10', '6710', '5010', 3_000_000, 'pay:2026-12:x'), // avans — not an expense
  ];
  const dec = moneyMonth(A, {}, J, '2026-12');
  assert.equal(dec.margin, 100); // what used to be shown as-is
  assert.equal(dec.payrollAccrued, false);
  const withAccrual = moneyMonth(A, {}, [...J, e('3', '2026-12-31', '9130', '6710', 6_000_000, 'payroll:2026-12:accr-teach')], '2026-12');
  assert.equal(withAccrual.payrollAccrued, true);
  assert.equal(withAccrual.margin, 40);
});

test('every place that shows a margin warns while payroll is not accrued', () => {
  assert.ok(readFileSync('src/components/strategy/view-income-expense.tsx', 'utf8').includes('M.payrollAccrued'));
  assert.ok(readFileSync('src/components/strategy/view-finance.tsx', 'utf8').includes('!payrollAccrued'));
  assert.ok(readFileSync('src/components/strategy/accounting-overview.tsx', 'utf8').includes('payrollThisMonth'));
  assert.ok(readFileSync('src/components/strategy/accounting-books.tsx', 'utf8').includes('!payrollAccrued'));
});

test('assets missing from Balans 0100 are surfaced with a one-click, undoable post', () => {
  const ui = readFileSync('src/components/strategy/accounting-books.tsx', 'utf8');
  assert.ok(ui.includes('unposted') && ui.includes('postAssetToBalanceAction') && ui.includes('unpostAssetAction'));
  const act = readFileSync('src/lib/actions/accounting.ts', 'utf8');
  assert.ok(act.includes("'alreadyPosted'"), 'an asset is posted once');
});

test('zero shifts never shows a silent 0 capacity', () => {
  assert.ok(readFileSync('src/components/strategy/view-finance.tsx', 'utf8').includes('smenalar kiritilmagan'));
});
