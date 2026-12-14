/** Operation HQ › O'quvchilar › «To'lov eslatmalari navbati» (audit
 * 2026-12-14, owner's «3 kun oldin eslatsin tugmasi»). The automatic 09:00
 * cron already sends «before» (remind_days, 3) and «due» messages; this is
 * the view of who is in that queue right now and a manual send for the ones
 * the cron could not reach or that came in late. Pure, client-safe. */
import { daysBetween, feeAfterDiscount, nextDueDate, reminderNeeded } from '@/lib/billing';

export type QueueStage = 'before' | 'due' | 'late';
export type QueueStudent = {
  id: string;
  name: string;
  status: 'active' | 'frozen' | 'archived';
  active: boolean;
  balance: number;
  feeBase: number;
  discountPct: number;
  installments: number;
  start: string | null;
  tg: boolean;
  /** Days since the oldest charge not yet covered (0 = nothing owed). */
  openDays: number;
};
export type QueueItem = { id: string; name: string; stage: QueueStage; due: string; left: number; amount: number; tg: boolean; sent: boolean };

/** `sent` holds `${studentId}|${stage}|${due}` for messages already out. */
export function reminderQueue(rows: readonly QueueStudent[], today: string, remindDays: number, sent: ReadonlySet<string>, lateAfter = 3): QueueItem[] {
  const out: QueueItem[] = [];
  for (const s of rows) {
    if (s.status !== 'active' || !s.active || !s.start) continue;
    const fee = feeAfterDiscount(s.feeBase, s.discountPct);
    if (fee <= 0) continue; // 100 % grant — never reminded
    const due = nextDueDate(s.start, today);
    const left = daysBetween(today, due);
    // Owing since lateAfter+ days: a softer «to'lov ko'rinmayapti» message.
    if (s.balance < 0 && s.openDays >= lateAfter) {
      out.push({ id: s.id, name: s.name, stage: 'late', due: addDays(today, -s.openDays), left: -s.openDays, amount: -s.balance, tg: s.tg, sent: sent.has(`${s.id}|late|${addDays(today, -s.openDays)}`) });
      continue;
    }
    const stage: QueueStage | null = left === 0 ? 'due' : left > 0 && left <= remindDays ? 'before' : null;
    if (!stage || !reminderNeeded(stage === 'due' ? 'due' : 'before', s.balance, fee, s.installments)) continue;
    const coming = s.installments === 2 ? Math.ceil(fee / 2) : fee;
    const amount = stage === 'due' ? -s.balance : Math.max(0, coming - Math.max(0, s.balance));
    out.push({ id: s.id, name: s.name, stage, due, left, amount, tg: s.tg, sent: sent.has(`${s.id}|${stage}|${due}`) });
  }
  const order: Record<QueueStage, number> = { due: 0, before: 1, late: 2 };
  return out.sort((a, b) => order[a.stage] - order[b.stage] || a.left - b.left || a.name.localeCompare(b.name));
}

/** 21:00–09:00 Tashkent: no message to parents (manual send refused). */
export function isQuietHour(tashkentHour: number): boolean {
  return tashkentHour >= 21 || tashkentHour < 9;
}

function addDays(k: string, n: number): string {
  return new Date(Date.parse(`${k}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
