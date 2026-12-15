'use client';

import { cn } from '@/lib/utils';
import { formatUZS } from '@/lib/format-currency';
import type { StudentRow } from '@/lib/ops-students';
import { useTranslations } from 'next-intl';
import type { OpsData } from './operations-workspace';
import { dmy, som, useOpsMeta } from './ops-students-meta';

// Operation HQ › O'quvchilar month figures (payment plan, payment grade, debt
// ageing, kassa, exit reasons). Since 2026-12-15 they live in Statistika ›
// Moliya / Umumiy; O'quvchilar keeps rendering them only for someone who has
// no Statistika tab, so nobody loses a figure.

const isLive = (s: StudentRow) => s.status !== 'archived';

export function Bars({
  items,
  tone,
}: {
  items: { k: string; v: number; label: string; hot?: boolean }[];
  tone: string;
}) {
  const max = Math.max(1, ...items.map((i) => i.v));
  return (
    <div className="flex flex-col gap-2.5">
      {items.map((i) => (
        <div
          key={i.k}
          className="grid grid-cols-[minmax(90px,170px)_1fr_auto] items-center gap-2.5 text-[13px]"
        >
          <span className="text-au-ink truncate" title={i.k}>
            {i.k}
          </span>
          <span className="sx-hb">
            <i className={i.hot ? 'bg-au-bad' : tone} style={{ width: `${(i.v / max) * 100}%` }} />
          </span>
          <span className="text-au-muted tabular-nums">{i.label}</span>
        </div>
      ))}
    </div>
  );
}

/**
 * Grid items (render inside `.sx-grid`). `pay` = the paid / plan card (the
 * O'quvchilar tile already shows it, so Moliya leaves it out); `methods` = this
 * month's payment methods (Moliya's period card covers it for statsMoney).
 */
