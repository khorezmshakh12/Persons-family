/** Every scheduled bot (Cloud Scheduler → /api/cron/*) the CEO can switch
 * off in Platforma › Bot va dam olish kunlari. Client-safe.
 *
 * `key` is the withCronLog job name, plus `:<kind>` for crm-reports.
 * `mode` says what an "off" day means for the run:
 *   - 'mute' — the run still does its data work (charges, goal rollover,
 *     recurring tasks, stamps) but sends no Telegram message, so nothing
 *     piles up and floods the next day;
 *   - 'skip' — the run does nothing at all that day (penalties).
 * A job missing here is treated as 'mute' (tests/bot-jobs.test.ts makes
 * sure every cron route is listed). */
export type BotJob = { key: string; label: string; when: string; to: string; mode: 'mute' | 'skip' };

export const BOT_JOBS: readonly BotJob[] = [
  { key: 'checklist-report', label: 'Kunlik checklist hisoboti', when: 'har kuni 00:05 (kechagi kun)', to: 'Guruh, CEO', mode: 'mute' },
  { key: 'goals-rollover', label: 'Maqsadlar ko‘chishi + kechagi xulosa', when: 'har kuni 00:10', to: 'CEO (ko‘chish baribir bo‘ladi)', mode: 'mute' },
  { key: 'goals-report', label: 'Maqsadlar kunlik hisoboti', when: 'har kuni 21:00', to: 'Har bir xodim', mode: 'mute' },
  { key: 'goals-reminders', label: 'Maqsad muddati eslatmasi', when: 'har 15 daqiqada', to: 'Xodim', mode: 'mute' },
  { key: 'task-deadline-reminders', label: 'Vazifa muddati eslatmasi', when: 'har 15 daqiqada', to: 'Xodim (takrorlanuvchi vazifa baribir yaratiladi)', mode: 'mute' },
  { key: 'task-overdue-penalties', label: 'Muddati o‘tgan vazifa jarimasi', when: 'muntazam', to: 'Xodim (o‘chiq kunda jarima yozilmaydi)', mode: 'skip' },
  { key: 'weekly-task-report', label: 'Haftalik vazifa hisoboti', when: 'dushanba 06:00', to: 'Xodimlar, CEO', mode: 'mute' },
  { key: 'kpi-reminders', label: 'KPI reja eslatmalari', when: 'har kuni 10:00', to: 'Xodimlar, CEO', mode: 'mute' },
  { key: 'hr-reminders', label: 'HR eslatmalari (roadmap, ta’til, tug‘ilgan kun, 1:1)', when: 'har kuni 09:00', to: 'Xodimlar, CEO', mode: 'mute' },
  { key: 'lesson-plan-check', label: 'Dars rejasi tekshiruvi', when: 'har kuni 00:00', to: 'Ustozlar, rahbarlar', mode: 'mute' },
  { key: 'ops-morning', label: 'Operation HQ ertalabki xulosa', when: 'har kuni ertalab', to: 'Rahbarlar', mode: 'mute' },
  { key: 'crm-billing', label: 'Ota-onaga to‘lov eslatmasi (oldin / to‘lov kuni)', when: 'har kuni 09:00', to: 'Ota-onalar (oylik yechim baribir yoziladi)', mode: 'mute' },
  { key: 'crm-sales', label: 'Sinov darsi eslatmasi (lidlarga)', when: 'har kuni 10:00', to: 'Lidlar', mode: 'mute' },
  { key: 'crm-reports:due', label: 'To‘lovi yaqinlashganlar ro‘yxati', when: 'har kuni 09:00', to: 'Office Manager', mode: 'mute' },
  { key: 'crm-reports:overdue', label: 'Kechikkan to‘lovlar', when: 'har kuni 21:00', to: 'CEO, COO', mode: 'mute' },
  { key: 'crm-reports:daily', label: 'Kunlik moliyaviy hisobot', when: 'har kuni 22:00', to: 'CEO, COO, Office Manager', mode: 'mute' },
  { key: 'crm-reports:sales', label: 'Haftalik sotuv hisoboti', when: 'dushanba 09:30', to: 'CEO, COO', mode: 'mute' },
  { key: 'ai-triage', label: 'Jev (AI) triaj', when: 'har soatda', to: '—', mode: 'mute' },
  { key: 'generate-monthly-lessons', label: 'Keyingi oy dars slotlari', when: 'oy oxirida', to: '—', mode: 'mute' },
] as const;

export const BOT_JOB_KEYS = new Set(BOT_JOBS.map((j) => j.key));

export function botJobMode(key: string): 'mute' | 'skip' {
  return BOT_JOBS.find((j) => j.key === key)?.mode ?? 'mute';
}

export const WEEKDAYS_UZ_SHORT = ['Ya', 'Du', 'Se', 'Ch', 'Pa', 'Ju', 'Sh'] as const;
