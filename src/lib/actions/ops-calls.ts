'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { authErrorCode, requireCap } from '@/lib/auth/require-admin';
import { sql } from '@/lib/db/client';
import { addDaysToKey, tashkentDayKey } from '@/lib/time';
import { dayOffTester, loadWorkCalendar } from '@/lib/work-calendar';
import {
  CALL_KINDS,
  CALL_RESULTS,
  PLAN_MAX_DAYS,
  PROMISE_MAX_DAYS,
  autoNextCallDay,
  planDayOk,
  planOriginOf,
  type CallKind,
  type CallResult,
} from '@/lib/ops-calls-rules';

// Operation HQ › Qo'ng'iroqlar (owner, 2026-12-15): every call result and every
// planned call goes through here. Each write leaves a crm_student_log line and
// has an undo (the toast's «Qaytarish»): undoCallAction, cancel ↔ reopen,
// move back.

type Fail = { error: string };

const uuid = z.string().uuid();
const dayKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const dmy = (k: string) => k.split('-').reverse().join('.');
const refresh = () => revalidatePath('/[locale]/operations', 'page');
/** Own call results can be taken back this long after writing them. */
const UNDO_MINUTES = 30;

const KIND_UZ: Record<CallKind, string> = { debt: 'qarz', attendance: 'davomat', checkin: 'holidan xabar', freeze: 'muzlatish', other: 'boshqa' };
const RESULT_UZ: Record<CallResult, string> = {
  paid: 'to‘ladi',
  promised: 'to‘lashga va’da berdi',
  no_answer: 'javob bermadi',
  callback: 'qayta qo‘ng‘iroq so‘radi',
  refused: 'to‘lamaydi',
  other: 'boshqa',
};

async function requireEditor(): Promise<{ id: string } | Fail> {
  try {
    const { profile } = await requireCap('operations.edit');
    return { id: profile.id };
  } catch (error) {
    return { error: authErrorCode(error) };
  }
}

function logFail(error: unknown) {
  console.error('[ops-calls] write failed', error instanceof Error ? error.message : error);
}

const isUnique = (e: unknown) => !!e && typeof e === 'object' && (e as { code?: string }).code === '23505';
class Gone extends Error {}

async function nameOf(studentId: string): Promise<string | null> {
  const [s] = await sql<{ name: string }[]>`select full_name as name from crm_students where id = ${studentId}`;
  return s?.name ?? null;
}

async function offTester(today: string) {
  return dayOffTester(await loadWorkCalendar(today, addDaysToKey(today, PROMISE_MAX_DAYS + 40)));
}

// ---------------------------------------------------------------------------
// Call results
// ---------------------------------------------------------------------------

const logSchema = z.object({
  studentId: uuid,
  kind: z.enum(CALL_KINDS).default('debt'),
  result: z.enum(CALL_RESULTS),
  promisedDate: dayKey.nullish(),
  nextCallDay: dayKey.nullish(),
  note: z.string().trim().max(500).default(''),
  planId: uuid.nullish(),
});

export type LogCallResult = { error?: string; callId?: string; nextCallDay?: string | null };

/**
 * Writes a call result. In one transaction: the call; the open plan of that
 * kind is marked done; the next call is planned — the day picked, else by the
 * rule (promise → the working day after it, no answer / call back → the next
 * working day).
 */
export async function logCallAction(input: z.input<typeof logSchema>): Promise<LogCallResult> {
  const me = await requireEditor();
  if ('error' in me) return me;
  const p = logSchema.safeParse(input);
  if (!p.success) return { error: 'invalidInput' };
  const v = p.data;
  const today = tashkentDayKey();
  const promised = v.result === 'promised' ? (v.promisedDate ?? null) : null;
  if (promised && !planDayOk(promised, today, PROMISE_MAX_DAYS)) return { error: 'badDate' };
  if (v.nextCallDay && !planDayOk(v.nextCallDay, today, PLAN_MAX_DAYS)) return { error: 'badDate' };
  if (v.kind !== 'debt' && (v.result === 'paid' || v.result === 'promised' || v.result === 'refused')) return { error: 'invalidInput' };
  const name = await nameOf(v.studentId);
  if (!name) return { error: 'notFound' };
  const next = v.nextCallDay ?? (v.result === 'paid' ? null : autoNextCallDay(v.result, promised, today, await offTester(today)));
  try {
    const callId = await sql.begin(async (tx) => {
      const [call] = await tx<{ id: string }[]>`
        insert into crm_debt_calls (student_id, kind, result, promised_date, next_call_day, note, actor)
        values (${v.studentId}, ${v.kind}, ${v.result}, ${promised}, ${next}, ${v.note}, ${me.id}) returning id`;
      if (v.planId) {
        const done = await tx`
          update crm_call_plans set status = 'done', done_call_id = ${call.id}, done_at = now(), done_by = ${me.id}
          where id = ${v.planId} and student_id = ${v.studentId} and status = 'planned'`;
        if (done.count === 0) throw new Gone();
      }
      // Any other open plan of this kind is answered by this call too.
      await tx`
        update crm_call_plans set status = 'done', done_call_id = ${call.id}, done_at = now(), done_by = ${me.id}
        where student_id = ${v.studentId} and kind = ${v.kind} and status = 'planned'`;
      if (next) {
        await tx`
          insert into crm_call_plans (student_id, due_day, kind, origin, created_call_id, created_by)
          values (${v.studentId}, ${next}, ${v.kind}, ${planOriginOf(v.result)}, ${call.id}, ${me.id})`;
      }
      const text = [
        `${name} — qo‘ng‘iroq (${KIND_UZ[v.kind]}): ${RESULT_UZ[v.result]}`,
        promised ? ` (${dmy(promised)})` : '',
        v.note ? ` · ${v.note}` : '',
        next ? ` · keyingi qo‘ng‘iroq ${dmy(next)}` : '',
      ].join('');
      await tx`insert into crm_student_log (student_id, kind, text, actor) values (${v.studentId}, 'call', ${text}, ${me.id})`;
      return call.id;
    });
    refresh();
    return { callId, nextCallDay: next };
  } catch (error) {
    if (error instanceof Gone) return { error: 'planGone' };
    logFail(error);
    return { error: 'updateFailed' };
  }
}