export function StudentsMoneyCards({
  data,
  pay = true,
  methods = true,
}: {
  data: OpsData;
  pay?: boolean;
  methods?: boolean;
}) {
  const t = useTranslations('ops.stu');
  const to = useTranslations('ops');
  const { METHODS } = useOpsMeta();
  const d = data.students;
  const live = d.rows.filter(isLive);
  const billed = live.filter((s) => s.active);
  const expected = billed.reduce((a, s) => a + s.fee, 0);
  const paid = billed.filter((s) => s.paidThisMonth).length;
  const pct = expected ? Math.min(100, Math.round((d.stats.collected / expected) * 100)) : 0;
  const graded = live.filter((s) => s.grade.total > 0);
  const cnt = { ok: 0, late: 0, hard: 0 };
  for (const s of graded) cnt[s.grade.grade]++;
  const tot = graded.length || 1;
  const aging = [
    { k: t('d1'), v: 0 },
    { k: t('d2'), v: 0 },
    { k: t('d3'), v: 0 },
  ];
  for (const s of live)
    if (s.balance < 0)
      aging[s.grade.openDays <= 7 ? 0 : s.grade.openDays <= 30 ? 1 : 2].v += -s.balance;
  const todayK = d.stats.kassa.filter((k) => k.today);
  const todayTotal = todayK.reduce((a, k) => a + k.amount, 0);

  return (
    <>
      {pay && (
        <div className="sx-card s4">
          <div className="sx-h">
            <h3>{t('payThis')}</h3>
          </div>
          <div className="text-au-ink text-[26px] font-bold tabular-nums">
            {paid} / {billed.length}
          </div>
          <div className="text-au-faint text-xs">
            {t('paidOf', {
              n: billed.length - paid,
              p: d.stats.kassa.reduce((a, k) => a + k.count, 0),
            })}
          </div>
          <div className="sx-hb mt-4">
            <i className="bg-au-ok" style={{ width: `${pct}%` }} />
          </div>
          <div className="text-au-muted mt-2 text-xs">
            {t('inPlanPct', { sum: som(d.stats.collected), plan: som(expected), pct })}
          </div>
        </div>
      )}
      <div className="sx-card s4">
        <div className="sx-h">
          <h3>{t('grade')}</h3>
          <small>{t('nStudents', { n: graded.length })}</small>
        </div>
        <div className="bg-au-card-2 flex h-2.5 overflow-hidden rounded-full">
          <i className="bg-au-ok" style={{ width: `${(cnt.ok / tot) * 100}%` }} />
          <i className="bg-au-accent" style={{ width: `${(cnt.late / tot) * 100}%` }} />
          <i className="bg-au-bad" style={{ width: `${(cnt.hard / tot) * 100}%` }} />
        </div>
        <div className="text-au-muted mt-2.5 flex flex-wrap gap-3 text-xs">
          <span>
            <i className="bg-au-ok mr-1 inline-block size-2.5 rounded-sm" />
            {t('gradeOk', { n: cnt.ok })}
          </span>
          <span>
            <i className="bg-au-accent mr-1 inline-block size-2.5 rounded-sm" />
            {t('gradeLate', { n: cnt.late })}
          </span>
          <span>
            <i className="bg-au-bad mr-1 inline-block size-2.5 rounded-sm" />
            {t('gradeHard', { n: cnt.hard })}
          </span>
        </div>
        <p className="text-au-faint mt-3 text-xs leading-relaxed">{t('gradeNote')}</p>
      </div>
      <div className="sx-card s4">
        <div className="sx-h">
          <h3>{t('aging')}</h3>
          <small>{t('monthOf', { m: dmy(`${d.stats.month}-01`).slice(3) })}</small>
        </div>
        <Bars
          tone="bg-au-bad"
          items={aging.map((a) => ({ k: a.k, v: a.v, label: formatUZS(a.v) }))}
        />
        {methods && (
          <>
            <div className="sx-h mt-4 !mb-2">
              <h3 className="!text-sm">{to('c.payMethod')}</h3>
            </div>
            {d.stats.methods.length ? (
              <Bars
                tone="bg-au-accent"
                items={d.stats.methods.map((m) => ({
                  k: METHODS[m.method] ?? m.method,
                  v: m.amount,
                  label: formatUZS(m.amount),
                }))}
              />
            ) : (
              <div className="text-au-faint text-xs">{t('noPayMonth')}</div>
            )}
          </>
        )}
      </div>
      <div className="sx-card s4">
        <div className="sx-h">
          <h3>{t('kassa')}</h3>
          <small>{t('kassaSub', { sum: som(todayTotal) })}</small>
        </div>
        {todayK.length === 0 ? (
          <div className="sx-empty">{t('noPayToday')}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="sx-tbl lt">
              <tbody>
                {todayK.map((k) => (
                  <tr key={`${k.actor}-${k.method}`}>
                    <td className="text-au-ink">{k.actor}</td>
                    <td className="text-au-muted">
                      {METHODS[k.method] ?? k.method} · {to('c.count', { n: k.count })}
                    </td>
                    <td className="text-right font-bold tabular-nums">{formatUZS(k.amount)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
}

/** Exit reasons of the last 90 days and the repeated ones with a fix (grid items).
 * `list: false` keeps only «Tuzatish kerak» — Statistika's «Nega ketishdi» shows the list. */
export function ExitReasonCards({ data, list = true }: { data: OpsData; list?: boolean }) {
  const t = useTranslations('ops.stu');
  const to = useTranslations('ops');
  const { fixFor, reasonLabel } = useOpsMeta();
  const reasons = data.students.stats.reasons;
  const repeated = reasons.filter((r) => r.n >= 2);
  return (
    <>
      {list && (
        <div className="sx-card s4">
          <div className="sx-h">
            <h3>{t('exitReasons')}</h3>
            <small>{t('last90', { n: reasons.reduce((a, r) => a + r.n, 0) })}</small>
          </div>
          {reasons.length ? (
            <Bars
              tone="bg-au-faint"
              items={reasons.map((r) => ({
                k: reasonLabel(r.reason),
                v: r.n,
                label: to('c.count', { n: r.n }),
                hot: r.n >= 3,
              }))}
            />
          ) : (
            <div className="sx-empty">{t('nobodyArchived')}</div>
          )}
        </div>
      )}
      <div className={cn('sx-card', list ? 's4' : 's12')}>
        <div className="sx-h">
          <h3>{t('needFix')}</h3>
          <small>{t('repeatSub')}</small>
        </div>
        {repeated.length === 0 ? (
          <div className="sx-empty">{t('noRepeat')}</div>
        ) : (
          <div className="flex flex-col gap-2">
            {repeated.map((r) => (
              <div
                key={r.reason}
                className={cn(
                  'rounded-xl border px-3 py-2.5',
                  r.n >= 3 ? 'border-au-bad/50 bg-au-bad-soft' : 'border-au-line bg-au-card-2/50',
                )}
              >
                <div className="flex items-center gap-2">
                  <b className="text-au-ink text-sm">{reasonLabel(r.reason)}</b>
                  <span className={cn('sx-pl', r.n >= 3 ? 'bad' : 'warn')}>
                    {t('nTimes', { n: r.n })}
                  </span>
                </div>
                <div className="text-au-muted mt-1 text-[13px] leading-snug">
                  {fixFor(r.reason)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </>
  );
}

/** The full old O'quvchilar block, for someone with no Statistika tab. */
export function StudentsMonthStats({ data }: { data: OpsData }) {
  const t = useTranslations('ops.stu');
  const d = data.students;
  return (
    <div className="sx-grid">
      <div className="sx-card s12 !pb-2">
        <div className="sx-h !mb-0">
          <h3>{t('statsTitle')}</h3>
          <small>{t('monthOf', { m: dmy(`${d.stats.month}-01`).slice(3) })}</small>
        </div>
      </div>
      <StudentsMoneyCards data={data} />
      <ExitReasonCards data={data} />
    </div>
  );
}
