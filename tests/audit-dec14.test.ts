/**
 * Audit 2026-12-14 (PERSONS_STAFFS_LIVE_UPDATE_PROMPTS_V3 report, verified
 * against the code): fixes that must not come back.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { reminderNeeded } from '../src/lib/billing';
import { salesConversion } from '../src/components/strategy/ops-sales-meta';
import type { SalesLead } from '../src/lib/ops-sales';

const NOW = Date.parse('2026-12-14T12:00:00+05:00');
const ago = (d: number) => new Date(NOW - d * 86_400_000).toISOString();
const lead = (over: Partial<SalesLead>): SalesLead =>
  ({ createdAt: ago(3), stageAt: ago(1), studentId: null, lostReason: null, firstContactAt: ago(3), ...over }) as SalesLead;

test('Sales conversion counts open leads (no fake 100 %)', () => {
  const leads = [
    ...Array.from({ length: 28 }, () => lead({ studentId: 's' })),
    ...Array.from({ length: 73 }, () => lead({})),
  ];
  const c = salesConversion(leads, NOW);
  assert.equal(c.total, 101);
  assert.equal(c.won, 28);
  assert.equal(c.lost, 0);
  assert.equal(c.open, 73);
  assert.equal(c.pct, 28);
});

test('Sales conversion: 60-day cohort, stale = open and still for > 7 days', () => {
  const leads = [
    lead({ createdAt: ago(90), studentId: 's' }), // outside the cohort
    lead({ createdAt: ago(10), lostReason: 'price' }),
    lead({ createdAt: ago(20), stageAt: ago(58) }), // 58 days in stage
    lead({ createdAt: ago(5), studentId: 's' }),
  ];
  const c = salesConversion(leads, NOW);
  assert.deepEqual({ total: c.total, won: c.won, lost: c.lost, open: c.open, stale: c.stale, pct: c.pct }, { total: 3, won: 1, lost: 1, open: 1, stale: 1, pct: 33 });
  assert.equal(salesConversion([], NOW).pct, 0);
});

test('payment reminder skips parents who already paid', () => {
  // before: coming charge not posted yet
  assert.equal(reminderNeeded('before', 0, 490_000, 1), true);
  assert.equal(reminderNeeded('before', 490_000, 490_000, 1), false); // prepaid
  assert.equal(reminderNeeded('before', 245_000, 490_000, 2), false); // first half covered
  assert.equal(reminderNeeded('before', 100_000, 490_000, 2), true);
  // due: today's charge already posted
  assert.equal(reminderNeeded('due', -490_000, 490_000, 1), true);
  assert.equal(reminderNeeded('due', 0, 490_000, 1), false);
  // 100 % discount never gets a reminder
  assert.equal(reminderNeeded('before', -1, 0, 1), false);
});

test('billing cron checks the fresh balance before each reminder', () => {
  const src = readFileSync('src/app/api/cron/crm-billing/route.ts', 'utf8');
  assert.ok(src.includes('reminderNeeded(trigger'));
});

test('suite tabs never squeeze; section nav names its own suite', () => {
  const css = readFileSync('src/components/strategy/strategy.css', 'utf8');
  assert.match(css, /\.sx-tabs button \{[^}]*flex-shrink: 0;/);
  const shell = readFileSync('src/components/strategy/suite-shell.tsx', 'utf8');
  assert.ok(shell.includes('aria-label={ts(section)}'));
});

test('English goal carry text is pluralised', () => {
  const en = JSON.parse(readFileSync('messages/en.json', 'utf8'));
  for (const k of ['day', 'week', 'month']) assert.match(en.goals.carry[k], /plural, one/);
});
