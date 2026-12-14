import { useMemo } from 'react';
import { useTranslations } from 'next-intl';
import type { SalesData, SalesLead } from '@/lib/ops-sales';
import { tsDate } from './ops-students-meta';

// Operation HQ › Sales: labels and board rules shared by the board, the card and the modals.

export const SOURCES: Record<string, string> = {
  telegram: 'Telegram',
  insta: 'Instagram',
  ref: 'Tavsiya',
  walk: 'O‘zi keldi',
  call: 'Qo‘ng‘iroq',
  site: 'Sayt',
  other: 'Boshqa',
};
export const sourceName = (s: string) => SOURCES[s] ?? (s || 'Boshqa');
export const NEW_SOURCES = ['insta', 'ref', 'walk', 'call', 'site', 'other'] as const;

/** Group colours map onto Aurora tokens (no hex in components). */
export const GROUP_TONE: Record<string, { pill: string; dot: string }> = {
  g1: { pill: 'bg-au-accent-soft text-au-accent', dot: 'bg-au-accent' },
  g2: { pill: 'bg-au-bad-soft text-au-bad', dot: 'bg-au-bad' },
  g3: { pill: 'bg-au-ok-soft text-au-ok', dot: 'bg-au-ok' },
  g4: { pill: 'bg-au-info-soft text-au-info', dot: 'bg-au-info' },
  g5: { pill: 'bg-au-chart-3/15 text-au-chart-3', dot: 'bg-au-chart-3' },
  g6: { pill: 'bg-au-chart-4/15 text-au-chart-4', dot: 'bg-au-chart-4' },
};
export const GROUP_COLORS = Object.keys(GROUP_TONE);

export const LOST_REASONS = ['Qimmat', 'Vaqt to‘g‘ri kelmaydi', 'Uzoq', 'Boshqa markazni tanladi', 'Javob bermadi', 'Shunchaki qiziqdi', 'Boshqa'];
export const LOST_FIX: Record<string, string> = {
  Qimmat: 'Bo‘lib to‘lash yoki birinchi oyga chegirma taklif qiling; narxdan oldin natija va dasturni ko‘rsating.',
  'Vaqt to‘g‘ri kelmaydi': 'Kechki va dam olish kuni vaqtlarini qo‘shing; lid so‘ragan vaqtni izohga yozib, ochilganda qayta bog‘laning.',
  Uzoq: 'Onlayn darsni taklif qiling; qaysi hududdan kelayotganini yozib boring — yangi filial uchun ma’lumot.',
  'Boshqa markazni tanladi': 'Raqobatchi narxi va taklifini so‘rang; bepul sinov darsini birinchi qo‘ng‘iroqdayoq taklif qiling.',
  'Javob bermadi': 'Birinchi 15 daqiqada qo‘ng‘iroq qiling; 2 marta javob bermasa Telegram xabar yuboring.',
  'Shunchaki qiziqdi': 'Telegram orqali foydali material va aksiya haqida xabar yuborib turing.',
  Boshqa: 'Izohlarni o‘qib, takrorlanayotgan sababni ro‘yxatga qo‘shing.',
};

/** The board column a lead sits in: its stage, «Telegram» (bot, no stage) or the first stage. */
export const TELEGRAM_COL = 'telegram';
export function columnOf(l: SalesLead, firstStage: string | null): string {
  if (l.sectionId) return l.sectionId;
  return l.source === 'telegram' ? TELEGRAM_COL : (firstStage ?? TELEGRAM_COL);
}
export const firstOpenStage = (d: SalesData) => d.stages.find((s) => s.kind !== 'joined' && s.kind !== 'lost')?.id ?? null;

/** Speed-to-lead: not contacted 15 minutes after arriving. */
export const isWaiting = (l: SalesLead, now: number) => !l.firstContactAt && !l.studentId && !l.lostReason && now - tsDate(l.createdAt).getTime() > 15 * 60_000;
export const daysInStage = (l: SalesLead, now: number) => Math.floor((now - tsDate(l.stageAt).getTime()) / 86_400_000);

