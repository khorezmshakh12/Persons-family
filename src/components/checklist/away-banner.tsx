'use client';

import { TreePalm } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { SURFACE_CARD } from '@/lib/glass';
import { fmtLeaveDots } from '@/lib/hr-leave';
import { cn } from '@/lib/utils';
import type { AwayInfo } from './checklist-page';

const KINDS = ['vacation', 'sick', 'day_off'] as const;

/** «Siz ta'tildasiz (16.12 – 20.12). Checklist, vazifalar va hisobotlar talab
 * qilinmaydi.» — shown instead of the daily list on approved leave days. */
export function AwayBanner({ away, compact = false }: { away: AwayInfo; compact?: boolean }) {
  const t = useTranslations('cl.away');
  const kind = (KINDS as readonly string[]).includes(away.kind) ? away.kind : 'vacation';
  const title = t(`title.${kind}`, { r: fmtLeaveDots(away.from, away.to) });
  if (compact) {
    return (
      <p className="flex items-start gap-2 text-sm text-au-muted">
        <TreePalm className="mt-0.5 size-4 shrink-0 text-au-accent-text" aria-hidden />
        <span>
          <span className="font-semibold text-au-ink">{title}</span>
          <span className="mt-0.5 block text-xs text-au-faint">{t('sub')}</span>
        </span>
      </p>
    );
  }
  return (
    <div className={cn(SURFACE_CARD, 'flex flex-col items-center gap-1.5 p-6 text-center')} role="status">
      <span className="grid size-9 place-items-center rounded-full bg-au-accent-soft text-au-accent-text">
        <TreePalm className="size-4" aria-hidden />
      </span>
      <p className="text-sm font-semibold text-au-ink">{title}</p>
      <p className="text-xs text-au-muted">{t('sub')}</p>
    </div>
  );
}
