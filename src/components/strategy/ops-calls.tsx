'use client';

import { useMemo, useState, useTransition } from 'react';
import { CalendarClock, Check, Phone, PhoneCall, X } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { cn } from '@/lib/utils';
import { formatUZS } from '@/lib/format-currency';
import { useRouter } from '@/i18n/navigation';
import { daysBetween } from '@/lib/billing';
import { addDaysToKey } from '@/lib/time';
import {
  CALL_RESULTS,
  DEBT_BUCKETS,
  DEFAULT_WORK_OFF,
  NON_DEBT_RESULTS,
  CALL_KINDS,
  autoNextCallDay,
  debtNeedsCall,
  offTesterOf,
  type CallInfo,
  type CallKind,
  type CallResult,
  type CallsData,
  type Contactable,
  type DebtBucket,
  type DebtItem,
  type PlanInfo,
  type WorkOff,
} from '@/lib/ops-calls-rules';
import {
  cancelCallPlanAction,
  logCallAction,
  moveCallPlanAction,
  planCallAction,
  reopenCallPlanAction,
  restoreCallPlanDayAction,
  undoCallAction,
} from '@/lib/actions/ops-calls';
import { toast } from './suite-shell';
import { useOpsMeta, when } from './ops-students-meta';

export type { CallsData } from '@/lib/ops-calls-rules';

// Operation HQ › Qo'ng'iroqlar (owner, 2026-12-15): «Call day» — who must be
// called today (debtors, planned calls, broken promises) and every call result.

type Seg = 'debt' | 'planned' | 'broken';
type ResFilter = 'all' | 'paid' | 'promised' | 'no_answer' | 'refused' | 'other';
const RES_FILTERS: ResFilter[] = ['all', 'paid', 'promised', 'no_answer', 'refused', 'other'];
/** «Boshqa» in the feed covers «call back» too. */
const resGroup = (r: CallResult): ResFilter => (r === 'callback' ? 'other' : r);

const RESULT_TONE: Record<CallResult, string> = { paid: 'ok', promised: 'warn', no_answer: 'mute', callback: 'info', refused: 'bad', other: 'mute' };
const RESULT_BAR: Record<CallResult, string> = {
  paid: 'bg-au-ok',
  promised: 'bg-au-accent',
  no_answer: 'bg-au-faint',
  callback: 'bg-au-info',
  refused: 'bg-au-bad',
  other: 'bg-au-chart-4',
};
const BUCKET_TONE: Record<DebtBucket, string> = {
  d1: 'bg-au-info-soft text-au-info',
  d7: 'bg-au-accent-soft text-au-accent-text',
  d15: 'bg-au-bad-soft text-au-bad',
  d30: 'bg-au-bad text-au-card',
};
const PAGE = 40;

/** Labels and short dates for calls (kinds, results, «9-dek», «du, 9-dek»). */
export function useCallLabels() {
  const t = useTranslations('ops.calls');
  const locale = useLocale();
  const { CALLS } = useOpsMeta();
  return useMemo(() => {
    const short = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', timeZone: 'UTC' });
    const wd = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
    const day = (k: string) => short.format(new Date(`${k}T00:00:00Z`));
    const weekday = (k: string) => wd.format(new Date(`${k}T00:00:00Z`));
    const KIND = Object.fromEntries(CALL_KINDS.map((k) => [k, t(`kind.${k}`)])) as Record<CallKind, string>;
    const RESULT = Object.fromEntries(CALL_RESULTS.map((k) => [k, CALLS[k] ?? k])) as Record<CallResult, string>;
    const lastLine = (last: CallInfo | null, attempts?: number) =>
      last
        ? `${t('last', { d: day(last.day), r: RESULT[last.result] ?? last.result })}${attempts && attempts > 1 ? ` ${t('attempt', { n: attempts })}` : ''}`
        : t('never');
    return { t, day, weekday, KIND, RESULT, lastLine };
  }, [t, locale, CALLS]);
}

/** «Bugun» / «Ertaga» / «N kun kechikdi» / «du, 18-dek» for a plan day. */
function planWhen(L: ReturnType<typeof useCallLabels>, due: string, today: string): { text: string; tone: string } {
  const late = daysBetween(due, today);
  if (late > 0) return { text: L.t('lateDays', { n: late }), tone: 'bad' };
  if (late === 0) return { text: L.t('today'), tone: 'warn' };
  if (late === -1) return { text: L.t('tomorrow'), tone: 'info' };
  return { text: L.weekday(due), tone: 'mute' };
}

// ---------------------------------------------------------------------------
// The tab
// ---------------------------------------------------------------------------

