'use client';

import { useState, useTransition } from 'react';
import { toast } from 'sonner';
import { CalendarOff, BellOff, Bot, Trash2, Undo2 } from 'lucide-react';
import { useRouter } from '@/i18n/navigation';
import { Switch } from '@/components/ui/switch';
import { BTN_PRIMARY, BTN_SECONDARY, CHIP_BAD, CHIP_NEUTRAL, CHIP_OK, INPUT, SURFACE_CARD, SURFACE_INSET } from '@/lib/glass';
import { cn } from '@/lib/utils';
import { WEEKDAYS_UZ_SHORT, type BotJob } from '@/lib/bot-jobs';
import type { BotSwitch, OffDay } from '@/lib/work-days';
import {
  removeOffDayAction,
  setBotSwitchAction,
  setOffDayAction,
  setWeeklyCalendarAction,
  type CalendarActionState,
} from '@/lib/actions/work-calendar';

export type BotRow = BotJob & { lastRun: string | null; lastOk: boolean | null; lastQuiet: boolean };

const ERR: Record<string, string> = {
  forbidden: 'Faqat CEO o‘zgartira oladi.',
  sessionExpired: 'Sessiya tugagan — qayta kiring.',
  invalidInput: 'Ma’lumot noto‘g‘ri.',
  pastDay: 'O‘tgan kunni o‘zgartirib bo‘lmaydi.',
  noWorkDays: 'Kamida bitta ish kuni qolishi kerak.',
  saveFailed: 'Saqlanmadi, qayta urinib ko‘ring.',
};

// Monday-first, the way the team reads a week.
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

const dmy = (k: string) => k.split('-').reverse().join('.');
const WD_LONG = ['Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba'];
const wdOf = (k: string) => WD_LONG[new Date(`${k}T00:00:00Z`).getUTCDay()];
const runLabel = (iso: string) =>
  new Date(iso).toLocaleString('uz-Latn', { timeZone: 'Asia/Tashkent', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });

function DayChips({ value, onChange, disabled, tone = 'accent' }: { value: number[]; onChange: (v: number[]) => void; disabled?: boolean; tone?: 'accent' | 'bad' }) {
  return (
    <div className="flex flex-wrap gap-1" role="group">
      {WEEK_ORDER.map((d) => {
        const on = value.includes(d);
        return (
          <button
            key={d}
            type="button"
            disabled={disabled}
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== d) : [...value, d])}
            className={cn(
              'h-8 min-w-9 rounded-lg border px-2 text-xs font-semibold transition-colors disabled:opacity-60',
              on
                ? tone === 'bad'
                  ? 'border-au-bad bg-au-bad-soft text-au-bad'
                  : 'border-au-accent bg-au-accent-soft text-au-accent-text'
                : 'border-au-line bg-au-card text-au-muted hover:text-au-ink',
            )}
          >
            {WEEKDAYS_UZ_SHORT[d]}
          </button>
        );
      })}
    </div>
  );
}

/** Platforma › Bot va dam olish kunlari — CEO switches the daily checklist
 * and every scheduled bot off for weekdays or specific dates. */