/** «Konversiya (60 kun)» as a cohort: of every lead that came in during the
 * last 60 days, how many became students. Open leads count against it — the
 * old won / (won + lost) showed 100 % with 73 leads still open (audit,
 * 2026-12-14). Stale = still open and not moved for more than 7 days. */
export function salesConversion(leads: readonly SalesLead[], now: number, days = 60) {
  const since = now - days * 86_400_000;
  const cohort = leads.filter((l) => tsDate(l.createdAt).getTime() >= since);
  const won = cohort.filter((l) => l.studentId).length;
  const lost = cohort.filter((l) => !l.studentId && l.lostReason).length;
  const open = cohort.length - won - lost;
  const stale = leads.filter((l) => !l.studentId && !l.lostReason && daysInStage(l, now) > 7).length;
  return { total: cohort.length, won, lost, open, stale, pct: cohort.length ? Math.round((won / cohort.length) * 100) : 0 };
}

export const leadErr = (e: string) =>
  e === 'invalidInput'
    ? 'Maydonlarni tekshiring (ism va telefon majburiy)'
    : e === 'forbidden'
      ? "Ruxsat yo'q"
      : e === 'reasonRequired'
        ? 'Rad etish sababini tanlang'
        : e === 'noTelegram'
          ? 'Lid Telegram botga ulanmagan'
          : e === 'sendFailed'
            ? 'Telegram’ga yuborib bo‘lmadi'
            : e === 'notFound'
              ? 'Lid topilmadi'
              : "Saqlab bo'lmadi";

/** Lid xohlagan dars kunlari (crm_leads.pref_days). */
export const PREF_DAYS: Record<string, string> = { odd: 'Du·Chor·Ju', even: 'Se·Pa·Sha', daily: 'Har kuni', weekend: 'Dam olish kuni' };
export const LEVELS = ['Beginner', 'Elementary', 'Pre-Intermediate', 'Intermediate', 'Upper-Intermediate', 'Advanced', 'Bilmayman'];
/** A lead still waiting for a group: not a student, not lost, not in a closed stage. */
export const isOpenLead = (l: SalesLead, d: SalesData) => {
  if (l.studentId || l.lostReason) return false;
  const kind = d.stages.find((s) => s.id === l.sectionId)?.kind;
  return kind !== 'joined' && kind !== 'lost';
};

const SOURCE_KEYS = ['telegram', 'insta', 'ref', 'walk', 'call', 'site', 'other'];
const LEAD_ERR_KEYS = ['invalidInput', 'forbidden', 'reasonRequired', 'noTelegram', 'sendFailed', 'notFound'];

/** Sales labels in the UI language. LOST_REASONS / PREF_DAYS keys stay the stored values. */
export function useSalesMeta() {
  const t = useTranslations('ops');
  return useMemo(() => {
    const SOURCES_T = Object.fromEntries(SOURCE_KEYS.map((k) => [k, t(`src.${k}`)])) as Record<string, string>;
    const sourceName = (s: string) => SOURCES_T[s] ?? (s || t('src.other'));
    const lostIdx = (v: string) => LOST_REASONS.indexOf(v);
    const lostLabel = (v: string) => (lostIdx(v) >= 0 ? t(`lost.l${lostIdx(v)}`) : v);
    const lostFix = (v: string) => t(`lostFix.l${lostIdx(v) >= 0 ? lostIdx(v) : LOST_REASONS.length - 1}`);
    const leadErr = (e: string) => (LEAD_ERR_KEYS.includes(e) ? t(`leadErr.${e}`) : t('leadErr.other'));
    const PREF_DAYS_T = Object.fromEntries(Object.keys(PREF_DAYS).map((k) => [k, t(`days.${k}`)])) as Record<string, string>;
    const levelLabel = (v: string) => (v === 'Bilmayman' ? t('level.dunno') : v);
    return { SOURCES: SOURCES_T, sourceName, lostLabel, lostFix, leadErr, PREF_DAYS: PREF_DAYS_T, levelLabel };
  }, [t]);
}