export function OpsCalls({ calls, canEdit, onOpenStudent }: { calls: CallsData; canEdit: boolean; onOpenStudent?: (id: string) => void }) {
  const L = useCallLabels();
  const { t } = L;
  const k = calls.kpis;
  const [seg, setSeg] = useState<Seg>(calls.brokenPromises.length && !calls.debtQueue.some(debtNeedsCall) ? 'broken' : 'debt');
  const [bucket, setBucket] = useState<DebtBucket | 'all'>('all');
  const [onlyToday, setOnlyToday] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [limit, setLimit] = useState(PAGE);

  const done = k.doneToday;
  const total = done + k.needToday;
  const pct = total ? Math.round((done / total) * 100) : 0;
  const debtNeed = calls.debtQueue.filter(debtNeedsCall).length;
  const plannedNow = calls.planned.filter((p) => p.late >= 0).length;

  const debtRows = calls.debtQueue.filter((d) => (bucket === 'all' || d.bucket === bucket) && (!onlyToday || debtNeedsCall(d)));
  const segs: { v: Seg; n: string; c: number }[] = [
    { v: 'debt', n: t('segDebt'), c: debtNeed },
    { v: 'planned', n: t('segPlanned'), c: plannedNow },
    { v: 'broken', n: t('segBroken'), c: calls.brokenPromises.length },
  ];
  const rowsCount = seg === 'debt' ? debtRows.length : seg === 'planned' ? calls.planned.length : calls.brokenPromises.length;

  return (
    <div className="flex flex-col gap-4">
      {calls.failed && <div className="rounded-xl bg-au-bad-soft px-4 py-3 text-sm font-semibold text-au-bad">{t('loadFailed')}</div>}

      {/* KPI */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label={t('kNeed')} value={k.needToday} tone={k.needToday ? 'ink' : 'ok'} sub={t('kNeedSub', { d: k.needDebt, p: k.needPlanned, b: k.needBroken })} />
        <Kpi label={t('kDone')} value={done} sub={total ? t('kDoneSub', { p: pct, n: k.needToday }) : t('kDoneNone')}>
          <div className="sx-hbar mt-2 !h-1.5" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label={t('kDone')}>
            <i className="bg-au-ok" style={{ width: `${pct}%` }} />
          </div>
        </Kpi>
        <Kpi
          label={t('kKept')}
          value={k.promises.pct == null ? '—' : `${k.promises.pct}%`}
          tone={k.promises.pct == null ? 'ink' : k.promises.pct >= 70 ? 'ok' : k.promises.pct >= 40 ? 'warn' : 'bad'}
          sub={
            k.promises.due
              ? `${t('kKeptSub', { k: k.promises.kept, n: k.promises.due })}${k.promisePaid ? ` · ${formatUZS(k.promisePaid)}` : ''}`
              : t('kKeptNone')
          }
        />
        <Kpi label={t('kBroken')} value={calls.brokenPromises.length} tone={calls.brokenPromises.length ? 'bad' : 'ok'} sub={calls.brokenPromises.length ? t('kBrokenSub') : t('kBrokenNone')} />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        {/* Bugungi navbat */}
        <section className="sx-card flex min-w-0 flex-col gap-3 px-4 py-[18px] sm:px-5" aria-label={t('queue')}>
          <div className="sx-h !mb-0">
            <h3 className="flex items-center gap-2">
              <PhoneCall className="size-4" aria-hidden /> {t('queue')}
            </h3>
            <small>{L.weekday(calls.today)}</small>
          </div>
          <div className="sx-seg flex w-full overflow-x-auto sm:w-auto sm:self-start" role="tablist">
            {segs.map((s) => (
              <button
                key={s.v}
                role="tab"
                aria-selected={seg === s.v}
                className={cn('min-h-[44px] flex-1 whitespace-nowrap sm:flex-none', seg === s.v && 'on')}
                onClick={() => {
                  setSeg(s.v);
                  setOpen(null);
                  setLimit(PAGE);
                }}
              >
                {s.n} <span className={cn('ml-1 tabular-nums', s.v === 'broken' && s.c ? 'font-bold text-au-bad' : 'opacity-70')}>{s.c}</span>
              </button>
            ))}
          </div>

          {seg === 'debt' && calls.debtQueue.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button className={cn('sx-chipb min-h-[36px]', bucket === 'all' && 'on')} onClick={() => setBucket('all')}>
                {t('bAll')} <span className="ml-1 tabular-nums opacity-70">{calls.debtQueue.length}</span>
              </button>
              {DEBT_BUCKETS.map((b) => (
                <button key={b} className={cn('sx-chipb min-h-[36px]', bucket === b && 'on')} onClick={() => setBucket(bucket === b ? 'all' : b)} disabled={!calls.buckets[b]}>
                  {t(`b.${b}`)} <span className="ml-1 tabular-nums opacity-70">{calls.buckets[b]}</span>
                </button>
              ))}
              <label className="ml-auto flex min-h-[36px] cursor-pointer items-center gap-1.5 text-xs font-semibold text-au-muted">
                <input type="checkbox" checked={onlyToday} onChange={(e) => setOnlyToday(e.target.checked)} /> {t('onlyToday')}
              </label>
            </div>
          )}

          {rowsCount === 0 ? (
            <div className="sx-empty flex flex-col items-center gap-2">
              <Check className="size-6 text-au-ok" aria-hidden />
              {seg === 'debt' ? (calls.debtQueue.length ? t('emptyFilter') : t('emptyDebt')) : seg === 'planned' ? t('emptyPlanned') : t('emptyBroken')}
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {seg === 'debt' &&
                debtRows.slice(0, limit).map((d) => (
                  <DebtRow key={d.studentId} d={d} today={calls.today} canEdit={canEdit} workOff={calls.workOff} open={open === d.studentId} setOpen={(v) => setOpen(v ? d.studentId : null)} onOpenStudent={onOpenStudent} />
                ))}
              {seg === 'planned' &&
                calls.planned.slice(0, limit).map((p) => (
                  <Row
                    key={p.plan.id}
                    c={p}
                    onOpenStudent={onOpenStudent}
                    badge={<WhenBadge due={p.plan.due} today={calls.today} />}
                    meta={
                      <>
                        <span className="sx-pl mute">{L.KIND[p.plan.kind]}</span>
                        {p.plan.origin !== 'manual' && <span className="text-xs text-au-faint">{t(`origin.${p.plan.origin}`)}</span>}
                      </>
                    }
                    lines={[p.plan.note, L.lastLine(p.last)]}
                    actions={
                      canEdit && (
                        <PlanActions plan={p.plan} studentId={p.studentId} today={calls.today} workOff={calls.workOff} amount={p.amount} open={open === p.plan.id} setOpen={(v) => setOpen(v ? p.plan.id : null)} />
                      )
                    }
                  />
                ))}
              {seg === 'broken' &&
                calls.brokenPromises.slice(0, limit).map((b) => (
                  <Row
                    key={b.studentId}
                    c={b}
                    onOpenStudent={onOpenStudent}
                    badge={<span className="sx-pl bad">{t('brokenBadge', { d: L.day(b.promised), n: b.late })}</span>}
                    lines={[t('promisedOn', { d: L.day(b.callDay), a: b.last.actor || '—' }) + (b.last.note ? ` · ${b.last.note}` : ''), b.attempts > 1 ? t('attempts', { n: b.attempts }) : '']}
                    actions={
                      canEdit && (
                        <ResultToggle open={open === b.studentId} setOpen={(v) => setOpen(v ? b.studentId : null)}>
                          <CallResultForm studentId={b.studentId} kind="debt" today={calls.today} workOff={calls.workOff} amount={b.amount} onClose={() => setOpen(null)} />
                        </ResultToggle>
                      )
                    }
                  />
                ))}
            </ul>
          )}
          {rowsCount > limit && (
            <button className="sx-btn self-center" onClick={() => setLimit(limit + PAGE)}>
              {t('more', { n: Math.min(PAGE, rowsCount - limit) })}
            </button>
          )}
          <p className="text-xs text-au-faint">{t('queueNote')}</p>
        </section>

        <Results calls={calls} onOpenStudent={onOpenStudent} />
      </div>
    </div>
  );
}

