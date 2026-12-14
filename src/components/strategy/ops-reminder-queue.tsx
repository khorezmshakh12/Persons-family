'use client';

import { useMemo, useState, useTransition } from 'react';
import { BellRing, Check, Send } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatUZS } from '@/lib/format-currency';
import { useRouter } from '@/i18n/navigation';
import { reminderQueue, type QueueStage } from '@/lib/reminder-queue';
import { sendQueueRemindersAction } from '@/lib/actions/reminder-queue';
import { toast } from './suite-shell';
import type { OpsData } from './operations-workspace';

const STAGES: { v: QueueStage; n: string; hint: string }[] = [
  { v: 'before', n: 'To‘lovga oz qoldi', hint: 'to‘lov kunidan oldin (sozlamadagi kun soni)' },
  { v: 'due', n: 'Bugun to‘lov kuni', hint: 'bugun yechim yozilgan, hali to‘lanmagan' },
  { v: 'late', n: 'Kechikkan', hint: '3 kundan ortiq qarz — yumshoq eslatma' },
];

const LATE_PREVIEW =
  'Assalomu alaykum, {ota_ona}! {ism} ning {sana} dagi {qarz} lik to‘lovi tizimda ko‘rinmayapti. Agar to‘lagan bo‘lsangiz, e’tiborsiz qoldiring…';

const dmy = (k: string) => k.split('-').reverse().join('.');
const ERR: Record<string, string> = {
  quietHours: '21:00–09:00 oralig‘ida ota-onalarga xabar yuborilmaydi. Ertalab 09:00 dan keyin yuboring.',
  forbidden: 'Ruxsat yo‘q',
  invalidInput: 'Hech kim tanlanmagan',
};

/** Operation HQ › O'quvchilar: who the payment reminders are for right now,
 * and a manual send (the 09:00 cron sends «before»/«due» on its own). */
