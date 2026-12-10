'use client';

import { useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { KeyRound, ShieldCheck, Trash2 } from 'lucide-react';
import { useRouter } from '@/i18n/navigation';
import { cn } from '@/lib/utils';
import { CHIP_BAD, CHIP_OK, INPUT } from '@/lib/glass';
import { clearAgenixKeyAction, saveAgenixSettingsAction, type AgenixAdmin } from '@/lib/actions/agenix';

const CUSTOM = '__custom';

const BTN =
  'inline-flex items-center justify-center gap-1.5 rounded-au-ctl px-3.5 h-9 text-sm font-semibold transition active:scale-[.97] disabled:opacity-50 disabled:pointer-events-none';

/** Settings › AI va API, CEO only: the company AI key behind Agenix. */
export function AgenixSettingsCard({ data }: { data: AgenixAdmin }) {
  const t = useTranslations('agenix.settings');
  const router = useRouter();
  const [busy, start] = useTransition();
  const [key, setKey] = useState('');
  const known = (data.models as readonly string[]).includes(data.model);
  const [pick, setPick] = useState<string>(known ? data.model : CUSTOM);
  const [custom, setCustom] = useState(known ? '' : data.model);
  const [baseUrl, setBaseUrl] = useState(data.baseUrl ?? '');
  const [limit, setLimit] = useState(String(data.dailyLimit));
  const model = pick === CUSTOM ? custom.trim() : pick;

  const save = () =>
    start(async () => {
      const id = toast.loading(t('testing'));
      const r = await saveAgenixSettingsAction({ key: key.trim() || undefined, baseUrl, model, dailyLimit: Number(limit) || 0 });
      toast.dismiss(id);
      if (r.error) return void toast.error(t(`err.${r.error}`, { detail: r.detail || '?' }));
      setKey('');
      toast.success(t('saved'));
      router.refresh();
    });
  const clear = () =>
    start(async () => {
      const r = await clearAgenixKeyAction();
      if (r.error) return void toast.error(t(`err.${r.error}`));
      toast.success(t('cleared'));
      router.refresh();
    });

  return (
    <div className="ms-rise flex flex-col gap-5 rounded-au-card border border-au-line bg-au-card p-6 text-au-ink shadow-au-card">
      <div className="flex items-center gap-4">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-black shadow-au-card">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/staff/agenix/icon.png" alt="" className="size-8" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-xl font-bold tracking-tight text-au-ink">{t('title')}</h2>
          <p className="text-sm text-au-muted">{t('subtitle')}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="text-au-muted">{t('keyStatus')}</span>
        {data.readable ? (
          <span className={CHIP_OK}>{t('keySet', { hint: data.hint ?? '' })}</span>
        ) : (
          <span className={CHIP_BAD}>{data.sealed ? t('keyUnreadable') : t('keyMissing')}</span>
        )}
        {data.readable && (
          <span className="text-xs text-au-muted">
            {t('provider')} <span className="font-mono">{data.baseUrl ?? t('providerAnthropic')}</span>
          </span>
        )}
        {data.sealed && (
          <button type="button" disabled={busy} onClick={clear} className={cn(BTN, 'h-8 px-2.5 text-au-bad hover:bg-au-bad-soft')}>
            <Trash2 className="size-4" aria-hidden />
            {t('clear')}
          </button>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-[1fr_auto_auto] sm:items-start">
        <label className="flex min-w-0 flex-col gap-1.5">
          <span className="text-xs font-semibold text-au-muted">{data.readable ? t('replaceKey') : t('key')}</span>
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            value={key}
            onChange={(e) => setKey(e.target.value)}
            placeholder="API key"
            className={cn(INPUT, 'font-mono')}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-au-muted">{t('model')}</span>
          <select value={pick} onChange={(e) => setPick(e.target.value)} className={INPUT}>
            {data.models.map((m) => (
              <option key={m} value={m}>
                {t(`models.${m}`)}
              </option>
            ))}
            <option value={CUSTOM}>{t('customModel')}</option>
          </select>
          {pick === CUSTOM && (
            <input
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              spellCheck={false}
              placeholder={t('customModelPh')}
              className={cn(INPUT, 'font-mono')}
            />
          )}
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-au-muted">{t('limit')}</span>
          <input type="number" min={0} max={1000} value={limit} onChange={(e) => setLimit(e.target.value)} className={cn(INPUT, 'w-28')} />
        </label>
      </div>
      <label className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold text-au-muted">{t('baseUrl')}</span>
        <input
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          value={baseUrl}
          onChange={(e) => setBaseUrl(e.target.value)}
          placeholder="https://api.anthropic.com"
          className={cn(INPUT, 'font-mono')}
        />
        <span className="text-xs text-au-muted">{t('baseUrlHint')}</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={busy || !model} onClick={save} className={cn(BTN, 'bg-au-accent text-white hover:opacity-90')}>
          <KeyRound className="size-4" aria-hidden />
          {t('save')}
        </button>
        <p className="flex items-start gap-2 text-xs text-au-muted">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-au-ok" aria-hidden />
          {t('safety')}
        </p>
      </div>

      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-bold text-au-ink">{t('usageTitle')}</h3>
        {data.usage.length === 0 ? (
          <p className="text-sm text-au-muted">{t('usageEmpty')}</p>
        ) : (
          <div className="flex flex-col divide-y divide-au-line rounded-au-ctl border border-au-line text-sm">
            <div className="grid grid-cols-[1fr_4.5rem_4.5rem_6rem] gap-2 px-3 py-1.5 text-xs font-semibold text-au-muted">
              <span>{t('who')}</span>
              <span className="text-end">{t('today')}</span>
              <span className="text-end">{t('month')}</span>
              <span className="text-end">{t('tokens')}</span>
            </div>
            {data.usage.map((u) => (
              <div key={u.name} className="grid grid-cols-[1fr_4.5rem_4.5rem_6rem] gap-2 px-3 py-1.5 tabular-nums">
                <span className="truncate font-semibold">{u.name}</span>
                <span className="text-end">{u.today}</span>
                <span className="text-end">{u.month}</span>
                <span className="text-end text-au-muted">{Math.round(u.tokens / 1000).toLocaleString('ru-RU')}k</span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
