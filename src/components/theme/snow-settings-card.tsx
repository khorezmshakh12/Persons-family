'use client';

import { useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Volume2, VolumeX } from 'lucide-react';
import { CHIP_OK } from '@/lib/glass';
import { cn } from '@/lib/utils';
import { DEFAULT_SNOW, readSnow, readSnowSound, setSnow, setSnowSound, SNOW_MODES, subscribeSnow } from '@/lib/snow';

/** Settings › Qor: off, or the flake size, per device. Winter only. */
export function SnowSettingsCard() {
  const t = useTranslations('snowSettings');
  const mode = useSyncExternalStore(subscribeSnow, readSnow, () => DEFAULT_SNOW);
  const sound = useSyncExternalStore(subscribeSnow, readSnowSound, () => true);
  return (
    <div className="flex flex-col gap-3">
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
    {mode !== 'off' && (
      <button
        type="button"
        role="switch"
        aria-checked={sound}
        onClick={() => setSnowSound(!sound)}
        className="btn-motion flex items-center justify-between gap-4 rounded-au-ctl border border-au-line bg-au-card p-4 text-left hover:shadow-au-card-hover"
      >
        <span className="flex items-start gap-3">
          {sound ? <Volume2 className="mt-0.5 size-4 text-au-accent" aria-hidden /> : <VolumeX className="mt-0.5 size-4 text-au-muted" aria-hidden />}
          <span className="flex flex-col gap-1">
            <span className="text-sm font-bold text-au-ink">{t('sound.name')}</span>
            <span className="text-xs text-au-muted">{t('sound.hint')}</span>
          </span>
        </span>
        <span
          aria-hidden
          className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors', sound ? 'bg-au-accent' : 'bg-au-line')}
        >
          <span className={cn('absolute top-0.5 size-5 rounded-full bg-au-card shadow transition-[left]', sound ? 'left-[22px]' : 'left-0.5')} />
        </span>
      </button>
    )}
    </div>
  );
}