export function ReminderQueue({ data, onOpen }: { data: OpsData; onOpen: (id: string) => void }) {
  const d = data.students;
  const today = data.today.day;
  const router = useRouter();
  const [pending, start] = useTransition();
  const sent = useMemo(() => new Set(d.sentReminders), [d.sentReminders]);
  const items = useMemo(
    () =>
      reminderQueue(
        d.rows.map((r) => ({
          id: r.id, name: r.name, status: r.status, active: r.active, balance: r.balance, feeBase: r.feeBase,
          discountPct: r.discountPct, installments: r.installments, start: r.start, tg: r.tg, openDays: r.grade.openDays,
        })),
        today,
        d.settings.remindDays || 3,
        sent,
      ),
    [d.rows, d.settings.remindDays, today, sent],
  );
  const [stage, setStage] = useState<QueueStage>('before');
  const [pick, setPick] = useState<Set<string>>(new Set());
  const list = items.filter((i) => i.stage === stage);
  const sendable = list.filter((i) => i.tg && !i.sent);
  const chosen = list.filter((i) => pick.has(i.id) && i.tg && !i.sent);
  const tpl = d.templates.find((t) => t.trigger === stage);
  const preview = stage === 'late' ? LATE_PREVIEW : tpl?.body ?? '';

  const toggle = (id: string) =>
    setPick((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  const send = () =>
    start(async () => {
      const r = await sendQueueRemindersAction({ items: chosen.map((i) => ({ studentId: i.id, stage })) });
      if (r.error) return void toast.error(ERR[r.error] ?? 'Yuborib bo‘lmadi');
      const sk = r.skipped!;
      const extra = [sk.paid && `${sk.paid} tasi to‘lagan`, sk.dup && `${sk.dup} tasiga avval yuborilgan`, sk.noTg && `${sk.noTg} tasida Telegram yo‘q`].filter(Boolean).join(', ');
      toast.success(`${r.sent} ta ota-onaga yuborildi${extra ? ` · o‘tkazildi: ${extra}` : ''}`);
      setPick(new Set());
      router.refresh();
    });

  if (!data.money) return null;
  const count = (s: QueueStage) => items.filter((i) => i.stage === s).length;

  return (
    <div className="sx-card flex flex-col gap-3 px-5 py-[18px]">
      <div className="sx-h !mb-0">
        <h3 className="flex items-center gap-2">
          <BellRing className="size-4" aria-hidden /> To‘lov eslatmalari navbati
        </h3>
        <small>har kuni 09:00 da bot o‘zi yuboradi · bu yerda — kimga ketadi va qo‘lda yuborish</small>
      </div>
      <div className="sx-seg self-start" role="tablist">
        {STAGES.map((s) => (
          <button key={s.v} role="tab" aria-selected={stage === s.v} className={cn(stage === s.v && 'on')} onClick={() => setStage(s.v)} title={s.hint}>
            {s.n} <span className="ml-1 tabular-nums opacity-70">{count(s.v)}</span>
          </button>
        ))}
      </div>
      {list.length === 0 ? (
        <div className="sx-empty">Navbat bo‘sh — bu bosqichda eslatma kerak bo‘lgan o‘quvchi yo‘q.</div>
      ) : (
        <>
          <div className="sx-tw max-h-[340px] overflow-y-auto">
            <table className="sx-tbl">
              <thead>
                <tr>
                  <th className="w-8">
                    <input
                      type="checkbox"
                      aria-label="Hammasini tanlash"
                      disabled={!data.canEdit || sendable.length === 0}
                      checked={sendable.length > 0 && sendable.every((i) => pick.has(i.id))}
                      onChange={(e) => setPick(e.target.checked ? new Set(sendable.map((i) => i.id)) : new Set())}
                    />
                  </th>
                  <th className="l">O‘quvchi</th>
                  <th className="l">{stage === 'late' ? 'Qarz sanasi' : 'To‘lov sanasi'}</th>
                  <th>Summa</th>
                  <th className="l">Holat</th>
                </tr>
              </thead>
              <tbody>
                {list.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <input type="checkbox" aria-label={i.name} disabled={!data.canEdit || !i.tg || i.sent} checked={pick.has(i.id)} onChange={() => toggle(i.id)} />
                    </td>
                    <td className="l">
                      <button className="font-semibold hover:underline" onClick={() => onOpen(i.id)}>
                        {i.name}
                      </button>
                    </td>
                    <td className="l tabular-nums">
                      {dmy(i.due)}{' '}
                      <span className="text-au-faint">{i.left > 0 ? `· ${i.left} kun qoldi` : i.left === 0 ? '· bugun' : `· ${-i.left} kun o‘tdi`}</span>
                    </td>
                    <td className="tabular-nums">{formatUZS(Math.round(i.amount))}</td>
                    <td className="l">
                      {i.sent ? (
                        <span className="sx-pl ok inline-flex items-center gap-1">
                          <Check className="size-3" aria-hidden /> yuborilgan
                        </span>
                      ) : !i.tg ? (
                        <span className="sx-pl mute">Telegram ulanmagan — qo‘ng‘iroq qiling</span>
                      ) : (
                        <span className="sx-pl">kutmoqda</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-col gap-2 rounded-xl bg-au-card-2 p-3 text-xs text-au-muted">
            <span className="font-semibold text-au-ink">Xabar matni{stage !== 'late' && tpl ? ` · «${tpl.name}» shabloni` : ''}</span>
            {preview ? <p className="whitespace-pre-line">{preview}</p> : <p className="text-au-bad">Bu bosqich uchun shablon yo‘q — «Shablonlar»dan qo‘shing.</p>}
            <span>To‘lagan, muzlatilgan, 100% grantli o‘quvchilarga va bir to‘lov sanasiga ikkinchi marta yuborilmaydi; 21:00–09:00 da yuborish yopiq.</span>
          </div>
          {data.canEdit && (
            <button className="sx-btn primary self-start" disabled={pending || chosen.length === 0 || (!preview && stage !== 'late')} onClick={send}>
              <Send className="size-4" aria-hidden /> Tanlanganlarga yuborish ({chosen.length})
            </button>
          )}
        </>
      )}
    </div>
  );
}
