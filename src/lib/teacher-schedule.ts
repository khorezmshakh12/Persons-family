import { sql } from '@/lib/db/client';
import { dailyRequiredFor, paritiesByUser } from '@/lib/lesson-gate';

// Qoida o'zi lib/lesson-gate.ts da (sof, testlangan); bu yerda faqat DB o'qish.
export { TEACHER_ROLES, isTeacherRole, weekdayParity, dailyRequiredFor, paritiesByUser } from '@/lib/lesson-gate';

type GroupRow = { teacher_id: string | null; assigned_ta_id: string | null; schedule_type: string | null };

/** Hamma guruhlarning ustoz/assistent + kun turi (bitta so'rov). */
export async function loadLessonParities(): Promise<Map<string, Set<string>>> {
  const rows = await sql<GroupRow[]>`select teacher_id, assigned_ta_id, schedule_type from groups`.catch(() => [] as GroupRow[]);
  return paritiesByUser(rows);
}

/**
 * Ushbu foydalanuvchidan (shu rolda) berilgan kuni kunlik checklist talab
 * qilinadimi — dars bormi; guruhga biriktirilmagan assistentda har ish kuni.
 */
export async function teacherHasLessonOn(userId: string, dayKey: string, role: string): Promise<boolean> {
  const rows = await sql<GroupRow[]>`
    select teacher_id, assigned_ta_id, schedule_type from groups
    where teacher_id = ${userId} or assigned_ta_id = ${userId}
  `.catch(() => [] as GroupRow[]);
  return dailyRequiredFor(role, paritiesByUser(rows).get(userId), dayKey);
}
