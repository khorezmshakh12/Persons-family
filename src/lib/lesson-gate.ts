// Kunlik checklist "dars kuni" qoidasi — DB'siz, sof funksiyalar (test qilinadi).
// Bitta qoida hamma joyda: Mening checklistim, dashboard, Jamoa statistikasi,
// Progress taxtasi va kechagi Telegram hisoboti.

// Ustoz rollari — ularning KUNLIK checklisti o'sha kuni dars bo'lsagina
// talab qilinadi. Haftalik/oylik cadence bunga bog'liq emas.
export const TEACHER_ROLES = ['teacher', 'head_teacher', 'assistant'] as const;

export function isTeacherRole(role: string | null | undefined): boolean {
  return !!role && (TEACHER_ROLES as readonly string[]).includes(role);
}

// Guruhlar odd/even haftalik rotatsiyada uchrashadi (lesson-generation.ts bilan
// bir xil): Du/Chor/Juma = 'odd', Se/Pay/Shan = 'even', Yakshanba = dars yo'q.
// dayKey allaqachon Toshkent kalendar sanasi, shuning uchun getUTCDay xavfsiz.
export function weekdayParity(dayKey: string): 'odd' | 'even' | null {
  const dow = new Date(`${dayKey}T00:00:00Z`).getUTCDay();
  if (dow === 0) return null; // Yakshanba — hech kimda dars yo'q
  return dow % 2 === 1 ? 'odd' : 'even';
}

/**
 * Shu rol egasidan shu kuni kunlik checklist talab qilinadimi (dam olish
 * kunlari bu yerda emas — work calendar alohida tekshiradi).
 *
 * `parities` — u ustoz yoki assistent bo'lgan guruhlarning kunlari
 * (groups.teacher_id / assigned_ta_id).
 *
 * Assistent hech bir guruhga biriktirilmagan bo'lsa (Lesson plans'da guruhga
 * "assistent" qilib tanlanmagan) uning dars kunlarini bilib bo'lmaydi — u
 * har ish kuni markazda, shuning uchun kunlik checklist har ish kuni so'raladi.
 * Aks holda u hech qachon hisobga kirmay, statistikada "dars yo'q" bo'lib
 * qolardi (2026-12-15: HR assistentlarga checklist qo'shdi, statistikada
 * faqat guruhga biriktirilgan 2 tasi ko'rindi).
 */
export function dailyRequiredFor(
  role: string | null | undefined,
  parities: ReadonlySet<string> | undefined,
  dayKey: string,
): boolean {
  if (!isTeacherRole(role)) return true;
  const p = weekdayParity(dayKey);
  if (!p) return false;
  if (role === 'assistant' && (!parities || parities.size === 0)) return true;
  return !!parities?.has(p);
}

/** user id → u dars beradigan/yordam beradigan guruhlarning kunlari. */
export function paritiesByUser(
  groups: readonly { teacher_id: string | null; assigned_ta_id: string | null; schedule_type: string | null }[],
): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const g of groups) {
    if (!g.schedule_type) continue;
    for (const id of [g.teacher_id, g.assigned_ta_id]) {
      if (!id) continue;
      if (!out.has(id)) out.set(id, new Set());
      out.get(id)!.add(g.schedule_type);
    }
  }
  return out;
}
