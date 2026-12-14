/**
 * Platforma › Bot va dam olish kunlari (owner, 2026-12-14): «yakshanba
 * checklist to'ldirishmaydi, CEO istalgan kunni checklistni yoki bot
 * xabarlarini o'chira olsin».
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { botOffReasonFrom, cleanWeekdays, dayOffTester, weekdayOf, type WorkCalendar } from '../src/lib/work-days';
import { BOT_JOBS, botJobMode } from '../src/lib/bot-jobs';

const cal = (over: Partial<WorkCalendar> = {}): WorkCalendar => ({ weeklyOff: [0], botsWeeklyOff: [], days: [], ...over });

test('weekdayOf: 0 = Sunday', () => {
  assert.equal(weekdayOf('2026-12-13'), 0);
  assert.equal(weekdayOf('2026-12-14'), 1);
  assert.equal(weekdayOf('2026-12-19'), 6);
});

test('day off: Sunday by default, plus dated days; bots-only dates are work days', () => {
  const off = dayOffTester(cal({ days: [
    { day: '2027-01-01', dayOff: true, botsOff: false, note: 'Yangi yil' },
    { day: '2027-01-02', dayOff: false, botsOff: true, note: '' },
  ] }));
  assert.equal(off('2026-12-13'), true); // yakshanba
  assert.equal(off('2026-12-14'), false); // dushanba
  assert.equal(off('2027-01-01'), true);
  assert.equal(off('2027-01-02'), false); // only bots quiet — checklist still asked
  assert.equal(dayOffTester(cal({ weeklyOff: [0, 6] }))('2026-12-19'), true); // shanba qo'shilgan
});

test('bot off reasons: switch, weekday, weekly quiet, dated quiet', () => {
  const day = '2026-12-14'; // dushanba
  assert.equal(botOffReasonFrom(cal(), [], 'goals-report', day), null);
  assert.equal(botOffReasonFrom(cal(), [{ job: 'goals-report', enabled: false, offWeekdays: [] }], 'goals-report', day), 'switched-off');
  assert.equal(botOffReasonFrom(cal(), [{ job: 'goals-report', enabled: true, offWeekdays: [1] }], 'goals-report', day), 'weekday-off');
  assert.equal(botOffReasonFrom(cal({ botsWeeklyOff: [1] }), [], 'kpi-reminders', day), 'bots-weekly-off');
  assert.equal(botOffReasonFrom(cal({ days: [{ day, dayOff: false, botsOff: true, note: '' }] }), [], 'kpi-reminders', day), 'bots-day-off');
  // Another bot's switch never silences this one.
  assert.equal(botOffReasonFrom(cal(), [{ job: 'goals-report', enabled: false, offWeekdays: [] }], 'kpi-reminders', day), null);
});

test('cleanWeekdays keeps only 0..6, unique, sorted', () => {
  assert.deepEqual(cleanWeekdays([6, 0, 0, 7, -1, 2.5, 3]), [0, 3, 6]);
});

test('every cron route is listed in the bot panel', () => {
  const keys = new Set(BOT_JOBS.map((j) => j.key));
  for (const dir of readdirSync('src/app/api/cron')) {
    const src = readFileSync(`src/app/api/cron/${dir}/route.ts`, 'utf8');
    const job = /withCronLog\('([^']+)'/.exec(src)?.[1];
    assert.ok(job, `${dir} must be wrapped in withCronLog`);
    const listed = keys.has(job) || [...keys].some((k) => k.startsWith(`${job}:`));
    assert.ok(listed, `${job} missing from BOT_JOBS (lib/bot-jobs.ts)`);
  }
});

test('penalties never run on an off day; every other bot only goes quiet', () => {
  assert.equal(botJobMode('task-overdue-penalties'), 'skip');
  for (const j of BOT_JOBS) if (j.key !== 'task-overdue-penalties') assert.equal(j.mode, 'mute', j.key);
});

test('both Telegram chokepoints honour the mute flag', () => {
  const staff = readFileSync('src/lib/telegram.ts', 'utf8');
  assert.match(staff, /export async function sendTelegramMessage[\s\S]{0,400}if \(isBotMuted\(\)\) return;/);
  const crm = readFileSync('src/lib/crm-bot.ts', 'utf8');
  assert.match(crm, /export async function sendToChat[\s\S]{0,200}if \(isBotMuted\(\)\) return false;/);
  const wrap = readFileSync('src/lib/cron-log.ts', 'utf8');
  assert.ok(wrap.includes('runMuted(off'), 'withCronLog must run an off-day cron muted');
});

test('only the CEO changes the calendar', () => {
  const src = readFileSync('src/lib/actions/work-calendar.ts', 'utf8');
  assert.ok(src.includes("held.includes('ceo')"));
  const exported = src.match(/export async function \w+/g) ?? [];
  const guarded = src.match(/await requireCeo\(\)/g) ?? [];
  assert.equal(guarded.length, exported.length);
});
