'use client';

import { useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { CHIP_OK } from '@/lib/glass';
import { cn } from '@/lib/utils';
import { DEFAULT_SNOW, readSnow, setSnow, SNOW_MODES, subscribeSnow } from '@/lib/snow';

/** Settings › Qor: off, or the flake size, per device. Winter only. */
export function SnowSettingsCard() {
  const t = useTranslations('snowSettings');
  const mode = useSyncExternalStore(subscribeSnow, readSnow, () => DEFAULT_SNOW);
  return (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {SNOW_MODES.map((m) => {
        const on = m === mode;
        return (
          <button
            key={m}
            type="button"
            aria-pressed={on}
            onClick={() => setSnow(m)}
            className={cn(
              'btn-motion flex flex-col gap-1 rounded-au-ctl border bg-au-card p-4 text-left',
              on ? 'border-au-accent ring-2 ring-au-accent' : 'border-au-line hover:shadow-au-card-hover',
            )}
          >
            <span className="flex items-center justify-between gap-2">
              <span className="text-sm font-bold text-au-ink">{t(`${m}.name`)}</span>
              {on && (
                <span className={CHIP_OK}>
                  <Check className="size-3.5" strokeWidth={2} aria-hidden />
                  {t('active')}
                </span>
              )}
            </span>
            <span className="text-xs text-au-muted">{t(`${m}.hint`)}</span>
          </button>
        );
      })}
    </div>
  );
}