/** Undo of a call result (own, within 30 min): the plan it closed reopens, the plan it made goes. */
export async function undoCallAction(callId: string): Promise<{ error?: string }> {
  const me = await requireEditor();
  if ('error' in me) return me;
  if (!uuid.safeParse(callId).success) return { error: 'invalidInput' };
  try {
    await sql.begin(async (tx) => {
      const [c] = await tx<{ student_id: string; name: string; actor: string | null; fresh: boolean }[]>`
        select c.student_id, s.full_name as name, c.actor, c.created_at > now() - make_interval(mins => ${UNDO_MINUTES}) as fresh
        from crm_debt_calls c join crm_students s on s.id = c.student_id where c.id = ${callId} for update of c`;
      if (!c) throw new Gone();
      if (c.actor !== me.id || !c.fresh) throw new Error('tooOld');
      await tx`delete from crm_call_plans where created_call_id = ${callId}`;
      await tx`
        update crm_call_plans set status = 'planned', done_call_id = null, done_at = null, done_by = null
        where done_call_id = ${callId} and status = 'done'`;
      await tx`delete from crm_debt_calls where id = ${callId}`;
      await tx`insert into crm_student_log (student_id, kind, text, actor)
        values (${c.student_id}, 'call', ${`${c.name} — qo‘ng‘iroq natijasi bekor qilindi`}, ${me.id})`;
    });
    refresh();
    return {};
  } catch (error) {
    if (error instanceof Gone) return { error: 'notFound' };
    if (error instanceof Error && error.message === 'tooOld') return { error: 'tooOld' };
    if (isUnique(error)) return { error: 'duplicate' };
    logFail(error);
    return { error: 'updateFailed' };
  }
}

// ---------------------------------------------------------------------------
// Call plans
// ---------------------------------------------------------------------------

const planSchema = z.object({
  studentId: uuid,
  kind: z.enum(CALL_KINDS).default('debt'),
  dueDay: dayKey,
  note: z.string().trim().max(300).default(''),
});

export type PlanCallResult = { error?: string; planId?: string; prev?: { due: string; note: string } | null };

/** Plans a call (or moves the open one of that kind). `prev` lets the toast put it back. */
export async function planCallAction(input: z.input<typeof planSchema>): Promise<PlanCallResult> {
  const me = await requireEditor();
  if ('error' in me) return me;
  const p = planSchema.safeParse(input);
  if (!p.success) return { error: 'invalidInput' };
  const v = p.data;
  if (!planDayOk(v.dueDay, tashkentDayKey())) return { error: 'badDate' };
  const name = await nameOf(v.studentId);
  if (!name) return { error: 'notFound' };
  try {
    const out = await sql.begin(async (tx) => {
      const [open] = await tx<{ id: string; due: string; note: string }[]>`
        select id, due_day::text as due, note from crm_call_plans
        where student_id = ${v.studentId} and kind = ${v.kind} and status = 'planned' for update`;
      let planId: string;
      if (open) {
        await tx`update crm_call_plans set due_day = ${v.dueDay}, note = ${v.note} where id = ${open.id}`;
        planId = open.id;
      } else {
        const [row] = await tx<{ id: string }[]>`
          insert into crm_call_plans (student_id, due_day, kind, note, created_by)
          values (${v.studentId}, ${v.dueDay}, ${v.kind}, ${v.note}, ${me.id}) returning id`;
        planId = row.id;
      }
      await tx`insert into crm_student_log (student_id, kind, text, actor)
        values (${v.studentId}, 'call', ${`${name} — qo‘ng‘iroq rejalashtirildi (${KIND_UZ[v.kind]}): ${dmy(v.dueDay)}${v.note ? ` · ${v.note}` : ''}`}, ${me.id})`;
      return { planId, prev: open ? { due: open.due, note: open.note } : null };
    });
    refresh();
    return out;
  } catch (error) {
    if (isUnique(error)) return { error: 'duplicate' };
    logFail(error);
    return { error: 'updateFailed' };
  }
}

