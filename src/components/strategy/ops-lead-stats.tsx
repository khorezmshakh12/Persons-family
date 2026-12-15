'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import type { LeadStatsData } from '@/lib/ops-lead-stats';
import { LEAD_PERIODS, percent, splitMinutes, type LeadPeriodKey } from '@/lib/ops-lead-periods';
import { dmy } from './ops-students-meta';
import { useSalesMeta } from './ops-sales-meta';

const PERIOD_LABEL: Record<LeadPeriodKey, string> = {
  week: 'pWeek',
  month: 'pMonth',
  d30: 'p30',
  d90: 'p90',
};
const KEY = 'persons-ops-lead-period';
const WAIT_SHOWN = 6;

/** Statistika › Lidlar (owner, 2026-12-15): who is waiting, how fast we reply,
 * the funnel, sources, lost reasons and owners for one period. */
export function OpsLeadStats({
  data,
  onOpenLead,
}: {
  data: LeadStatsData;
  onOpenLead?: (id: string) => void;
}) {
  const t = useTranslations('ops.leadStats');
  const { sourceName, lostLabel } = useSalesMeta();
  const [period, setPeriod] = useState<LeadPeriodKey>('month');
  const [allWaiting, setAllWaiting] = useState(false);
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    try {
      const v = localStorage.getItem(KEY) as LeadPeriodKey | null;
      if (v && LEAD_PERIODS.includes(v)) setPeriod(v);
    } catch {}
  }, []);
  const pick = (k: LeadPeriodKey) => {
    setPeriod(k);
    try {
      localStorage.setItem(KEY, k);
    } catch {}
  };

  const p = data.periods[period];
  const f = p.funnel;
  const sp = p.speed;
  const fmt = (min: number | null) => {
    if (min == null) return '—';
    const { d, h, m } = splitMinutes(min);
    if (d) return t('dayHour', { d, h });
    if (h) return m ? t('hourMin', { h, m }) : t('hour', { h });
    return t('min', { n: m });
  };
  const steps = [
    { k: 'sNew', n: f.leads, prev: null as number | null, tone: 'bg-au-info' },
    { k: 'sContacted', n: f.contacted, prev: f.leads, tone: 'bg-au-accent' },
    { k: 'sTrial', n: f.trial, prev: f.contacted, tone: 'bg-au-accent' },
    // Step % from the trial step counts only those who joined after a trial.
    { k: 'sJoined', n: f.joined, prev: f.trial, stepN: f.joinedTrial, tone: 'bg-au-ok' },
  ];
  const lostMax = Math.max(1, ...p.lost.map((r) => r.n));
  const waiting = allWaiting ? data.waiting : data.waiting.slice(0, WAIT_SHOWN);
  const ago = (h: number) =>
    h >= 48 ? t('daysAgo', { d: Math.floor(h / 24) }) : t('hoursAgo', { n: h });

  return (
    <div className="sx-grid !pt-0">
      <div className="sx-card s12 !pb-3">
        <div className="sx-h !mb-0">
          <h3>{t('title')}</h3>
          <small className="tabular-nums">
            {p.from === p.to ? dmy(p.from) : `${dmy(p.from)} – ${dmy(p.to)}`}
          </small>
          <span className="sp" />
          <div className="sx-seg" role="group" aria-label={t('periodAria')}>
            {LEAD_PERIODS.map((k) => (
              <button
                key={k}
                className={cn(period === k && 'on')}
                aria-pressed={period === k}
                onClick={() => pick(k)}
              >
                {t(PERIOD_LABEL[k])}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Hozir javob kutayotgan lidlar — not tied to the period. */}
      <div className={cn('sx-card s12', data.waitingTotal > 0 && 'border-au-bad/40')}>
        <div className="sx-h">
          {data.waitingTotal > 0 && (
            <AlertTriangle className="text-au-bad size-4 self-center" aria-hidden />
          )}
          <h3>{t('waiting')}</h3>
          <small>{t('waitingSub', { n: data.waitingTotal })}</small>
          {data.waiting24 > 0 && (
            <span className="sx-pl bad">{t('over24', { n: data.waiting24 })}</span>
          )}
        </div>
        {data.waitingTotal === 0 ? (
          <div className="sx-empty">{t('noWaiting')}</div>
        ) : (
          <>
            <ul className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
              {waiting.map((l) => (
                <li key={l.id}>
                  <button
                    className="border-au-line hover:bg-au-card-2 flex w-full min-w-0 items-center gap-2.5 rounded-xl border px-3 py-2 text-left disabled:cursor-default"
                    disabled={!onOpenLead}
                    onClick={() => onOpenLead?.(l.id)}
                  >
                    <span className="min-w-0 flex-1">
                      <b className="text-au-ink block truncate text-[13px]">
                        {l.name || l.phone || '—'}
                      </b>
                      <span className="text-au-muted block truncate text-xs">
                        {sourceName(l.source)}
                        {l.name && l.phone ? ` · ${l.phone}` : ''}
                      </span>
                    </span>
                    <span
                      className={cn('sx-pl shrink-0 tabular-nums', l.hours >= 24 ? 'bad' : 'warn')}
                    >
                      {ago(l.hours)}
                    </span>
                    {onOpenLead && (
                      <ChevronRight className="text-au-faint size-4 shrink-0" aria-hidden />
                    )}
                  </button>
                </li>
              ))}
            </ul>
            <div className="text-au-muted mt-2 flex flex-wrap items-center gap-2 text-xs">
              {data.waiting.length > WAIT_SHOWN && (
                <button
                  className="sx-btn sm"
                  onClick={() => setAllWaiting((x) => !x)}
                  aria-expanded={allWaiting}
                >
                  {allWaiting ? t('less') : t('showAll', { n: data.waiting.length })}
                </button>
              )}
              {data.waitingTotal > data.waiting.length && (
                <span>{t('moreWaiting', { n: data.waitingTotal - data.waiting.length })}</span>
              )}
            </div>
          </>
        )}
      </div>

      {/* Tezlik va natija */}
      <div className="sx-card sx-stat s4">
        <div className="l">{t('median')}</div>
        <div className="v">{fmt(sp.medianMin)}</div>
        <div className="d">{sp.measured ? t('medianHint', { n: sp.measured }) : t('noSpeed')}</div>
      </div>
      <div className="sx-card sx-stat s4">
        <div className="l">{t('within1h')}</div>
        <div
          className={cn(
            'v',
            sp.due1h > 0 &&
              (sp.within1hPct >= 80 ? 'text-au-ok' : sp.within1hPct < 50 ? 'text-au-bad' : ''),
          )}
        >
          {sp.due1h ? `${sp.within1hPct}%` : '—'}
        </div>
        <div className="d">
          {sp.due1h ? t('within1hHint', { a: sp.within1h, b: sp.due1h }) : t('noSpeed')}
        </div>
      </div>
      <div className="sx-card sx-stat dark s4">
        <div className="l">{t('overall')}</div>
        <div className="v">{percent(f.joined, f.leads)}%</div>
        <div className="d">
          {t('overallHint', {
            joined: f.joined,
            leads: f.leads,
            lost: f.lost,
            open: Math.max(0, f.leads - f.joined - f.lost),
          })}
        </div>
      </div>

      {/* Voronka */}
      <div className="sx-card s6">
        <div className="sx-h">
          <h3>{t('funnel')}</h3>
          <small>{t('funnelSub')}</small>
        </div>
        {f.leads === 0 ? (
          <div className="sx-empty">{t('empty')}</div>
        ) : (
          <div className="flex flex-col gap-3">
            {steps.map((s) => (
              <div key={s.k}>
                <div className="flex items-baseline gap-2 text-[13px]">
                  <span className="text-au-ink min-w-0 flex-1 truncate">{t(s.k)}</span>
                  <b className="text-au-ink tabular-nums">{s.n}</b>
                  <span className="text-au-muted w-[86px] text-right text-xs tabular-nums">
                    {s.prev == null
                      ? '100%'
                      : t('fromPrev', { pct: percent(s.stepN ?? s.n, s.prev) })}
                  </span>
                </div>
                <span className="sx-hb mt-1.5 block">
                  <i className={s.tone} style={{ width: `${percent(s.n, f.leads)}%` }} />
                </span>
              </div>
            ))}
          </div>
        )}
        {f.joined > f.joinedTrial && (
          <div className="text-au-muted mt-3 text-xs">
            {t('joinedNoTrial', { n: f.joined - f.joinedTrial })}
          </div>
        )}
      </div>

      {/* Manbalar */}
      <div className="sx-card s6">
        <div className="sx-h">
          <h3>{t('sources')}</h3>
          <small>{t('sourcesSub')}</small>
        </div>
        {p.sources.length === 0 ? (
          <div className="sx-empty">{t('empty')}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="sx-tbl lt min-w-[320px]">
              <thead>
                <tr>
                  <th>{t('colSource')}</th>
                  <th className="text-right">{t('colLeads')}</th>
                  <th className="text-right">{t('colTrial')}</th>
                  <th className="text-right">{t('colJoined')}</th>
                  <th className="text-right">{t('colConv')}</th>
                </tr>
              </thead>
              <tbody>
                {p.sources.map((s) => {
                  const c = percent(s.joined, s.leads);
                  return (
                    <tr key={s.source}>
                      <td className="text-au-ink">{sourceName(s.source)}</td>
                      <td className="text-right tabular-nums">{s.leads}</td>
                      <td className="text-right tabular-nums">{s.trial}</td>
                      <td className="text-right tabular-nums">{s.joined}</td>
                      <td className="text-right">
                        <span className={cn('sx-pl', c >= 20 ? 'ok' : 'mute')}>{c}%</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Rad etish sabablari */}
      <div className="sx-card s5">
        <div className="sx-h">
          <h3>{t('lost')}</h3>
          <small>{t('lostSub', { n: f.lost })}</small>
        </div>
        {p.lost.length === 0 ? (
          <div className="sx-empty">{t('noLost')}</div>
        ) : (
          <div className="flex flex-col gap-2.5">
            {p.lost.map((r) => (
              <div
                key={r.reason || '-'}
                className="grid grid-cols-[minmax(0,150px)_1fr_auto] items-center gap-2.5 text-[13px]"
              >
                <span
                  className="text-au-ink truncate"
                  title={r.reason ? lostLabel(r.reason) : t('noReason')}
                >
                  {r.reason ? lostLabel(r.reason) : t('noReason')}
                </span>
                <span className="sx-hb">
                  <i
                    className={r.n >= 3 ? 'bg-au-bad' : 'bg-au-faint'}
                    style={{ width: `${(r.n / lostMax) * 100}%` }}
                  />
                </span>
                <span className="text-au-muted tabular-nums">{r.n}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Mas'ullar */}
      <div className="sx-card s7">
        <div className="sx-h">
          <h3>{t('owners')}</h3>
          <small>{t('ownersSub')}</small>
        </div>
        {p.owners.length === 0 ? (
          <div className="sx-empty">{t('empty')}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="sx-tbl lt min-w-[420px]">
              <thead>
                <tr>
                  <th>{t('colOwner')}</th>
                  <th className="text-right">{t('colLeads')}</th>
                  <th className="text-right">{t('colSpeed')}</th>
                  <th className="text-right">{t('colTrial')}</th>
                  <th className="text-right">{t('colJoined')}</th>
                  <th className="text-right">{t('colConv')}</th>
                </tr>
              </thead>
              <tbody>
                {p.owners.map((o) => (
                  <tr key={o.id ?? '-'}>
                    <td className="text-au-ink">{o.name || t('noOwner')}</td>
                    <td className="text-right tabular-nums">{o.leads}</td>
                    <td
                      className="text-right whitespace-nowrap tabular-nums"
                      title={t('medianHint', { n: o.measured })}
                    >
                      {fmt(o.medianMin)}
                    </td>
                    <td className="text-right tabular-nums">{o.trials}</td>
                    <td className="text-right tabular-nums">{o.joined}</td>
                    <td className="text-right tabular-nums">{percent(o.joined, o.leads)}%</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="s12 text-au-muted flex flex-col gap-1 px-1 text-xs leading-relaxed">
        <p>{t('noteSpeed', { since: dmy(data.speedSince), n: sp.instant })}</p>
        <p>{t('noteTrial')}</p>
        <p>{t('noteOwner')}</p>
      </div>
    </div>
  );
}
