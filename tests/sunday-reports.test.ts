import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isSundayKey } from '../src/lib/time';

test('isSundayKey detects Sundays by Tashkent day key', () => {
  assert.equal(isSundayKey('2026-12-06'), true); // yakshanba
  assert.equal(isSundayKey('2026-12-07'), false); // dushanba
  assert.equal(isSundayKey('2026-12-12'), false); // shanba
});

test('report crons skip Sunday', () => {
  for (const r of ['checklist-report', 'crm-reports', 'goals-report', 'goals-rollover', 'ops-morning']) {
    const src = readFileSync(`src/app/api/cron/${r}/route.ts`, 'utf8');
    assert.ok(src.includes('isSundayKey('), `${r} must guard Sunday`);
  }
});

test('checklist stats do not require a daily list on Sunday', () => {
  const src = readFileSync('src/lib/checklist-stats.ts', 'utf8');
  assert.ok(src.includes('!isSundayKey(day)'));
});
