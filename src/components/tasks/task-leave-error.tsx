'use client';

import { useLocale, useTranslations } from 'next-intl';
import { dayAfter, fmtDayLongFor, fmtLeaveRangeFor } from '@/lib/hr-leave';
import type { TaskActionState } from '@/lib/actions/tasks';

/** The task form's error line. For 'assigneeOnLeave' it names the person and
 * their leave: «Ali Valiyev 16–20 dek ta'tilda — muddatni 21-dekabrdan keyin
 * qo'ying». */
export function TaskFormError({ state }: { state: TaskActionState }) {
  const t = useTranslations('tasks');
  const locale = useLocale();
  if (!state?.error) return null;
  const l = state.leave;
  const text =
    state.error === 'assigneeOnLeave' && l
      ? t(l.now ? 'errors.assigneeOnLeaveNow' : 'errors.assigneeOnLeave', {
          name: l.name,
          range: fmtLeaveRangeFor(locale, l.from, l.to),
          after: fmtDayLongFor(locale, dayAfter(l.to)),
        })
      : t(`errors.${state.error}`);
  return (
    <p className="text-destructive text-sm" role="alert">
      {text}
    </p>
  );
}