function Kpi({ label, value, sub, tone = 'ink', children }: { label: string; value: number | string; sub: string; tone?: 'ink' | 'ok' | 'warn' | 'bad'; children?: React.ReactNode }) {
  return (
    <div className="sx-card sx-stat min-w-0 px-4 py-3.5 sm:px-5">
      <div className="l">{label}</div>
      <div className={cn('v !mt-1', tone === 'ok' ? 'text-au-ok' : tone === 'warn' ? 'text-au-accent-text' : tone === 'bad' ? 'text-au-bad' : 'text-au-ink')}>{value}</div>
      {children}
      <div className="d">{sub}</div>
    </div>
  );
}

function WhenBadge({ due, today }: { due: string; today: string }) {
  const L = useCallLabels();
  const w = planWhen(L, due, today);
  return <span className={cn('sx-pl', w.tone)}>{w.text}</span>;
}

/** One person to call: badge, name, debt, who to dial, group, lines, actions. */
function Row({
  c,
  badge,
  meta,
  lines,
  actions,
  onOpenStudent,
}: {
  c: Contactable;
  badge: React.ReactNode;
  meta?: React.ReactNode;
  lines: string[];
  actions?: React.ReactNode;
  onOpenStudent?: (id: string) => void;
}) {
  const { t } = useCallLabels();
  return (
    <li className="rounded-xl border border-au-line bg-au-card px-3 py-2.5 sm:px-3.5">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        {badge}
        {meta}
        <span className="flex-1" />
        {c.amount > 0 && <b className="tabular-nums text-sm text-au-bad">−{formatUZS(c.amount)}</b>}
      </div>
      <div className="mt-1.5 flex items-start gap-3">
        <div className="min-w-0 flex-1">
          {onOpenStudent ? (
            <button className="text-left font-bold text-au-ink hover:underline" onClick={() => onOpenStudent(c.studentId)}>
              {c.name}
            </button>
          ) : (
            <b className="text-au-ink">{c.name}</b>
          )}
          <div className="text-xs text-au-muted">{[c.who || (c.phone ? '' : t('noPhone')), c.phone, c.group].filter(Boolean).join(' · ')}</div>
          {lines.filter(Boolean).map((l, i) => (
            <div key={i} className="mt-0.5 text-xs text-au-faint">
              {l}
            </div>
          ))}
        </div>
        {c.phone && (
          <a href={`tel:${c.phone.replace(/[^\d+]/g, '')}`} className="sx-btn !size-11 shrink-0 !p-0" aria-label={t('dial', { p: c.phone })} title={c.phone}>
            <Phone className="size-4" aria-hidden />
          </a>
        )}
      </div>
      {actions}
    </li>
  );
}

