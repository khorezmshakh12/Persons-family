'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { HeartPulse, Lock } from 'lucide-react';
import { toast } from 'sonner';
import { submitPulseAction } from '@/lib/actions/pulse';
import { BTN_PRIMARY, CARD_TITLE, INPUT, SURFACE_CARD } from '@/lib/glass';
import { PULSE_MIN_RESPONSES, PULSE_QUESTIONS, type PulseMonth, type PulseQuestion } from '@/lib/pulse';
import { cn } from '@/lib/utils';

/** Dashboard card: this month's anonymous survey, until it is answered. */
export function PulseCard() {
  const t = useTranslations('pulse');
  const [scores, setScores] = useState<Partial<Record<PulseQuestion, number>>>({});
  const [comment, setComment] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, start] = useTransition();
  const ready = PULSE_QUESTIONS.every((q) => scores[q]);

  const submit = () =>
    start(async () => {
      const res = await submitPulseAction({ q1: scores.q1!, q2: scores.q2!, q3: scores.q3!, q4: scores.q4!, comment });
      if (res.error && res.error !== 'already') return void toast.error(t('fail'));
      setSent(true);
      toast.success(t('thanks'));
    });

  if (sent) return null;
  return (
    <section className={cn(SURFACE_CARD, 'flex flex-col gap-3 p-5')}>
      <h2 className={cn(CARD_TITLE, 'flex items-center gap-2')}>
        <HeartPulse className="size-4 text-au-accent-text" aria-hidden />
        {t('title')}
      </h2>
      <p className="flex items-start gap-1.5 text-xs text-au-muted">
        <Lock className="mt-0.5 size-3 shrink-0" aria-hidden />
        {t('anon')}
      </p>
      {PULSE_QUESTIONS.map((q) => (
        <div key={q} className="flex flex-col gap-1.5">
          <span className="text-sm text-au-ink">{t(q)}</span>
          <div role="radiogroup" aria-label={t(q)} className="flex gap-1">
            {[1, 2, 3, 4, 5].map((n) => (
              <button
                key={n}
                type="button"
                role="radio"
                aria-checked={scores[q] === n}
                onClick={() => setScores({ ...scores, [q]: n })}
                className={cn(
                  'h-8 flex-1 rounded-au-ctl border text-sm font-semibold tabular-nums transition-colors',
                  scores[q] === n ? 'border-au-accent bg-au-accent-soft text-au-accent-text' : 'border-au-line text-au-muted hover:text-au-ink',
                )}
              >
                {n}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="flex justify-between text-[11px] text-au-muted">
        <span>1 — {t('low')}</span>
        <span>5 — {t('high')}</span>
      </div>
      <textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        maxLength={1000}
        rows={2}
        placeholder={t('commentPh')}
        aria-label={t('commentPh')}
        className={cn(INPUT, 'resize-y py-2 text-sm')}
      />
      <p className="text-[11px] text-au-muted">{t('final')}</p>
      <button type="button" className={cn(BTN_PRIMARY, 'self-end')} disabled={!ready || busy} onClick={submit}>
        {busy ? t('sending') : t('send')}
      </button>
    </section>
  );
}

/** HR › So'rovnoma: monthly averages and comments; hidden below the minimum. */
export function PulseResults({ months, staffCount }: { months: PulseMonth[]; staffCount: number }) {
  const t = useTranslations('pulse');
  if (months.length === 0) return <p className={cn(SURFACE_CARD, 'p-5 text-sm text-au-muted')}>{t('noData')}</p>;
  return (
    <div className="flex flex-col gap-4">
      {months.map((m) => (
        <section key={m.month} className={cn(SURFACE_CARD, 'flex flex-col gap-3 p-5')}>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className={CARD_TITLE}>{m.month}</h2>
            <span className="text-xs text-au-muted">{t('answered', { n: m.count, total: staffCount })}</span>
          </div>
          {m.avg === null ? (
            <p className="text-sm text-au-muted">{t('tooFew', { min: PULSE_MIN_RESPONSES })}</p>
          ) : (
            <>
              <div className="text-sm">
                {t('overall')}: <b className="text-lg tabular-nums">{m.overall}</b> <span className="text-au-muted">/ 5</span>
              </div>
              <ul className="flex flex-col gap-2">
                {PULSE_QUESTIONS.map((q) => (
                  <li key={q} className="flex flex-col gap-1">
                    <div className="flex justify-between gap-3 text-sm">
                      <span className="text-au-ink">{t(q)}</span>
                      <b className="tabular-nums">{m.avg![q]}</b>
                    </div>
                    <div className="h-2 overflow-hidden rounded-full bg-au-card-2">
                      <div className="h-full rounded-full bg-au-accent" style={{ width: `${(m.avg![q] / 5) * 100}%` }} />
                    </div>
                  </li>
                ))}
              </ul>
              {m.comments.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-semibold text-au-muted">{t('comments')}</span>
                  {m.comments.map((c, i) => (
                    <p key={i} className="rounded-au-ctl border border-au-line px-3 py-2 text-sm whitespace-pre-wrap text-au-ink">
                      {c}
                    </p>
                  ))}
                </div>
              )}
            </>
          )}
        </section>
      ))}
    </div>
  );
}
