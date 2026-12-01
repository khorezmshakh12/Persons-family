import { useTranslations } from 'next-intl';
import { MessageSquareText, NotebookPen } from 'lucide-react';
import { SURFACE_CARD } from '@/lib/glass';
import { cn } from '@/lib/utils';
import type { ChecklistFeedback } from '@/lib/checklist-feedback';
import { NoteForm, NoteList } from '@/components/checklist/team-checklist-table';

const fmtDay = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}`;

/** «Mening checklistim»: notes CEO / COO / HR left on your checklist over
 * the last week. Read-only — no replies (owner, 2026-11-13). Whoever may
 * write feedback (HR, CEO, COO) can also keep notes on their own checklist
 * as reminders (owner, 2026-12-01). */
export function MyFeedback({
  items,
  userId,
  today,
  canNote = false,
}: {
  items: ChecklistFeedback[];
  userId: string;
  today: string;
  canNote?: boolean;
}) {
  const tc = useTranslations('cl');
  const mine = items.filter((f) => f.authorId === userId);
  const others = items.filter((f) => f.authorId !== userId);
  return (
    <>
      {canNote && (
        <section className={cn(SURFACE_CARD, 'flex flex-col gap-3 p-5')}>
          <h2 className="flex items-center gap-2 text-base font-bold text-au-ink">
            <NotebookPen className="size-4 text-au-accent-text" aria-hidden />
            {tc('myNotes')}
            <span className="text-xs font-medium text-au-muted">{tc('last7')}</span>
          </h2>
          {mine.length > 0 && <NoteList notes={mine} viewerId={userId} />}
          <NoteForm userId={userId} day={today} templateId={null} placeholder={tc('myNotePh')} />
        </section>
      )}
      {others.length > 0 && (
        <section className={cn(SURFACE_CARD, 'flex flex-col gap-3 p-5')}>
          <h2 className="flex items-center gap-2 text-base font-bold text-au-ink">
            <MessageSquareText className="size-4 text-au-accent-text" aria-hidden />
            {tc('feedback')}
            <span className="text-xs font-medium text-au-muted">{tc('last7')}</span>
          </h2>
          <ul className="flex flex-col gap-2">
            {others.map((f) => (
              <li key={f.id} className="rounded-au-ctl border border-au-line px-3 py-2">
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-au-muted">
                  <span className="font-semibold text-au-ink">{f.authorName}</span>
                  <span>{fmtDay(f.day)}</span>
                  <span className="rounded-full bg-au-card-2 px-2 py-0.5">{f.itemTitle ? tc('item', { t: f.itemTitle }) : tc('wholeDay')}</span>
                </div>
                <p className="mt-1 text-sm whitespace-pre-wrap text-au-ink">{f.body}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