export function BotCalendarPanel({
  canEdit,
  weeklyOff: initialWeekly,
  botsWeeklyOff: initialBotsWeekly,
  days,
  bots,
  switches,
  today,
}: {
  canEdit: boolean;
  weeklyOff: number[];
  botsWeeklyOff: number[];
  days: OffDay[];
  bots: BotRow[];
  switches: BotSwitch[];
  today: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [weekly, setWeekly] = useState(initialWeekly);
  const [botsWeekly, setBotsWeekly] = useState(initialBotsWeekly);
  const [sw, setSw] = useState<Record<string, { enabled: boolean; offWeekdays: number[] }>>(() =>
    Object.fromEntries(bots.map((b) => {
      const s = switches.find((x) => x.job === b.key);
      return [b.key, { enabled: s?.enabled ?? true, offWeekdays: s?.offWeekdays ?? [] }];
    })),
  );
  const [form, setForm] = useState({ day: today, dayOff: true, botsOff: false, note: '' });

  const run = (fn: () => Promise<CalendarActionState>, ok: string, undo?: () => Promise<CalendarActionState>, rollback?: () => void) =>
    start(async () => {
      const r = await fn();
      if (r?.error) {
        rollback?.();
        toast.error(ERR[r.error] ?? ERR.saveFailed);
        return;
      }
      toast.success(ok, undo ? { action: { label: 'Bekor qilish', onClick: () => run(undo, 'Qaytarildi') } } : undefined);
      router.refresh();
    });

  const saveWeekly = (nextWeekly: number[], nextBots: number[]) => {
    const prev = { weeklyOff: weekly, botsWeeklyOff: botsWeekly };
    setWeekly(nextWeekly);
    setBotsWeekly(nextBots);
    run(
      () => setWeeklyCalendarAction({ weeklyOff: nextWeekly, botsWeeklyOff: nextBots }),
      'Haftalik jadval saqlandi',
      () => setWeeklyCalendarAction(prev),
      () => {
        setWeekly(prev.weeklyOff);
        setBotsWeekly(prev.botsWeeklyOff);
      },
    );
  };

  const saveBot = (key: string, next: { enabled: boolean; offWeekdays: number[] }) => {
    const prev = sw[key];
    setSw((m) => ({ ...m, [key]: next }));
    run(
      () => setBotSwitchAction({ job: key, ...next }),
      next.enabled ? 'Bot yoqildi' : 'Bot o‘chirildi',
      () => setBotSwitchAction({ job: key, ...prev }),
      () => setSw((m) => ({ ...m, [key]: prev })),
    );
  };

  const addDay = () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.day)) return void toast.error('Sanani tanlang.');
    if (!form.dayOff && !form.botsOff) return void toast.error('Kamida bittasini belgilang: dam olish yoki botlar jim.');
    const existing = days.find((d) => d.day === form.day);
    run(
      () => setOffDayAction(form),
      `${dmy(form.day)} belgilandi`,
      () => (existing ? setOffDayAction({ day: existing.day, dayOff: existing.dayOff, botsOff: existing.botsOff, note: existing.note }) : removeOffDayAction(form.day)),
    );
    setForm((f) => ({ ...f, note: '' }));
  };

  const removeDay = (d: OffDay) =>
    run(() => removeOffDayAction(d.day), `${dmy(d.day)} olib tashlandi`, () => setOffDayAction({ day: d.day, dayOff: d.dayOff, botsOff: d.botsOff, note: d.note }));

  const upcoming = days.filter((d) => d.day >= today);
  const quietNow = (b: BotRow) => {
    const s = sw[b.key];
    const wd = new Date(`${today}T00:00:00Z`).getUTCDay();
    return !s.enabled || s.offWeekdays.includes(wd) || botsWeekly.includes(wd) || days.some((d) => d.day === today && d.botsOff);
  };
  const offCount = bots.filter((b) => !sw[b.key].enabled).length;

  return (
    <div className="flex flex-col gap-5">
      {!canEdit && (
        <p className={cn(SURFACE_INSET, 'px-4 py-3 text-sm text-au-muted')}>Bu bo‘limni faqat CEO o‘zgartiradi — siz ko‘rish rejimidasiz.</p>
      )}

      {/* Weekly */}
      <section className={cn(SURFACE_CARD, 'flex flex-col gap-4 p-5')} aria-label="Haftalik jadval">
        <div className="flex items-start gap-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-au-accent-soft text-au-accent-text">
            <CalendarOff className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="text-base font-bold text-au-ink">Haftalik dam olish kunlari</h2>
            <p className="text-xs text-au-muted">
              Belgilangan kunlarda kunlik checklist so‘ralmaydi, statistika va kunlik hisobotlarga kirmaydi.
            </p>
          </div>
        </div>
        <DayChips value={weekly} disabled={!canEdit || pending} onChange={(v) => saveWeekly(v, botsWeekly)} />

        <div className="flex items-start gap-3 border-t border-au-line pt-4">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-au-bad-soft text-au-bad">
            <BellOff className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-au-ink">Har hafta hamma botlar jim bo‘ladigan kunlar</h3>
            <p className="text-xs text-au-muted">
              Bu kunlarda rejali botlar hech kimga xabar yubormaydi. Oylik yechim, maqsad ko‘chishi kabi ishlar baribir bajariladi.
            </p>
          </div>
        </div>
        <DayChips value={botsWeekly} tone="bad" disabled={!canEdit || pending} onChange={(v) => saveWeekly(weekly, v)} />
      </section>

      {/* Dated */}
      <section className={cn(SURFACE_CARD, 'flex flex-col gap-4 p-5')} aria-label="Aniq sanalar">
        <div>
          <h2 className="text-base font-bold text-au-ink">Aniq sana (bayram, tadbir, ta’til)</h2>
          <p className="text-xs text-au-muted">Bugundan keyingi istalgan kun. Izoh xodimning checklistida ko‘rinadi.</p>
        </div>
        {canEdit && (
          <div className="grid gap-3 sm:grid-cols-[170px_1fr_auto] sm:items-end">
            <label className="flex flex-col gap-1 text-xs font-semibold text-au-muted">
              Sana
              <input
                type="date"
                min={today}
                value={form.day}
                onChange={(e) => setForm((f) => ({ ...f, day: e.target.value }))}
                className={INPUT}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs font-semibold text-au-muted">
              Izoh (ixtiyoriy)
              <input
                value={form.note}
                maxLength={200}
                placeholder="Masalan: Yangi yil bayrami"
                onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                className={INPUT}
              />
            </label>
            <button type="button" className={BTN_PRIMARY} disabled={pending} onClick={addDay}>
              Belgilash
            </button>
            <div className="flex flex-wrap gap-4 sm:col-span-3">
              <label className="flex items-center gap-2 text-sm text-au-ink">
                <Switch checked={form.dayOff} onCheckedChange={(v) => setForm((f) => ({ ...f, dayOff: v }))} />
                Dam olish kuni (checklist so‘ralmaydi)
              </label>
              <label className="flex items-center gap-2 text-sm text-au-ink">
                <Switch checked={form.botsOff} onCheckedChange={(v) => setForm((f) => ({ ...f, botsOff: v }))} />
                Hamma botlar jim
              </label>
            </div>
          </div>
        )}
        {upcoming.length === 0 ? (
          <p className="text-sm text-au-muted">Belgilangan sana yo‘q.</p>
        ) : (
          <ul className="flex flex-col divide-y divide-au-line">
            {upcoming.map((d) => (
              <li key={d.day} className="flex flex-wrap items-center gap-2 py-2.5">
                <span className="w-28 shrink-0 text-sm font-semibold tabular-nums text-au-ink">{dmy(d.day)}</span>
                <span className="w-24 shrink-0 text-xs text-au-muted">{wdOf(d.day)}</span>
                {d.dayOff && <span className={CHIP_NEUTRAL}>Dam olish</span>}
                {d.botsOff && <span className={CHIP_BAD}>Botlar jim</span>}
                <span className="min-w-0 flex-1 truncate text-sm text-au-muted">{d.note}</span>
                {canEdit && (
                  <button type="button" className={cn(BTN_SECONDARY, 'h-8 px-2.5')} disabled={pending} onClick={() => removeDay(d)} aria-label={`${dmy(d.day)} ni olib tashlash`}>
                    <Trash2 className="size-4" aria-hidden />
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Bots */}
      <section className={cn(SURFACE_CARD, 'flex flex-col gap-4 p-5')} aria-label="Botlar">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-au-info-soft text-au-info">
              <Bot className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-au-ink">Rejali bot xabarlari</h2>
              <p className="text-xs text-au-muted">
                O‘chirilgan bot xabar yubormaydi, lekin pul va ma’lumot ishlari (oylik yechim, ko‘chish) to‘xtamaydi. Kun chiplari — shu hafta kunlarida jim.
              </p>
            </div>
          </div>
          <span className={offCount ? CHIP_BAD : CHIP_OK}>{offCount ? `${offCount} ta o‘chiq` : 'Hammasi yoqiq'}</span>
        </div>
        <ul className="flex flex-col divide-y divide-au-line">
          {bots.map((b) => {
            const s = sw[b.key];
            const quiet = quietNow(b);
            return (
              <li key={b.key} className="flex flex-col gap-2 py-3 lg:flex-row lg:items-center lg:gap-4">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <Switch
                    checked={s.enabled}
                    disabled={!canEdit || pending}
                    onCheckedChange={(v) => saveBot(b.key, { ...s, enabled: v })}
                    aria-label={`${b.label} — ${s.enabled ? 'o‘chirish' : 'yoqish'}`}
                    className="mt-0.5"
                  />
                  <div className="min-w-0">
                    <p className={cn('text-sm font-semibold', s.enabled ? 'text-au-ink' : 'text-au-faint line-through')}>{b.label}</p>
                    <p className="text-xs text-au-muted">
                      {b.when} · {b.to}
                    </p>
                    <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-au-faint">
                      {quiet ? <span className={CHIP_BAD}>Bugun jim</span> : <span className={CHIP_OK}>Bugun ishlaydi</span>}
                      {b.mode === 'skip' && <span className={CHIP_NEUTRAL}>o‘chiq kunda umuman ishlamaydi</span>}
                      {b.lastRun ? (
                        <span>
                          Oxirgi: {runLabel(b.lastRun)} {b.lastOk === false ? '· xato' : b.lastQuiet ? '· jim' : ''}
                        </span>
                      ) : (
                        <span>Hali ishga tushmagan</span>
                      )}
                    </p>
                  </div>
                </div>
                <div className="pl-11 lg:pl-0">
                  <DayChips value={s.offWeekdays} tone="bad" disabled={!canEdit || pending || !s.enabled} onChange={(v) => saveBot(b.key, { ...s, offWeekdays: v })} />
                </div>
              </li>
            );
          })}
        </ul>
        <p className="flex items-center gap-1.5 text-xs text-au-faint">
          <Undo2 className="size-3.5" aria-hidden /> Har bir o‘zgarishdan keyin chiqadigan «Bekor qilish» tugmasi uni qaytaradi; hammasi jurnalga yoziladi.
        </p>
      </section>
    </div>
  );
}
