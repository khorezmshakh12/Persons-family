/**
 * Dam olish kunlari (2026-12-10 Sunday fix, 2026-12-14 work calendar): the
 * daily reports and checklist stats follow the CEO's work calendar (Sunday
 * by default, plus dated days off) — never a hard-coded Sunday check that a
 * new day off would slip past.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isSundayKey } from '../src/lib/time';

test('isSundayKey detects Sundays by Tashkent day key', () => {
  assert.equal(isSundayKey('2026-12-06'), true); // yakshanba
  assert.equal(isSundayKey('2026-12-07'), false); // dushanba
  assert.equal(isSundayKey('2026-12-12'), false); // shanba
});

test('report crons skip days off from the work calendar', () => {
  for (const r of ['checklist-report', 'crm-reports', 'goals-report', 'goals-rollover', 'ops-morning']) {
    const src = readFileSync(`src/app/api/cron/${r}/route.ts`, 'utf8');
    assert.ok(src.includes('isDayOff('), `${r} must guard days off`);
    assert.ok(!src.includes('isSundayKey('), `${r} must not hard-code Sunday`);
  }
});

test('checklist stats, progress board, dashboard and tracker read the calendar', () => {
  assert.ok(readFileSync('src/lib/checklist-stats.ts', 'utf8').includes('!isOff(day)'));
  assert.ok(readFileSync('src/lib/progress-board-data.ts', 'utf8').includes('isOff(key)'));
  assert.ok(readFileSync('src/app/[locale]/(app)/dashboard/page.tsx', 'utf8').includes('dayOffInfo('));
  assert.ok(readFileSync('src/app/[locale]/(app)/task-tracker/page.tsx', 'utf8').includes('dayOffInfo('));
});
