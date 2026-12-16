/**
 * 2026-12-15 (owner): «HR teacher assistentlarga checklist qo'shdi, lekin
 * statistikasida 2 ta ko'rsatyapti». Sabab: assistentning kunlik checklisti
 * faqat Lesson plans'da guruhga assistent qilib biriktirilgan kunlari
 * hisoblanardi — biriktirilmaganlar hamma joyda "dars yo'q" bo'lib qolardi.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dailyRequiredFor, paritiesByUser, weekdayParity } from '../src/lib/lesson-gate';

const MON = '2026-12-14'; // odd
const TUE = '2026-12-15'; // even
const SUN = '2026-12-13';

test('parity: Mon odd, Tue even, Sunday none', () => {
  assert.equal(weekdayParity(MON), 'odd');
  assert.equal(weekdayParity(TUE), 'even');
  assert.equal(weekdayParity(SUN), null);
});

test('non-teaching roles: daily every day (days off are the calendar\'s job)', () => {
  assert.equal(dailyRequiredFor('hr_manager', undefined, TUE), true);
  assert.equal(dailyRequiredFor('office_manager', new Set(), MON), true);
});

test('assistant with no group: daily on every work day, not on Sunday', () => {
  assert.equal(dailyRequiredFor('assistant', undefined, MON), true);
  assert.equal(dailyRequiredFor('assistant', new Set(), TUE), true);
  assert.equal(dailyRequiredFor('assistant', undefined, SUN), false);
});

test('assistant assigned to groups: only on those lesson days', () => {
  const odd = new Set(['odd']);
  assert.equal(dailyRequiredFor('assistant', odd, MON), true);
  assert.equal(dailyRequiredFor('assistant', odd, TUE), false);
});

test('teacher keeps the lesson-day rule (no group = no lesson)', () => {
  assert.equal(dailyRequiredFor('teacher', undefined, MON), false);
  assert.equal(dailyRequiredFor('teacher', new Set(['even']), TUE), true);
  assert.equal(dailyRequiredFor('head_teacher', new Set(['even']), MON), false);
});

test('paritiesByUser: teacher and TA both get the group\'s days; null schedule ignored', () => {
  const m = paritiesByUser([
    { teacher_id: 't1', assigned_ta_id: 'a1', schedule_type: 'odd' },
    { teacher_id: 't1', assigned_ta_id: null, schedule_type: 'even' },
    { teacher_id: 't2', assigned_ta_id: 'a2', schedule_type: null },
  ]);
  assert.deepEqual([...m.get('t1')!].sort(), ['even', 'odd']);
  assert.deepEqual([...m.get('a1')!], ['odd']);
  assert.equal(m.has('a2'), false);
});

test('every checklist surface uses the one shared rule', () => {
  const files = [
    'src/lib/checklist-stats.ts',
    'src/lib/progress-board-data.ts',
    'src/app/api/cron/checklist-report/route.ts',
    'src/lib/teacher-schedule.ts',
  ];
  for (const f of files) {
    const src = readFileSync(f, 'utf8');
    assert.match(src, /dailyRequiredFor/, `${f} must gate daily via dailyRequiredFor`);
    assert.doesNotMatch(src, /parities\.has\(p\)|hasLesson\(/, `${f} has its own lesson check again`);
  }
  for (const f of ['src/app/[locale]/(app)/dashboard/page.tsx', 'src/app/[locale]/(app)/task-tracker/page.tsx']) {
    // role must be passed so the assistant fallback applies
    assert.match(readFileSync(f, 'utf8'), /teacherHasLessonOn\([\w.]+, tashkentDayKey\(\), \w+\)/, `${f}: teacherHasLessonOn needs the role`);
  }
});
