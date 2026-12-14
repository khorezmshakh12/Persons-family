/**
 * Operation HQ › To'lov eslatmalari navbati (2026-12-14, owner: «3 kun
 * oldin to'lov eslatsin tugmasi»). Who is in the queue, and who never is.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isQuietHour, reminderQueue, type QueueStudent } from '../src/lib/reminder-queue';

const TODAY = '2026-12-14';
const st = (over: Partial<QueueStudent>): QueueStudent => ({
  id: 'x', name: 'X', status: 'active', active: true, balance: 0, feeBase: 490_000, discountPct: 0, installments: 1,
  start: '2026-10-17', tg: true, openDays: 0, ...over,
}); // pays on the 17th → 3 days left

test('3 days before the pay day: in the queue with the full amount', () => {
  const q = reminderQueue([st({ id: 'a' })], TODAY, 3, new Set());
  assert.deepEqual(q.map((i) => [i.id, i.stage, i.due, i.left, i.amount]), [['a', 'before', '2026-12-17', 3, 490_000]]);
});

test('never: prepaid, 100 % grant, frozen, not yet faol, archived', () => {
  const q = reminderQueue(
    [
      st({ id: 'prepaid', balance: 490_000 }),
      st({ id: 'grant', discountPct: 100 }),
      st({ id: 'frozen', status: 'frozen' }),
      st({ id: 'lead', active: false }),
      st({ id: 'arch', status: 'archived' }),
    ],
    TODAY,
    3,
    new Set(),
  );
  assert.deepEqual(q, []);
});

test('partly prepaid: only the rest is asked', () => {
  const [i] = reminderQueue([st({ balance: 200_000 })], TODAY, 3, new Set());
  assert.equal(i.amount, 290_000);
});

test('pay day today and owing → due; owing 3+ days → late; already sent is marked', () => {
  const q = reminderQueue(
    [
      st({ id: 'due', start: '2026-10-14', balance: -490_000 }),
      st({ id: 'late', start: '2026-10-05', balance: -490_000, openDays: 9 }),
    ],
    TODAY,
    3,
    new Set(['due|due|2026-12-14']),
  );
  assert.deepEqual(q.map((i) => [i.id, i.stage, i.sent]), [['due', 'due', true], ['late', 'late', false]]);
  assert.equal(q[1].due, '2026-12-05');
});

test('quiet hours 21:00–09:00', () => {
  assert.equal(isQuietHour(21), true);
  assert.equal(isQuietHour(3), true);
  assert.equal(isQuietHour(9), false);
  assert.equal(isQuietHour(20), false);
});

test('manual send re-checks on fresh rows, once per stage/due, money-only', () => {
  const src = readFileSync('src/lib/actions/reminder-queue.ts', 'utf8');
  assert.ok(src.includes('isQuietHour(hour)'));
  assert.ok(src.includes('canSeeOpsMoney(profile)'));
  assert.match(src, /where not exists \(select 1 from crm_student_messages m where m\.student_id = \$\{q\.id\} and m\.trigger = \$\{stage\} and m\.due_date/);
});