const moveSchema = z.object({ planId: uuid, dueDay: dayKey });

/** «Ko'chirish»: another day for an open plan. Returns the old day for undo. */
export async function moveCallPlanAction(input: z.input<typeof moveSchema>): Promise<{ error?: string; prevDue?: string }> {
  const me = await requireEditor();
  if ('error' in me) return me;
  const p = moveSchema.safeParse(input);
  if (!p.success) return { error: 'invalidInput' };
  const v = p.data;
  if (!planDayOk(v.dueDay, tashkentDayKey())) return { error: 'badDate' };
  try {
    const prevDue = await sql.begin(async (tx) => {
      const [old] = await tx<{ due: string; sid: string; name: string }[]>`
        select c.due_day::text as due, c.student_id as sid, s.full_name as name
        from crm_call_plans c join crm_students s on s.id = c.student_id
        where c.id = ${v.planId} and c.status = 'planned' for update of c`;
      if (!old) throw new Gone();
      const res = await tx`update crm_call_plans set due_day = ${v.dueDay} where id = ${v.planId} and status = 'planned'`;
      if (res.count === 0) throw new Gone();
      await tx`insert into crm_student_log (student_id, kind, text, actor)
        values (${old.sid}, 'call', ${`${old.name} — qo‘ng‘iroq ko‘chirildi: ${dmy(old.due)} → ${dmy(v.dueDay)}`}, ${me.id})`;
      return old.due;
    });
    refresh();
    return { prevDue };
  } catch (error) {
    if (error instanceof Gone) return { error: 'planGone' };
    logFail(error);
    return { error: 'updateFailed' };
  }
}

/** Moves a plan back to the day it had (undo of «Ko'chirish»; the old day may be in the past). */
export async function restoreCallPlanDayAction(input: z.input<typeof moveSchema>): Promise<{ error?: string }> {
  const me = await requireEditor();
  if ('error' in me) return me;
  const p = moveSchema.safeParse(input);
  if (!p.success) return { error: 'invalidInput' };
  if (p.data.dueDay < addDaysToKey(tashkentDayKey(), -PLAN_MAX_DAYS)) return { error: 'badDate' };
  try {
    const res = await sql`update crm_call_plans set due_day = ${p.data.dueDay} where id = ${p.data.planId} and status = 'planned'`;
    if (res.count === 0) return { error: 'planGone' };
  } catch (error) {
    logFail(error);
    return { error: 'updateFailed' };
  }
  refresh();
  return {};
}

/** «Bekor qilish» of a planned call. */
export async function cancelCallPlanAction(planId: string): Promise<{ error?: string }> {
  const me = await requireEditor();
  if ('error' in me) return me;
  if (!uuid.safeParse(planId).success) return { error: 'invalidInput' };
  try {
    await sql.begin(async (tx) => {
      const rows = await tx<{ sid: string; due: string; name: string }[]>`
        update crm_call_plans c set status = 'cancelled', done_at = now(), done_by = ${me.id}
        from crm_students s
        where c.id = ${planId} and c.status = 'planned' and s.id = c.student_id
        returning c.student_id as sid, c.due_day::text as due, s.full_name as name`;
      if (rows.length === 0) throw new Gone();
      await tx`insert into crm_student_log (student_id, kind, text, actor)
        values (${rows[0].sid}, 'call', ${`${rows[0].name} — ${dmy(rows[0].due)} dagi qo‘ng‘iroq bekor qilindi`}, ${me.id})`;
    });
    refresh();
    return {};
  } catch (error) {
    if (error instanceof Gone) return { error: 'planGone' };
    logFail(error);
    return { error: 'updateFailed' };
  }
}

/** Undo of «Bekor qilish»: the plan is open again (unless another open plan of that kind exists). */
export async function reopenCallPlanAction(planId: string): Promise<{ error?: string }> {
  const me = await requireEditor();
  if ('error' in me) return me;
  if (!uuid.safeParse(planId).success) return { error: 'invalidInput' };
  try {
    await sql.begin(async (tx) => {
      const rows = await tx<{ sid: string; due: string; name: string }[]>`
        update crm_call_plans c set status = 'planned', done_at = null, done_by = null
        from crm_students s
        where c.id = ${planId} and c.status = 'cancelled' and s.id = c.student_id
        returning c.student_id as sid, c.due_day::text as due, s.full_name as name`;
      if (rows.length === 0) throw new Gone();
      await tx`insert into crm_student_log (student_id, kind, text, actor)
        values (${rows[0].sid}, 'call', ${`${rows[0].name} — ${dmy(rows[0].due)} dagi qo‘ng‘iroq qayta tiklandi`}, ${me.id})`;
    });
    refresh();
    return {};
  } catch (error) {
    if (error instanceof Gone) return { error: 'planGone' };
    if (isUnique(error)) return { error: 'duplicate' };
    logFail(error);
    return { error: 'updateFailed' };
  }
}