function DebtRow({
  d,
  today,
  canEdit,
  workOff,
  open,
  setOpen,
  onOpenStudent,
}: {
  d: DebtItem;
  today: string;
  canEdit: boolean;
  workOff: WorkOff;
  open: boolean;
  setOpen: (v: boolean) => void;
  onOpenStudent?: (id: string) => void;
}) {
  const L = useCallLabels();
  const { t } = L;
  const state =
    d.state === 'due'
      ? { text: t('st.due'), tone: 'bad' }
      : d.state === 'planDue'
        ? planWhen(L, d.plan!.due, today)
        : d.state === 'broken'
          ? { text: t('st.broken', { d: L.day(d.last!.promised!) }), tone: 'bad' }
          : d.state === 'plan'
            ? { text: t('st.plan', { d: L.weekday(d.plan!.due) }), tone: 'info' }
            : d.state === 'promise'
              ? { text: t('st.promise', { d: L.day(d.last!.promised!) }), tone: 'warn' }
              : { text: t('st.calledToday'), tone: 'ok' };
  return (
    <Row
      c={d}
      onOpenStudent={onOpenStudent}
      badge={<span className={cn('inline-flex h-[22px] items-center rounded-md px-2 text-[11px] font-bold', BUCKET_TONE[d.bucket])}>{t('daysLate', { n: d.days })}</span>}
      meta={<span className={cn('sx-pl', state.tone)}>{state.text}</span>}
      lines={[L.lastLine(d.last, d.attempts)]}
      actions={
        canEdit && (
          <ResultToggle open={open} setOpen={setOpen}>
            <CallResultForm studentId={d.studentId} kind="debt" today={today} workOff={workOff} amount={d.amount} planId={d.plan?.id ?? null} onClose={() => setOpen(false)} />
          </ResultToggle>
        )
      }
    />
  );
}

function ResultToggle({ open, setOpen, children }: { open: boolean; setOpen: (v: boolean) => void; children: React.ReactNode }) {
  const { t } = useCallLabels();
  return (
    <>
      {!open && (
        <div className="mt-2 flex">
          <button className="sx-btn primary min-h-[44px] w-full sm:w-auto" onClick={() => setOpen(true)}>
            <PhoneCall className="size-4" aria-hidden /> {t('write')}
          </button>
        </div>
      )}
      {open && <div className="mt-2">{children}</div>}
    </>
  );
}

/** Planned call: «Natijani yozish», «Ko'chirish», «Bekor qilish» — each with undo. */
function PlanActions({ plan, studentId, today, workOff, amount, open, setOpen, onChanged }: { plan: PlanInfo; studentId: string; today: string; workOff: WorkOff; amount: number; open: boolean; setOpen: (v: boolean) => void; onChanged?: () => void }) {
  const L = useCallLabels();
  const { t } = L;
  const { errText } = useOpsMeta();
  const router = useRouter();
  const [mode, setMode] = useState<'result' | 'move' | null>(open ? 'result' : null);
  const [day, setDay] = useState(plan.due >= today ? plan.due : today);
  const [pending, start] = useTransition();
  const fail = (e: string) => toast.error(e === 'planGone' ? t('err.planGone') : e === 'badDate' ? t('err.badDate') : e === 'duplicate' ? t('err.duplicate') : errText(e));
  const changed = () => {
    onChanged?.();
    router.refresh();
  };
  const move = () =>
    start(async () => {
      const r = await moveCallPlanAction({ planId: plan.id, dueDay: day });
      if (r.error) return void fail(r.error);
      setMode(null);
      toast.success(t('moved', { d: L.weekday(day) }), async () => {
        const u = await restoreCallPlanDayAction({ planId: plan.id, dueDay: r.prevDue! });
        if (u.error) return void fail(u.error);
        toast.success(t('undone'));
        changed();
      });
      changed();
    });
  const cancel = () =>
    start(async () => {
      const r = await cancelCallPlanAction(plan.id);
      if (r.error) return void fail(r.error);
      toast.success(t('cancelled'), async () => {
        const u = await reopenCallPlanAction(plan.id);
        if (u.error) return void fail(u.error);
        toast.success(t('undone'));
        changed();
      });
      changed();
    });
  const show = open && mode === 'result' ? 'result' : mode === 'move' ? 'move' : null;
  return (
    <div className="mt-2 flex flex-col gap-2">
      {show === null && (
        <div className="flex flex-wrap gap-2">
          <button className="sx-btn primary min-h-[44px] flex-1 sm:flex-none" onClick={() => { setMode('result'); setOpen(true); }}>
            <PhoneCall className="size-4" aria-hidden /> {t('doneWrite')}
          </button>
          <button className="sx-btn min-h-[44px]" onClick={() => setMode('move')}>
            <CalendarClock className="size-4" aria-hidden /> {t('move')}
          </button>
          <button className="sx-btn min-h-[44px] text-au-bad" disabled={pending} onClick={cancel}>
            <X className="size-4" aria-hidden /> {t('cancel')}
          </button>
        </div>
      )}
      {show === 'move' && (
        <div className="flex flex-wrap items-end gap-2 rounded-xl border border-au-line bg-au-card-2/60 p-3">
          <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-au-muted">
            {t('newDay')}
            <input type="date" className="sx-inp min-h-[44px]" min={today} max={addDaysToKey(today, 180)} value={day} onChange={(e) => setDay(e.target.value)} />
          </label>
          <QuickDays today={today} workOff={workOff} set={setDay} />
          <div className="flex gap-2">
            <button className="sx-btn primary min-h-[44px]" disabled={pending || !day || day < today} onClick={move}>
              {t('save')}
            </button>
            <button className="sx-btn min-h-[44px]" onClick={() => setMode(null)}>
              {t('back')}
            </button>
          </div>
        </div>
      )}
      {show === 'result' && (
        <CallResultForm
          studentId={studentId}
          kind={plan.kind}
          today={today}
          workOff={workOff}
          amount={amount}
          planId={plan.id}
          onClose={() => {
            setMode(null);
            setOpen(false);
          }}
          onSaved={onChanged}
        />
      )}
    </div>
  );
}

