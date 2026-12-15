/**
 * Operation HQ › Statistika › Lidlar (owner, 2026-12-15) and the Statistika
 * sub-views: period presets, the small maths, and the permission gates.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LEAD_PERIODS,
  SPEED_SINCE,
  leadPeriodRange,
  median,
  percent,
  splitMinutes,
} from '../src/lib/ops-lead-periods';
import { opsStatsSubs } from '../src/lib/ops-stats-subs';

const src = (p: string) => readFileSync(join(__dirname, '..', p), 'utf8');

test('median: odd, even, empty, ignores non-finite, does not mutate', () => {
  const xs = [30, 5, 10];
  assert.equal(median(xs), 10);
  assert.deepEqual(xs, [30, 5, 10]);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
  assert.equal(median([Number.NaN, 7]), 7);
});

test('percent: rounds, never divides by zero', () => {
  assert.equal(percent(1, 3), 33);
  assert.equal(percent(2, 3), 67);
  assert.equal(percent(5, 0), 0);
  assert.equal(percent(0, 10), 0);
});

test('splitMinutes: days, hours, minutes', () => {
  assert.deepEqual(splitMinutes(45), { d: 0, h: 0, m: 45 });
  assert.deepEqual(splitMinutes(185), { d: 0, h: 3, m: 5 });
  assert.deepEqual(splitMinutes(1440 * 2 + 60 * 4), { d: 2, h: 4, m: 0 });
  assert.deepEqual(splitMinutes(-3), { d: 0, h: 0, m: 0 });
});

test('period ranges are Tashkent day keys ending today', () => {
  // 2026-12-15 is a Tuesday.
  assert.deepEqual(leadPeriodRange('week', '2026-12-15'), { from: '2026-12-14', to: '2026-12-15' });
  assert.deepEqual(
    leadPeriodRange('week', '2026-12-14'),
    { from: '2026-12-14', to: '2026-12-14' },
    'Monday starts its own week',
  );
  assert.deepEqual(
    leadPeriodRange('week', '2026-12-20'),
    { from: '2026-12-14', to: '2026-12-20' },
    'Sunday belongs to the week before',
  );
  assert.deepEqual(leadPeriodRange('month', '2026-12-15'), {
    from: '2026-12-01',
    to: '2026-12-15',
  });
  assert.deepEqual(leadPeriodRange('d30', '2026-12-15'), { from: '2026-11-16', to: '2026-12-15' });
  assert.deepEqual(leadPeriodRange('d90', '2026-03-01'), { from: '2025-12-02', to: '2026-03-01' });
  assert.deepEqual(LEAD_PERIODS, ['week', 'month', 'd30', 'd90']);
});

test('speed-to-lead starts after the first_contact_at back-fill migration', () => {
  assert.equal(SPEED_SINCE, '2026-10-23');
  assert.match(
    src('supabase/migrations/20261023140000_ops_sales.sql'),
    /first_contact_at = coalesce\(first_contact_at, created_at\)/,
  );
  const sql = src('src/lib/ops-lead-stats.ts');
  // Back-filled and staff-entered leads (first_contact_at = created_at) never count as a 0-minute reply.
  assert.match(sql, /lx\.first_contact_at > lx\.created_at/);
  assert.match(sql, /lx\.day >= \$\{SPEED_SINCE\}::date/);
});

test('sub-views: Umumiy and Lidlar need statsPeople, company money needs statsMoney', () => {
  assert.deepEqual(opsStatsSubs({ statsPeople: true, statsMoney: true, money: true }), [
    'gen',
    'leads',
    'money',
  ]);
  assert.deepEqual(opsStatsSubs({ statsPeople: false, statsMoney: true, money: true }), ['money']);
  assert.deepEqual(opsStatsSubs({ statsPeople: true, statsMoney: false, money: false }), [
    'gen',
    'leads',
  ]);
  // Office Manager: people stats + student payment cards (moved from O'quvchilar), no company money.
  assert.deepEqual(opsStatsSubs({ statsPeople: true, statsMoney: false, money: true }), [
    'gen',
    'leads',
    'money',
  ]);
  assert.deepEqual(opsStatsSubs({ statsPeople: false, statsMoney: false, money: false }), []);

  const ui = src('src/components/strategy/ops-stats.tsx');
  assert.match(ui, /sub === 'leads' && people && /, 'Lidlar renders only with statsPeople');
  assert.match(ui, /const people = data\.statsPeople;/);
  assert.match(ui, /const money = data\.statsMoney;/);
  // Company money tiles, charts and OpsHealth sit inside `money &&` (statsMoney).
  const moneyView = ui.slice(ui.indexOf("{sub === 'money'"));
  assert.match(moneyView, /\{money && \(\s*<>\s*\{TILES\.filter\(\(tl\) => tl\.money\)/);
  assert.match(moneyView, /\{money && \(\s*<More label=\{ti\('moreHealth'\)\}>\s*<OpsHealth/);
  assert.match(ui, /TILES\.filter\(\(tl\) => !tl\.money\)/, 'Umumiy shows no money tile');

  const page = src('src/app/[locale]/(app)/operations/page.tsx');
  assert.match(
    page,
    /statsPeople\s*\?\s*loadLeadStats\(day\)/,
    'lead stats load only with statsPeople',
  );
});

test('moved figures are not lost: O‘quvchilar and Sales keep them for whoever has no Statistika', () => {
  const stu = src('src/components/strategy/ops-students.tsx');
  assert.match(
    stu,
    /data\.money && !data\.statsPeople && !data\.statsMoney && <StudentsMonthStats/,
  );
  assert.match(stu, /setModal\('log'\)/, '«Oxirgi amallar» still opens from the list header');
  const sales = src('src/components/strategy/ops-sales.tsx');
  assert.match(sales, /!data\.statsPeople && <SalesStats/);
});

test('calls tab is wired: data loaded on the page, one place for debtor calls', () => {
  const ws = src('src/components/strategy/operations-workspace.tsx');
  assert.match(ws, /calls: CallsData/);
  assert.match(ws, /\{tab === 'calls' && <OpsCallsTab data=\{data\} \/>\}/);
  assert.match(src('src/app/[locale]/(app)/operations/page.tsx'), /loadCallsData\(\{ money, students \}\)/);
  // The old debtor call card and reminder queue live only in Qo'ng'iroqlar now.
  const stu = src('src/components/strategy/ops-students.tsx');
  assert.doesNotMatch(stu, /callTitle|<ReminderQueue/);
  assert.match(src('src/components/strategy/ops-calls-tab.tsx'), /<ReminderQueue/);
});

test('every lead-stats string exists in all three locales', () => {
  const ui =
    src('src/components/strategy/ops-lead-stats.tsx') +
    src('src/components/strategy/ops-stats.tsx');
  const leadKeys = new Set(
    [...src('src/components/strategy/ops-lead-stats.tsx').matchAll(/\bt\('([A-Za-z0-9]+)'/g)].map(
      (m) => m[1],
    ),
  );
  for (const k of [
    'pWeek',
    'pMonth',
    'p30',
    'p90',
    'sNew',
    'sContacted',
    'sTrial',
    'sJoined',
    'dayHour',
    'hourMin',
    'hour',
    'min',
  ])
    leadKeys.add(k);
  const iaKeys = new Set([...ui.matchAll(/\bti\('([A-Za-z0-9]+)'/g)].map((m) => m[1]));
  for (const k of ['subGen', 'subLeads', 'subMoney']) iaKeys.add(k);
  for (const loc of ['uz', 'en', 'ru']) {
    const m = JSON.parse(src(`messages/${loc}.json`));
    for (const k of leadKeys)
      assert.equal(typeof m.ops.leadStats[k], 'string', `${loc} ops.leadStats.${k}`);
    for (const k of iaKeys) assert.equal(typeof m.ops.ia[k], 'string', `${loc} ops.ia.${k}`);
    assert.equal(typeof m.ops.ws.tCalls, 'string', `${loc} ops.ws.tCalls`);
  }
});
