import { NextRequest, NextResponse } from 'next/server';
import { withCronLog } from '@/lib/cron-log';
import { sql } from '@/lib/db/client';
import { insertStarTransaction } from '@/lib/stars-write';
import { TASK_OVERDUE_CRON_REASON } from '@/lib/task-penalty';
import { sendTelegramAs } from '@/lib/telegram';
import { bumpNavBadgeSignal } from '@/lib/gcp/firestoreAdmin';
import { TASK_OPEN_STATUSES } from '@/lib/task-status';
import { awayTester, loadAwaySpans } from '@/lib/leave-days';
import { tashkentDayKey } from '@/lib/time';

// Auto-apply a task's star_penalty once its deadline has passed while it is
// still not done. updateTaskStatusAction settles the fine only when the
// assignee *eventually* marks the task done late (its "Stars settle exactly
// once" block); a task simply left untouched past its deadline was never
// charged. This cron closes that gap.
//
// It reuses the very same `star_penalty > 0 and star_penalty_applied_at is
// null` guard in the WHERE of the stamping UPDATE that the completion path
// uses, so whichever runs first wins and the other no-ops — the two can
// never double-charge one task.
//
// Cloud Scheduler should hit this every ~15 minutes (Bearer CRON_SECRET):
//
//   gcloud scheduler jobs create http task-overdue-penalties \
//     --project=persons-staff-b01a83bd --location=europe-west3 \
//     --schedule="*/15 * * * *" --time-zone="Asia/Tashkent" \
//     --uri="https://persons-staff-app-121315485439.europe-west3.run.app/staff/api/cron/task-overdue-penalties" \
//     --http-method=GET --headers="Authorization=Bearer <CRON_SECRET>" \
//     --account=azizullahusman2@gmail.com

/** Best-effort nudge to the assignee — hardcoded Uzbek, same as the sibling
 * route's REMINDER_TEXT. The "warning" here is only this line of copy; no
 * staff_warnings row is created (product decision). */
function penaltyText(stars: number): string {
  return (
    `Sizdan ${stars} yulduz yechildi\n` +
    'Sabab: Deadline bilan ishlanmagani uchun\n' +
    'Shu bilan birga sizga ogohlantirish berildi.'
  );
}

async function handle(req: NextRequest): Promise<Response> {
  const expected = process.env.CRON_SECRET;
  const auth = req.headers.get('authorization');
  if (!expected || auth !== `Bearer ${expected}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  // Overdue, still open, carrying an unpaid fine. One row per task — the
  // assignee only.
  //
  // "Still open" is now `status in ('pending','in_progress')`, not
  // `status <> 'done'`: a task sitting at `submitted` or `awaiting_upload`
  // has already been handed in, and the delay from there on is the CEO's
  // review time, not the assignee's. Charging it here would fine someone for
  // their reviewer being slow — and would also pre-empt rejectTaskAction,
  // which is what applies this same fine when the CEO turns the work down.
  // Under the old `<> 'done'` predicate every submitted task past its
  // deadline would have been charged within ~15 minutes.
  const rows = await sql<
    { id: string; star_penalty: number; assigned_to: string; telegram_id: number | null; deadline: Date | string }[]
  >`
    select t.id, t.star_penalty, t.assigned_to, p.telegram_id, t.deadline
    from tasks t
    join profiles p on p.id = t.assigned_to
    where t.status in ${sql([...TASK_OPEN_STATUSES])}
      and t.deadline < now()
      and t.star_penalty > 0
      and t.star_penalty_applied_at is null
  `;

  let charged = 0;
  let skipped = 0;
  let telegramSent = 0;
  let onLeave = 0;

  // Muddati tasdiqlangan ta'til / kasallik / ruxsat kuniga tushgan vazifa
  // uchun jarima yo'q. Stamp qo'yilmaydi: ta'til keyin bekor qilinsa, jarima
  // keyingi aylanishda baribir qo'llanadi.
  const dueDay = (t: { deadline: Date | string }) => tashkentDayKey(new Date(t.deadline));
  const firstDay = rows.reduce((m, t) => (dueDay(t) < m ? dueDay(t) : m), tashkentDayKey());
  const awayOf = awayTester(await loadAwaySpans(firstDay, tashkentDayKey(), [...new Set(rows.map((t) => t.assigned_to))]));

  for (const task of rows) {
    if (awayOf(task.assigned_to, dueDay(task))) {
      onLeave += 1;
      continue;
    }
    // Stamp + ledger in one transaction: the guarded UPDATE is what makes
    // "settle once" atomic against a concurrent late completion, and the
    // negative star_transactions row must commit or roll back with it.
    let magnitude: number | null = null;
    try {
      magnitude = await sql.begin(async (tx) => {
        const [applied] = await tx<{ star_penalty: number }[]>`
          update tasks set star_penalty_applied_at = now()
          where id = ${task.id} and star_penalty > 0 and star_penalty_applied_at is null
          returning star_penalty
        `;
        if (!applied) return null; // raced with a late completion — skip
        await insertStarTransaction(tx, {
          userId: task.assigned_to,
          // The column holds a positive magnitude; the ledger carries the
          // sign (negative delta — same shape as a CEO deduction). Mirrors
          // updateTaskStatusAction's late-completion branch, with a
          // distinct reason so the two are told apart in the ledger.
          delta: -applied.star_penalty,
          reason: TASK_OVERDUE_CRON_REASON,
          sourceType: 'task',
          sourceId: task.id,
          // A cron/system flow — no human actor (see stars-write.ts).
          createdBy: null,
        });
        return applied.star_penalty;
      });
    } catch (error) {
      // Leave star_penalty_applied_at null so the next run retries.
      console.error(
        'task-overdue-penalties: charge failed',
        task.id,
        error instanceof Error ? error.message : error,
      );
      continue;
    }

    if (magnitude == null) {
      skipped += 1;
      continue;
    }
    charged += 1;

    try {
      await bumpNavBadgeSignal(task.assigned_to);
    } catch (error) {
      console.error(
        'task-overdue-penalties: badge bump failed',
        task.id,
        error instanceof Error ? error.message : error,
      );
    }

    if (task.telegram_id) {
      try {
        await sendTelegramAs('task', task.telegram_id, penaltyText(magnitude));
        telegramSent += 1;
      } catch (error) {
        // The fine is already committed — the message is best-effort.
        console.error(
          'task-overdue-penalties: telegram send failed',
          task.id,
          error instanceof Error ? error.message : error,
        );
      }
    }
  }

  return NextResponse.json({ ok: true, candidates: rows.length, charged, skipped, onLeave, telegramSent });
}

export const GET = withCronLog('task-overdue-penalties', handle);
