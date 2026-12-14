/** «Kurslar va marja» ↔ Operation HQ (audit 2026-12-14: the table was typed
 * by hand and showed 105 students while Ops HQ had 115). Pure planner,
 * client-safe; the data and actions live in actions/accounting.ts. */

export type OpsCourse = { course: string; students: number; fee: number };
export type TableCourse = { id: string; name: string; students: number; fee: number };
export type CourseChange =
  | { kind: 'update'; id: string; name: string; fromStudents: number; toStudents: number; fromFee: number; toFee: number }
  | { kind: 'add'; name: string; toStudents: number; toFee: number };

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Students and the average fee per course from Ops HQ, onto the table:
 * matched by name (case and spaces ignored), new courses added. A course
 * that has no active student in Ops keeps its row but drops to 0, so the
 * table total equals Ops HQ's. A zero Ops fee never wipes a typed price. */
export function planCourseSync(ops: readonly OpsCourse[], table: readonly TableCourse[]): CourseChange[] {
  const byName = new Map(ops.map((o) => [norm(o.course), o]));
  const out: CourseChange[] = [];
  for (const c of table) {
    const o = byName.get(norm(c.name));
    const toStudents = o?.students ?? 0;
    const toFee = o && o.fee > 0 ? o.fee : c.fee;
    if (toStudents !== c.students || toFee !== c.fee) {
      out.push({ kind: 'update', id: c.id, name: c.name, fromStudents: c.students, toStudents, fromFee: c.fee, toFee });
    }
    byName.delete(norm(c.name));
  }
  for (const o of byName.values()) if (o.students > 0) out.push({ kind: 'add', name: o.course.trim(), toStudents: o.students, toFee: o.fee });
  return out;
}
