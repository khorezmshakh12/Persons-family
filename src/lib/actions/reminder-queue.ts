'use server';

import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { requireCap, authErrorCode } from '@/lib/auth/require-admin';
import { sql } from '@/lib/db/client';
import { logSystemAction } from '@/lib/audit-log';
import { canSeeOpsMoney } from '@/lib/permissions';
import { formatUZS } from '@/lib/format-currency';
import { renderMessage, sendToStudentContacts, studentVars } from '@/lib/student-messages';
import { isQuietHour, reminderQueue, type QueueStage } from '@/lib/reminder-queue';
import { tashkentDayKey } from '@/lib/time';

// Operation HQ › O'quvchilar › «To'lov eslatmalari navbati»: manual send.
// Every guard is re-checked here, on fresh rows, never trusted from the page:
//   1. still owing / not prepaid (reminderNeeded via reminderQueue);
//   2. active, fee > 0, not a 100 % grant;
//   3. once per (student, stage, due date) — the auto cron shares the same
//      unique index, so a parent never gets the same reminder twice;
//   4. not 21:00–09:00 Tashkent.

const LATE_DEFAULT =
  'Assalomu alaykum, {ota_ona}! {ism} ning {sana} dagi {qarz} lik to‘lovi tizimda ko‘rinmayapti. ' +
  'Agar to‘lagan bo‘lsangiz, e’tiborsiz qoldiring. Savol yoki to‘lov bo‘yicha yordam kerak bo‘lsa, administratorimizga yozing — qulay yechim topamiz.';

const input = z.object({
  items: z.array(z.object({ studentId: z.string().uuid(), stage: z.enum(['before', 'due', 'late']) })).min(1).max(200),
});

export type QueueSendResult = { error?: string; sent?: number; skipped?: { paid: number; dup: number; noTg: number } };

export async function sendQueueRemindersAction(raw: z.input<typeof input>): Promise<QueueSendResult> {
  let me: { id: string };
  try {
    const { profile } = await requireCap('operations.edit');
    if (!canSeeOpsMoney(profile)) return { error: 'forbidden' };
    me = { id: profile.id };
  } catch (error) {
    return { error: authErrorCode(error) };
  }
  const p = input.safeParse(raw);
  if (!p.success) return { error: 'invalidInput' };
  const hour = Number(new Date(Date.now() + 5 * 3_600_000).toISOString().slice(11, 13));
  if (isQuietHour(hour)) return { error: 'quietHours' };

  const today = tashkentDayKey();
  const ids = [...new Set(p.data.items.map((i) => i.studentId))];
  let sent = 0;
  const skipped = { paid: 0, dup: 0, noTg: 0 };
  try {
    const [cfg] = await sql<{ remind_days: number }[]>`select remind_days from crm_billing_settings where id`;
    const templates = await sql<{ id: string; name: string; body: string; trigger: 'before' | 'due' }[]>`
      select id, name, body, trigger from crm_message_templates where audience = 'student' and trigger in ('before', 'due') order by sort`;
    const rows = await sql<{
      id: string; name: string; status: 'active' | 'frozen' | 'archived'; balance: number; fee: number; discount: number;
      installments: number; start: string | null; tg: boolean; open_from: string | null; paid: boolean;
    }[]>`
      select s.id, s.full_name as name, s.status, s.balance, s.discount_pct as discount, s.installments,
        coalesce(s.monthly_fee, (select sum(e.tariff_amount) from crm_enrollments e where e.student_id = s.id and e.status = 'active'), 0) as fee,
        coalesce(s.billing_start, (select min(e.activation_date) from crm_enrollments e where e.student_id = s.id and e.status = 'active'))::text as start,
        exists (select 1 from crm_contacts c where c.student_id = s.id and c.telegram_chat_id is not null) as tg,
        (select min(ch.due_date) from crm_charges ch join crm_enrollments e on e.id = ch.enrollment_id
          where e.student_id = s.id and ch.status in ('pending', 'partial', 'overdue') and ch.due_date <= ${today}::date)::text as open_from,
        (s.paid_elsewhere_at is not null or exists (select 1 from crm_payments y where y.student_id = s.id and not y.is_refund and y.amount > 0
          and not exists (select 1 from crm_payments r where r.reverses = y.id))) as paid
      from crm_students s where s.id in ${sql(ids)} and s.archived_at is null`;
    const fresh = reminderQueue(
      rows.map((r) => ({
        id: r.id, name: r.name, status: r.status, active: r.paid && r.status === 'active', balance: Number(r.balance), feeBase: Number(r.fee),
        discountPct: r.discount, installments: r.installments, start: r.start, tg: r.tg,
        openDays: r.open_from && Number(r.balance) < 0 ? Math.max(0, Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${r.open_from}T00:00:00Z`)) / 86_400_000)) : 0,
      })),
      today,
      cfg?.remind_days ?? 3,
      new Set(),
    );
    for (const it of p.data.items) {
      const q = fresh.find((f) => f.id === it.studentId && f.stage === it.stage);
      if (!q) {
        skipped.paid++;
        continue;
      }
      if (!q.tg) {
        skipped.noTg++;
        continue;
      }
      const tpl = it.stage === 'late' ? null : templates.find((t) => t.trigger === it.stage);
      const vars = await studentVars(q.id, it.stage === 'late' ? { sana: q.due.split('-').reverse().join('.'), qarz: `${formatUZS(Math.round(q.amount))} so‘m` } : {});
      if (!vars) continue;
      const text = renderMessage(tpl?.body ?? LATE_DEFAULT, vars);
      const stage: QueueStage = it.stage;
      const [row] = await sql<{ id: string }[]>`
        insert into crm_student_messages (student_id, template_id, title, trigger, due_date, body, actor)
        select ${q.id}, ${tpl?.id ?? null}, ${tpl?.name ?? 'To‘lov ko‘rinmayapti'}, ${stage}, ${q.due}::date, ${text}, ${me.id}
        where not exists (select 1 from crm_student_messages m where m.student_id = ${q.id} and m.trigger = ${stage} and m.due_date = ${q.due}::date)
        on conflict do nothing returning id`;
      if (!row) {
        skipped.dup++;
        continue;
      }
      const r = await sendToStudentContacts(q.id, text);
      await sql`update crm_student_messages set recipients = ${r.recipients}, sent = ${r.sent} where id = ${row.id}`;
      if (r.sent) {
        sent++;
        await sql`insert into crm_student_log (student_id, kind, text, actor) values (${q.id}, 'msg', ${`${q.name} ota-onasiga to‘lov eslatmasi (${stage}) qo‘lda yuborildi`}, ${me.id})`;
      }
    }
  } catch (error) {
    console.error('[reminder-queue] send failed', error);
    return { error: 'updateFailed' };
  }
  logSystemAction('ops.reminder_queue', `sent ${sent}, skipped paid ${skipped.paid} dup ${skipped.dup} noTg ${skipped.noTg}`);
  revalidatePath('/[locale]/operations', 'page');
  return { sent, skipped };
}
