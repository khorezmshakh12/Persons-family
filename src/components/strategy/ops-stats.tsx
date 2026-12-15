'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { formatUZS } from '@/lib/format-currency';
import type { OpsMetrics, OpsPeriodKey } from '@/lib/ops-stats';
import type { OpsData } from './operations-workspace';
import { useLocale, useTranslations } from 'next-intl';
import { localizeMonths } from '@/lib/month-names';
import { dmy, som, useOpsMeta } from './ops-students-meta';
import { OpsHealth } from './ops-health';
import { BarChart, Legend, LineChart } from './ops-charts';
import { OpsLeadStats } from './ops-lead-stats';
import { ExitReasonCards, StudentsMoneyCards } from './ops-students-money';
import { OPS_STATS_SUBS, opsStatsSubs, type OpsStatsSub } from '@/lib/ops-stats-subs';

const PERIODS: [OpsPeriodKey, string, string][] = [
  ['day', 'pDay', 'vsDay'],
  ['week', 'pWeek', 'vsWeek'],
  ['month', 'pMonth', 'vsMonth'],
];

type Tr = ReturnType<typeof useTranslations>;
type Tile = {
  l: string;
  v: (m: OpsMetrics) => number;
  money?: boolean;
  lowerIsBetter?: boolean;
  d?: (m: OpsMetrics, tr: Tr) => string;
};
const TILES: Tile[] = [
  {
    l: 'collected',
    v: (m) => m.collected,
    money: true,
    d: (m, tr) => tr('nPayments', { n: m.payments }),
  },
  {
    l: 'charged',
    v: (m) => m.charged,
    money: true,
    d: (m, tr) => tr('nCharges', { n: m.charges }),
  },
  { l: 'newStudents', v: (m) => m.newStudents },
  { l: 'activated', v: (m) => m.activated, d: (_m, tr) => tr('activatedHint') },
  { l: 'left', v: (m) => m.left, lowerIsBetter: true },
  { l: 'newLeads', v: (m) => m.newLeads },
];

function Delta({
  cur,
  prev,
  money,
  lowerIsBetter,
  vs,
}: {
  cur: number;
  prev: number;
  money?: boolean;
  lowerIsBetter?: boolean;
  vs: string;
}) {
  const tr = useTranslations('ops.stats');
  const diff = cur - prev;
  if (diff === 0) return <span className="sx-pl mute">{tr('equal', { vs })}</span>;
  const good = lowerIsBetter ? diff < 0 : diff > 0;
  const abs = Math.abs(diff);
  return (
    <span className={cn('sx-pl', good ? 'ok' : 'bad')} title={`${vs}: ${money ? som(prev) : prev}`}>
      {diff > 0 ? '↑' : '↓'} {money ? formatUZS(abs) : abs}
      {prev > 0 ? ` · ${Math.round((abs / prev) * 100)}%` : ''}
    </span>
  );
}

const SUB_KEY = 'persons-ops-stats-sub';

