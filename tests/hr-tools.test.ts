/**
 * HR tools (owner, 2026-12-01): HR posts to Jamoa hayoti, own-checklist notes,
 * birthday / anniversary post, HR 1:1s, anonymous pulse survey, HR warnings
 * without fines.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { canFor, isCeoOnlyAccessKey } from '../src/lib/permissions';
import { celebrationPost, celebrationsOn } from '../src/lib/hr-celebrations';
import { PULSE_MIN_RESPONSES, summarizePulse, type PulseRow } from '../src/lib/pulse';

const as = (role: string) => ({ role, section_overrides: {} });

test('HR: news, warnings (not punishments), 1:1s, pulse results', () => {
  const hr = as('hr_manager');
  for (const cap of ['news.publish', 'warnings.issue', 'people.oneOnOne', 'pulse.results'] as const) assert.equal(canFor(hr, cap), true, cap);
  assert.equal(canFor(hr, 'warnings.manage'), false, 'punishments stay with warnings.manage');
  assert.equal(canFor(as('teacher'), 'pulse.results'), false);
  assert.equal(canFor(as('teacher'), 'warnings.issue'), false);
  assert.equal(isCeoOnlyAccessKey('warnings.issue'), true);
});

test('birthdays and anniversaries', () => {
  const people = [
    { name: 'Ali', dob: '1995-12-01', hire: '2024-12-01' },
    { name: 'Vali', dob: '1990-12-01', hire: '2026-12-01' }, // hired today: not an anniversary
    { name: 'Guli', dob: null, hire: null },
    { name: 'Leap', dob: '2000-02-29', hire: '2020-02-29' },
  ];
  const c = celebrationsOn('2026-12-01', people);
  assert.deepEqual(c.birthdays, ['Ali', 'Vali']);
  assert.deepEqual(c.anniversaries, [{ name: 'Ali', years: 2 }]);
  // 29 Feb: on 28 Feb in a non-leap year, on 29 Feb (not 28) in a leap year.
  assert.deepEqual(celebrationsOn('2027-02-28', people).birthdays, ['Leap']);
  assert.deepEqual(celebrationsOn('2027-02-28', people).anniversaries, [{ name: 'Leap', years: 7 }]);
  assert.deepEqual(celebrationsOn('2028-02-28', people).birthdays, []);
  assert.deepEqual(celebrationsOn('2028-02-29', people).birthdays, ['Leap']);
  assert.equal(celebrationPost(celebrationsOn('2026-06-15', people)), null);
  const post = celebrationPost(c)!;
  assert.match(post.title, /tabriklaymiz/);
  assert.match(post.content, /Ali, Vali/);
  assert.match(post.content, /2 yil/);
});

test('pulse: hidden below the minimum, averages and sorted comments above it', () => {
  const row = (month: string, s: number, comment = ''): PulseRow => ({ month, q1: s, q2: s, q3: s, q4: s, comment });
  assert.equal(PULSE_MIN_RESPONSES, 3);
  const [dec, nov] = summarizePulse([
    row('2026-11', 5, 'zz'), row('2026-11', 4, 'aa'), row('2026-11', 3), row('2026-12', 5, 'secret'), row('2026-12', 1),
  ]);
  assert.deepEqual(dec, { month: '2026-12', count: 2, avg: null, overall: null, comments: [] });
  assert.equal(nov.count, 3);
  assert.equal(nov.overall, 4);
  assert.deepEqual(nov.avg, { q1: 4, q2: 4, q3: 4, q4: 4 });
  assert.deepEqual(nov.comments, ['aa', 'zz']);
});

test('guards: pulse answer has no user link, HR warning path never touches money, self note sends nothing', () => {
  const mig = readFileSync('supabase/migrations/20261201100000_hr_tools.sql', 'utf8');
  const responses = mig.slice(mig.indexOf('create table if not exists pulse_responses'), mig.indexOf('create table if not exists pulse_done'));
  assert.doesNotMatch(responses, /user_id|created_at|timestamptz/);
  const w = readFileSync('src/lib/actions/warnings.ts', 'utf8');
  const issue = w.slice(w.indexOf('export async function issueWarningAction'), w.indexOf('export async function deleteWarningAction'));
  assert.doesNotMatch(issue, /performance_entries/);
  assert.match(w, /assignPunishmentAction[\s\S]*requireCap\('warnings\.manage'\)/);
  const fb = readFileSync('src/lib/actions/checklist-feedback.ts', 'utf8');
  assert.ok(fb.indexOf('if (self)') < fb.indexOf('notifyUsers('), 'self note returns before notifying');
});