/** «Ertaga», «+3 kun», «+1 hafta» — each moved to a working day. */
function QuickDays({ today, workOff, set }: { today: string; workOff: WorkOff; set: (d: string) => void }) {
  const { t, weekday } = useCallLabels();
  const off = offTesterOf(workOff);
  const fwd = (n: number) => {
    let d = addDaysToKey(today, n);
    for (let i = 0; i < 14 && off(d); i++) d = addDaysToKey(d, 1);
    return d;
  };
  const opts: [string, string][] = [
    [t('qTomorrow'), fwd(1)],
    [t('q3'), fwd(3)],
    [t('qWeek'), fwd(7)],
  ];
  return (
    <div className="flex flex-wrap gap-1.5">
      {opts.map(([n, d]) => (
        <button key={n} type="button" className="sx-chipb min-h-[36px]" title={weekday(d)} onClick={() => set(d)}>
          {n}
        </button>
      ))}
    </div>
  );
}

/**
 * «Natijani yozish»: result chips, promised day, next call day (filled by the
 * rule, editable), note. Saves with logCallAction; the toast can undo it.
 */
export function CallResultForm({
  studentId,
  kind: kind0,
  today,
  workOff = DEFAULT_WORK_OFF,
  amount = 0,
  planId = null,
  pickKind = false,
  onClose,
  onSaved,
}: {
  studentId: string;
  kind: CallKind;
  today: string;
  workOff?: WorkOff;
  amount?: number;
  planId?: string | null;
  /** Card: the kind can be picked (debt, attendance, …). */
  pickKind?: boolean;
  onClose: () => void;
  onSaved?: () => void;
}) {
  const L = useCallLabels();
  const { t } = L;
  const { errText } = useOpsMeta();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [kind, setKind] = useState<CallKind>(kind0);
  const [result, setResult] = useState<CallResult | null>(null);
  const [promised, setPromised] = useState('');
  const [next, setNext] = useState('');
  const [nextTouched, setNextTouched] = useState(false);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const off = useMemo(() => offTesterOf(workOff), [workOff]);
  const choices = kind === 'debt' ? CALL_RESULTS : NON_DEBT_RESULTS;

  const ruleNext = (r: CallResult | null, p: string) => (r ? (autoNextCallDay(r, r === 'promised' ? p || null : null, today, off) ?? '') : '');
  const pick = (r: CallResult) => {
    setResult(r);
    setErr('');
    if (!nextTouched) setNext(ruleNext(r, promised));
  };
  const setPromise = (p: string) => {
    setPromised(p);
    if (!nextTouched && result === 'promised') setNext(ruleNext('promised', p));
  };

  const save = () => {
    if (!result) return setErr(t('err.pickResult'));
    if (result === 'promised' && !promised) return setErr(t('err.pickPromise'));
    if ((promised && result === 'promised' && promised < today) || (next && next < today)) return setErr(t('err.badDate'));
    start(async () => {
      const r = await logCallAction({ studentId, kind, result, promisedDate: result === 'promised' ? promised : null, nextCallDay: next || null, note, planId });
      if (r.error) {
        toast.error(r.error === 'planGone' ? t('err.planGone') : r.error === 'badDate' ? t('err.badDate') : errText(r.error));
        if (r.error === 'planGone') router.refresh();
        return;
      }
      const callId = r.callId!;
      toast.success(r.nextCallDay ? t('savedNext', { d: L.weekday(r.nextCallDay) }) : t('saved'), async () => {
        const u = await undoCallAction(callId);
        if (u.error) return void toast.error(u.error === 'tooOld' ? t('err.tooOld') : u.error === 'duplicate' ? t('err.duplicate') : errText(u.error));
        toast.success(t('undone'));
        onSaved?.();
        router.refresh();
      });
      onClose();
      onSaved?.();
      router.refresh();
    });
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl border border-au-accent/50 bg-au-accent-soft/50 p-3">
      {pickKind && (
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('kindLabel')}>
          {CALL_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              role="radio"
              aria-checked={kind === k}
              className={cn('sx-chipb min-h-[36px]', kind === k && 'on')}
              onClick={() => {
                setKind(k);
                if (result && k !== 'debt' && !NON_DEBT_RESULTS.includes(result)) setResult(null);
              }}
            >
              {L.KIND[k]}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-semibold text-au-muted">
          {t('resultLabel')}
          {kind === 'debt' && amount > 0 ? ` · ${t('debtNow', { s: formatUZS(amount) })}` : ''}
        </span>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3" role="radiogroup" aria-label={t('resultLabel')}>
          {choices.map((r) => (
            <button
              key={r}
              type="button"
              role="radio"
              aria-checked={result === r}
              className={cn('sx-chipb !h-auto min-h-[44px] whitespace-normal py-1.5 text-left leading-tight', result === r && 'on')}
              onClick={() => pick(r)}
            >
              {t(`res.${r}`)}
            </button>
          ))}
        </div>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        {result === 'promised' && (
          <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-au-muted">
            {t('promiseDay')}
            <input type="date" className="sx-inp min-h-[44px]" min={today} max={addDaysToKey(today, 120)} value={promised} onChange={(e) => setPromise(e.target.value)} />
          </label>
        )}
        {result && result !== 'paid' && (
          <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-au-muted">
            {t('nextDay')}
            <input
              type="date"
              className="sx-inp min-h-[44px]"
              min={today}
              max={addDaysToKey(today, 180)}
              value={next}
              onChange={(e) => {
                setNext(e.target.value);
                setNextTouched(true);
              }}
            />
            <span className="font-normal text-au-faint">{next ? `${L.weekday(next)}${nextTouched ? '' : ` · ${t('byRule')}`}` : t('noNext')}</span>
          </label>
        )}
      </div>
      <label className="flex flex-col gap-1 text-xs font-semibold text-au-muted">
        {t('note')}
        <input className="sx-inp min-h-[44px]" maxLength={500} value={note} placeholder={t('notePh')} onChange={(e) => setNote(e.target.value)} />
      </label>
      {err && <div className="text-xs font-semibold text-au-bad" role="alert">{err}</div>}
      <div className="flex flex-wrap gap-2">
        <button className="sx-btn primary min-h-[44px] flex-1 sm:flex-none" disabled={pending} onClick={save}>
          {pending ? t('saving') : t('save')}
        </button>
        <button className="sx-btn min-h-[44px]" onClick={onClose}>
          {t('back')}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Results
// ---------------------------------------------------------------------------

function Results({ calls, onOpenStudent }: { calls: CallsData; onOpenStudent?: (id: string) => void }) {
  const L = useCallLabels();
  const { t } = L;
  const [f, setF] = useState<ResFilter>('all');
  const [limit, setLimit] = useState(PAGE);
  const counts = useMemo(() => {
    const c: Record<ResFilter, number> = { all: calls.results.length, paid: 0, promised: 0, no_answer: 0, refused: 0, other: 0 };
    for (const r of calls.results) c[resGroup(r.result)]++;
    return c;
  }, [calls.results]);
  const list = f === 'all' ? calls.results : calls.results.filter((r) => resGroup(r.result) === f);
  const max = Math.max(1, ...calls.week.map((w) => Object.values(w.counts).reduce((a, b) => a + b, 0)));
  const weekTotal = calls.week.reduce((a, w) => a + Object.values(w.counts).reduce((x, y) => x + y, 0), 0);

  return (
    <section className="sx-card flex min-w-0 flex-col gap-3 px-4 py-[18px] sm:px-5" aria-label={t('results')}>
      <div className="sx-h !mb-0">
        <h3>{t('results')}</h3>
        <small>{t('resultsSub', { n: weekTotal })}</small>
      </div>

      {/* 7 kun: natijalar ustun-diagrammasi */}
      <div className="flex flex-col gap-2">
        <div className="grid h-28 grid-cols-7 items-end gap-1.5" role="img" aria-label={t('weekChart', { n: weekTotal })}>
          {calls.week.map((w) => {
            const sum = Object.values(w.counts).reduce((a, b) => a + b, 0);
            return (
              <div key={w.day} className="flex h-full flex-col items-center justify-end gap-1" title={`${L.weekday(w.day)}: ${sum}`}>
                <span className="text-[10px] tabular-nums text-au-faint">{sum || ''}</span>
                <div className="flex w-full max-w-7 flex-col-reverse overflow-hidden rounded-md bg-au-card-2" style={{ height: `${Math.max(4, (sum / max) * 100)}%` }}>
                  {CALL_RESULTS.map((r) =>
                    w.counts[r] ? <i key={r} className={cn('block w-full', RESULT_BAR[r])} style={{ height: `${(w.counts[r] / sum) * 100}%` }} /> : null,
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="grid grid-cols-7 gap-1.5 text-center text-[10px] text-au-faint">
          {calls.week.map((w) => (
            <span key={w.day} className={cn(w.day === calls.today && 'font-bold text-au-ink')}>
              {w.day === calls.today ? t('today') : L.weekday(w.day).split(/[ ,]/)[0]}
            </span>
          ))}
        </div>
        <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-au-muted">
          {CALL_RESULTS.map((r) => (
            <span key={r} className="inline-flex items-center gap-1">
              <i className={cn('inline-block size-2.5 rounded-sm', RESULT_BAR[r])} /> {t(`res.${r}`)}
            </span>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {RES_FILTERS.map((r) => (
          <button key={r} className={cn('sx-chipb min-h-[36px]', f === r && 'on')} onClick={() => { setF(r); setLimit(PAGE); }}>
            {t(`f.${r}`)} <span className="ml-1 tabular-nums opacity-70">{counts[r]}</span>
          </button>
        ))}
      </div>

      {list.length === 0 ? (
        <div className="sx-empty">{calls.results.length ? t('emptyFilter') : t('emptyResults')}</div>
      ) : (
        <ul className="flex flex-col">
          {list.slice(0, limit).map((r) => (
            <li key={r.id} className="flex flex-col gap-0.5 border-b border-au-line py-2.5 last:border-b-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className={cn('sx-pl', RESULT_TONE[r.result])}>{t(`res.${r.result}`)}</span>
                {r.kind !== 'debt' && <span className="sx-pl mute">{L.KIND[r.kind]}</span>}
                {onOpenStudent ? (
                  <button className="min-w-0 truncate text-left text-sm font-bold text-au-ink hover:underline" onClick={() => onOpenStudent(r.studentId)}>
                    {r.name}
                  </button>
                ) : (
                  <b className="text-sm text-au-ink">{r.name}</b>
                )}
              </div>
              {(r.note || r.promised || r.next) && (
                <div className="text-xs text-au-muted">
                  {[r.promised && t('promiseTo', { d: L.day(r.promised) }), r.note, r.next && t('nextOn', { d: L.day(r.next) })].filter(Boolean).join(' · ')}
                </div>
              )}
              <div className="text-[11px] text-au-faint">
                {when(r.at)} · {r.actor || '—'}
              </div>
            </li>
          ))}
        </ul>
      )}
      {list.length > limit && (
        <button className="sx-btn self-center" onClick={() => setLimit(limit + PAGE)}>
          {t('more', { n: Math.min(PAGE, list.length - limit) })}
        </button>
      )}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Student card: «Qo'ng'iroq kuni»
// ---------------------------------------------------------------------------

export type CardPlan = { id: string; kind: string; due: string; note: string; origin: string; status: 'planned' | 'done' | 'cancelled'; closedAt: string | null; by: string };

/**
 * The «Qo'ng'iroq kuni» block at the top of the student card: the next planned
 * call (day, weekday, kind, status) with «Qilindi — natija yozish»,
 * «Ko'chirish», «Bekor qilish»; «Rejalashtirish» when nothing is planned.
 */
export function CallDayBlock({
  studentId,
  plans,
  today,
  canEdit,
  debt,
  onChanged,
  workOff = DEFAULT_WORK_OFF,
}: {
  studentId: string;
  plans: CardPlan[] | null;
  today: string;
  canEdit: boolean;
  /** Current debt in so'm (0 when not owing). */
  debt: number;
  onChanged: () => void;
  /** The CEO's work calendar, so quick days and the next call day skip real days off. */
  workOff?: WorkOff;
}) {
  const L = useCallLabels();
  const { t } = L;
  const { errText } = useOpsMeta();
  const router = useRouter();
  const [mode, setMode] = useState<'result' | 'plan' | null>(null);
  const [planOpen, setPlanOpen] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [kind, setKind] = useState<CallKind>(debt > 0 ? 'debt' : 'checkin');
  const [day, setDay] = useState('');
  const [note, setNote] = useState('');
  const open = (plans ?? []).filter((p) => p.status === 'planned');
  const lastDone = (plans ?? []).find((p) => p.status === 'done');

  const plan = () =>
    start(async () => {
      if (!day || day < today) return void toast.error(t('err.badDate'));
      const r = await planCallAction({ studentId, kind, dueDay: day, note });
      if (r.error) return void toast.error(r.error === 'badDate' ? t('err.badDate') : r.error === 'duplicate' ? t('err.duplicate') : errText(r.error));
      const planId = r.planId!;
      const prev = r.prev;
      toast.success(t('planned', { d: L.weekday(day) }), async () => {
        const u = prev ? await restoreCallPlanDayAction({ planId, dueDay: prev.due }) : await cancelCallPlanAction(planId);
        if (u.error) return void toast.error(errText(u.error));
        toast.success(t('undone'));
        onChanged();
        router.refresh();
      });
      setMode(null);
      setDay('');
      setNote('');
      onChanged();
      router.refresh();
    });

  return (
    <section className="flex flex-col gap-2.5 rounded-2xl border border-au-line bg-au-card-2/50 p-3.5" aria-label={t('callDay')}>
      <div className="flex flex-wrap items-center gap-2">
        <CalendarClock className="size-4 text-au-accent-text" aria-hidden />
        <b className="text-sm text-au-ink">{t('callDay')}</b>
        <span className="flex-1" />
        {plans === null && <span className="text-xs text-au-faint">…</span>}
      </div>

      {plans !== null && open.length === 0 && (
        <div className="text-sm text-au-muted">
          {debt > 0 ? <span className="font-semibold text-au-bad">{t('st.due')}</span> : t('nonePlanned')}
          {lastDone?.closedAt && <span className="block text-xs text-au-faint">{t('lastDone', { d: when(lastDone.closedAt), b: lastDone.by || '—' })}</span>}
        </div>
      )}

      {open.map((p) => {
        const w = planWhen(L, p.due, today);
        const status = daysBetween(p.due, today) > 0 ? w.text : daysBetween(p.due, today) === 0 ? t('today') : t('stPlanned');
        return (
          <div key={p.id} className="rounded-xl border border-au-line bg-au-card p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <b className="text-base text-au-ink">{L.weekday(p.due)}</b>
              <span className={cn('sx-pl', w.tone)}>{status}</span>
              <span className="sx-pl mute">{L.KIND[p.kind as CallKind] ?? p.kind}</span>
            </div>
            {(p.note || p.origin !== 'manual') && (
              <div className="mt-1 text-xs text-au-muted">{[p.origin !== 'manual' ? t(`origin.${p.origin}`) : '', p.note].filter(Boolean).join(' · ')}</div>
            )}
            {canEdit && (
              <PlanActions
                plan={{ id: p.id, kind: p.kind as CallKind, due: p.due, note: p.note, origin: p.origin as PlanInfo['origin'] }}
                studentId={studentId}
                today={today}
                workOff={workOff}
                amount={debt}
                open={planOpen === p.id}
                setOpen={(v) => setPlanOpen(v ? p.id : null)}
                onChanged={onChanged}
              />
            )}
          </div>
        );
      })}

      {canEdit && plans !== null && mode === null && (
        <div className="flex flex-wrap gap-2">
          <button className={cn('sx-btn min-h-[44px]', open.length === 0 && 'primary')} onClick={() => setMode('result')}>
            <PhoneCall className="size-4" aria-hidden /> {t('write')}
          </button>
          <button className="sx-btn min-h-[44px]" onClick={() => setMode('plan')}>
            <CalendarClock className="size-4" aria-hidden /> {t('plan')}
          </button>
        </div>
      )}
      {mode === 'result' && (
        <CallResultForm studentId={studentId} kind={debt > 0 ? 'debt' : 'checkin'} pickKind today={today} workOff={workOff} amount={debt} onClose={() => setMode(null)} onSaved={onChanged} />
      )}
      {mode === 'plan' && (
        <div className="flex flex-col gap-2.5 rounded-xl border border-au-accent/50 bg-au-accent-soft/50 p-3">
          <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('kindLabel')}>
            {CALL_KINDS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={kind === k} className={cn('sx-chipb min-h-[36px]', kind === k && 'on')} onClick={() => setKind(k)}>
                {L.KIND[k]}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-0 flex-col gap-1 text-xs font-semibold text-au-muted">
              {t('planDay')}
              <input type="date" className="sx-inp min-h-[44px]" min={today} max={addDaysToKey(today, 180)} value={day} onChange={(e) => setDay(e.target.value)} />
            </label>
            <QuickDays today={today} workOff={workOff} set={setDay} />
          </div>
          {open.some((p) => p.kind === kind) && <div className="text-xs text-au-info">{t('replacesOpen')}</div>}
          <label className="flex flex-col gap-1 text-xs font-semibold text-au-muted">
            {t('note')}
            <input className="sx-inp min-h-[44px]" maxLength={300} value={note} placeholder={t('planNotePh')} onChange={(e) => setNote(e.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button className="sx-btn primary min-h-[44px]" disabled={pending || !day} onClick={plan}>
              {t('plan')}
            </button>
            <button className="sx-btn min-h-[44px]" onClick={() => setMode(null)}>
              {t('back')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