/** «Batafsil»: secondary cards stay folded until asked for (grid items). */
function More({ label, children }: { label: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const ti = useTranslations('ops.ia');
  return (
    <>
      <button
        type="button"
        className="s12 border-au-line text-au-muted hover:bg-au-card-2 hover:text-au-ink flex items-center justify-center gap-1.5 rounded-xl border border-dashed py-2.5 text-[13px] font-semibold transition-colors"
        aria-expanded={open}
        onClick={() => setOpen((x) => !x)}
      >
        {open ? ti('less') : label}
        <ChevronDown
          className={cn('size-4 transition-transform', open && 'rotate-180')}
          aria-hidden
        />
      </button>
      {open && children}
    </>
  );
}

/**
 * Operation HQ › Statistika (2026-12-15 IA): one header with the sub-views
 * Umumiy · Lidlar · Moliya (each only with its permission, last one remembered)
 * and the period switch; every sub-view leads with its KPIs, secondary cards
 * sit behind «Batafsil».
 */
export function OpsStats({
  data,
  onOpenLead,
}: {
  data: OpsData;
  onOpenLead?: (id: string) => void;
}) {
  const [period, setPeriod] = useState<OpsPeriodKey>('day');
  const tr = useTranslations('ops.stats');
  const ti = useTranslations('ops.ia');
  const to = useTranslations('ops');
  const { METHODS, reasonLabel } = useOpsMeta();
  const s = data.stats;
  const money = data.statsMoney;
  const people = data.statsPeople;
  const opsMoney = data.money;
  const subs = useMemo(
    () => opsStatsSubs({ statsPeople: people, statsMoney: money, money: opsMoney }),
    [people, money, opsMoney],
  );
  const [sub, setSub] = useState<OpsStatsSub>(subs[0] ?? 'gen');
  const restored = useRef(false);
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    try {
      const v = localStorage.getItem(SUB_KEY) as OpsStatsSub | null;
      if (v && subs.includes(v)) setSub(v);
    } catch {}
  }, [subs]);
  const goSub = (v: OpsStatsSub) => {
    setSub(v);
    try {
      localStorage.setItem(SUB_KEY, v);
    } catch {}
  };
  const p = s.periods[period];
  const vs = tr(PERIODS.find(([k]) => k === period)![2]);
  const today = data.today.day;
  const bars = period === 'week' ? s.series.slice(-7) : s.series;
  const maxBar = Math.max(1, ...bars.map((b) => b.amount));
  const methodMax = Math.max(1, ...p.cur.methods.map((m) => m.amount));
  const span = p.from === p.to ? dmy(p.from) : `${dmy(p.from)} – ${dmy(p.to)}`;
  const prevSpan =
    p.prevFrom === p.prevTo ? dmy(p.prevFrom) : `${dmy(p.prevFrom)} – ${dmy(p.prevTo)}`;
  const locale = useLocale();
  const t0 = s.trends[period];
  const t = { ...t0, labels: t0.labels.map((l) => localizeMonths(l, locale)) };
  const tSpan = tr(period === 'day' ? 'last31d' : period === 'week' ? 'last12w' : 'last12m');
  const states = [
    { n: tr('sActive'), v: s.snapshot.active, c: 'var(--au-ok)' },
    { n: tr('sOpen'), v: Math.max(0, s.snapshot.open - s.snapshot.active), c: 'var(--au-info)' },
    { n: tr('sFrozen'), v: s.snapshot.frozen, c: 'var(--au-accent)' },
  ];
  const stateTotal = Math.max(
    1,
    states.reduce((a, x) => a + x.v, 0),
  );
  const reasonMax = Math.max(1, ...t.reasons.map((r) => r.n));
  const debt = s.debtHistory;
  const showPeriod = sub === 'gen' || (sub === 'money' && money);
  const tileCard = (tl: Tile, cls: string) => {
    const cur = tl.v(p.cur);
    return (
      <div key={tl.l} className={cn('sx-card sx-stat', cls)}>
        <div className="l">{tr(tl.l)}</div>
        <div className="v">{tl.money ? som(cur) : cur}</div>
        <div className="d flex flex-wrap items-center gap-2">
          <Delta
            cur={cur}
            prev={tl.v(p.prev)}
            money={tl.money}
            lowerIsBetter={tl.lowerIsBetter}
            vs={vs}
          />
          {tl.d && <span>{tl.d(p.cur, tr)}</span>}
        </div>
      </div>
    );
  };

  return (
    <div className="flex flex-col">
      <div className="sx-grid">
        <div className="sx-card s12 !pb-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {subs.length > 1 ? (
              <div className="sx-seg" role="tablist" aria-label={ti('subNav')}>
                {subs.map((v) => (
                  <button
                    key={v}
                    role="tab"
                    aria-selected={sub === v}
                    className={cn(sub === v && 'on')}
                    onClick={() => goSub(v)}
                  >
                    {ti(OPS_STATS_SUBS.find((x) => x.v === v)!.n)}
                  </button>
                ))}
              </div>
            ) : (
              <h3 className="text-[15px] font-bold">{tr('title')}</h3>
            )}
            <span className="flex-1" />
            {showPeriod && (
              <div className="sx-seg" role="group" aria-label={tr('title')}>
                {PERIODS.map(([k, n]) => (
                  <button
                    key={k}
                    className={cn(period === k && 'on')}
                    aria-pressed={period === k}
                    onClick={() => setPeriod(k)}
                  >
                    {tr(n)}
                  </button>
                ))}
              </div>
            )}
          </div>
          {showPeriod && (
            <div className="text-au-faint mt-2 text-xs">
              {tr('compare', { span, prev: prevSpan })}
            </div>
          )}
        </div>
      </div>

      {sub === 'leads' && people && (
        <div className="pt-[18px]">
          <OpsLeadStats data={data.leads} onOpenLead={onOpenLead} />
        </div>
      )}

      {sub === 'gen' && people && (
        <div className="sx-grid">
          {TILES.filter((tl) => !tl.money).map((tl) => tileCard(tl, 's3'))}

          <div className="sx-card s8">
            <div className="sx-h">
              <h3>{tr('activeCount')}</h3>
              <small>{tSpan}</small>
            </div>
            <LineChart
              label={tr('activeCount')}
              labels={t.labels}
              series={[
                { name: tr('activeSeries'), data: t.active, color: 'var(--au-accent)', area: true },
              ]}
              floor={Math.min(...t.active)}
            />
            <div className="text-au-faint text-xs">{tr('activeNote')}</div>
          </div>
          <div className="sx-card s4">
            <div className="sx-h">
              <h3>{tr('state')}</h3>
              <small>{tr('nStudents', { n: stateTotal })}</small>
            </div>
            <div className="flex h-3.5 gap-0.5 overflow-hidden rounded-full">
              {states.map((x) =>
                x.v ? <i key={x.n} style={{ flex: x.v, background: x.c }} /> : null,
              )}
            </div>
            <div className="mt-3.5 flex flex-col gap-2 text-[13px]">
              {states.map((x) => (
                <div key={x.n} className="grid grid-cols-[10px_1fr_auto] items-center gap-2.5">
                  <i className="size-2.5 rounded-[3px]" style={{ background: x.c }} />
                  <span className="text-au-ink">{x.n}</span>
                  <span className="text-au-muted tabular-nums">
                    {x.v} · {Math.round((x.v / stateTotal) * 100)}%
                  </span>
                </div>
              ))}
            </div>
          </div>

          <div className="sx-card s6">
            <div className="sx-h">
              <h3>{tr('inOut')}</h3>
              <small>{tSpan}</small>
            </div>
            <BarChart
              label={tr('inOutLabel')}
              labels={t.labels}
              series={[
                { name: tr('newStudent'), data: t.newStudents, color: 'var(--au-ok)' },
                { name: tr('gone'), data: t.left, color: 'var(--au-bad)' },
              ]}
            />
            <Legend
              items={[
                { name: tr('newStudent'), color: 'var(--au-ok)' },
                { name: tr('gone'), color: 'var(--au-bad)' },
              ]}
            />
          </div>
          <div className="sx-card s6">
            <div className="sx-h">
              <h3>{tr('why')}</h3>
              <small>{span}</small>
            </div>
            {t.reasons.length ? (
              <div className="flex flex-col gap-2.5">
                {t.reasons.map((r) => (
                  <div
                    key={r.reason}
                    className="grid grid-cols-[minmax(110px,200px)_1fr_auto] items-center gap-2.5 text-[13px]"
                  >
                    <span className="text-au-ink truncate" title={reasonLabel(r.reason)}>
                      {reasonLabel(r.reason)}
                    </span>
                    <span className="sx-hb">
                      <i
                        className="bg-au-accent"
                        style={{ width: `${(r.n / reasonMax) * 100}%` }}
                      />
                    </span>
                    <span className="text-au-muted tabular-nums">{r.n}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-au-faint text-xs">{tr('nobodyLeft')}</div>
            )}
          </div>
          <More label={ti('moreGen')}>
            <div className="sx-card s6">
              <div className="sx-h">
                <h3>{tr('funnel')}</h3>
                <small>{tSpan}</small>
              </div>
              <LineChart
                label={tr('funnelLabel')}
                height={190}
                labels={t.labels}
                series={[
                  { name: tr('newLeads'), data: t.newLeads, color: 'var(--au-info)' },
                  { name: tr('activated'), data: t.activated, color: 'var(--au-accent)' },
                ]}
              />
              <Legend
                items={[
                  { name: tr('newLeads'), color: 'var(--au-info)' },
                  { name: tr('activatedFirst'), color: 'var(--au-accent)' },
                ]}
              />
            </div>

            <div className="sx-card s6">
              <div className="sx-h">
                <h3>{tr('debtorsCount')}</h3>
                <small>{tr('dailySnap')}</small>
              </div>
              {debt.length >= 2 ? (
                <LineChart
                  label={tr('debtorsCount')}
                  height={170}
                  labels={debt.map((d) => d.day.slice(8, 10) + '.' + d.day.slice(5, 7))}
                  series={[
                    {
                      name: tr('debtors'),
                      data: debt.map((d) => d.debtors),
                      color: 'var(--au-bad)',
                    },
                  ]}
                />
              ) : (
                <div className="text-au-bad py-6 text-center text-2xl font-bold tabular-nums">
                  {s.snapshot.debtors}
                </div>
              )}
              <div className="text-au-faint text-xs">{tr('debtNote')}</div>
            </div>
            <ExitReasonCards data={data} list={false} />
          </More>
        </div>
      )}

      {sub === 'money' && (money || data.money) && (
        <div className="sx-grid">
          {!money && <div className="sx-card s12 text-au-muted text-xs">{tr('noMoney')}</div>}
          {money && (
            <>
              {TILES.filter((tl) => tl.money).map((tl) => tileCard(tl, 's6'))}
              <div className="sx-card s12">
                <div className="sx-h">
                  <h3>{tr('inCharge')}</h3>
                  <small>{tSpan}</small>
                </div>
                <LineChart
                  label={tr('inChargeLabel')}
                  money
                  height={210}
                  labels={t.labels}
                  series={[
                    { name: tr('collected'), data: t.collected, color: 'var(--au-ok)', area: true },
                    { name: tr('chargedS'), data: t.charged, color: 'var(--au-bad)' },
                  ]}
                />
                <Legend
                  items={[
                    { name: tr('collectedPay'), color: 'var(--au-ok)' },
                    { name: tr('chargedFull'), color: 'var(--au-bad)' },
                  ]}
                />
              </div>
              <div className="sx-card s4">
                <div className="sx-h">
                  <h3>{to('c.payMethod')}</h3>
                  <small>{span}</small>
                </div>
                {p.cur.methods.length ? (
                  <div className="flex flex-col gap-2.5">
                    {p.cur.methods.map((m) => (
                      <div
                        key={m.method}
                        className="grid grid-cols-[minmax(80px,120px)_1fr_auto] items-center gap-2.5 text-[13px]"
                      >
                        <span className="text-au-ink truncate">
                          {METHODS[m.method] ?? m.method}
                        </span>
                        <span className="sx-hb">
                          <i
                            className="bg-au-accent"
                            style={{ width: `${(Math.max(0, m.amount) / methodMax) * 100}%` }}
                          />
                        </span>
                        <span className="text-au-muted tabular-nums">
                          {formatUZS(m.amount)} · {m.n}
                        </span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-au-faint text-xs">{tr('noPayments')}</div>
                )}
              </div>

              <div className="sx-card s8">
                <div className="sx-h">
                  <h3>{tr('dailyIncome')}</h3>
                  <small>{tr(period === 'week' ? 'last7d' : 'last31d')}</small>
                </div>
                <div className="flex h-40 items-end gap-1">
                  {bars.map((b) => {
                    const hot =
                      period === 'day' ? b.day === today : b.day >= p.from && b.day <= p.to;
                    return (
                      <div
                        key={b.day}
                        className="flex h-full min-w-0 flex-1 flex-col items-center justify-end gap-1"
                        title={`${dmy(b.day)} · ${som(b.amount)}`}
                      >
                        <i
                          className={cn(
                            'block w-full rounded-t-sm',
                            hot ? 'bg-au-accent' : 'bg-au-card-2',
                          )}
                          style={{
                            height: `${Math.max(2, (Math.max(0, b.amount) / maxBar) * 100)}%`,
                          }}
                        />
                        {(bars.length <= 7 || b.day.endsWith('01') || b.day === today) && (
                          <span className="text-au-faint text-[10px] tabular-nums">
                            {b.day.slice(8, 10)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}
          {data.money && (
            <>
              <div className="s12 flex flex-wrap items-baseline gap-2 px-1 pt-1">
                <h3 className="text-au-ink text-[15px] font-bold">{ti('studentsMonth')}</h3>
                <small className="text-au-faint text-xs">
                  {ti('studentsMonthSub', { m: dmy(`${data.students.stats.month}-01`).slice(3) })}
                </small>
              </div>
              <StudentsMoneyCards data={data} pay={false} methods={!money} />
              {!people && <ExitReasonCards data={data} />}
            </>
          )}
          {money && (
            <More label={ti('moreHealth')}>
              <OpsHealth month={`${today.slice(0, 7)}-01`} />
            </More>
          )}
        </div>
      )}
    </div>
  );
}
