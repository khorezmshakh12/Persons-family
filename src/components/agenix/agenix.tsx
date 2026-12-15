'use client';

import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { useTranslations } from 'next-intl';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowUp, Check, Loader2, RotateCcw, Settings, X } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { getAgenixStatusAction, type AgenixStatus } from '@/lib/actions/agenix';
import { AgenixText } from './agenix-text';
import {
  CLICK_GUARD_MS,
  isDrag,
  nearestCorner,
  neighbourCorner,
  readCorner,
  serverCorner,
  subscribeCorner,
  writeCorner,
} from './agenix-corner';

/** The snap into a corner: a soft spring with a little overshoot. */
const SNAP = 'transform 460ms cubic-bezier(.22,1.28,.36,1), opacity .2s ease';
const noop = () => () => {};

/**
 * Agenix — the AI assistant in the bottom-right corner of every page. It
 * reads (and, if the CEO allowed it, changes) site data within the person's
 * own permissions, through /api/agenix. The conversation lives in this tab
 * (sessionStorage) and is sent back each turn.
 *
 * The button can be dragged (mouse, touch, pen) or moved with Alt+Arrow to
 * any of the four corners; it snaps to the nearest one and the panel opens
 * from that corner. Resting positions are pure CSS (data-corner), so resize
 * and rotation keep it in place; only the drag/snap itself uses transform.
 */

type Block = { type: string; text?: string; id?: string; name?: string; input?: Record<string, unknown> };
type ApiMsg = { role: 'user' | 'assistant'; content: string | Block[] };
type Call = { id: string; name: string; input: Record<string, unknown> };
type View = { role: 'user' | 'assistant'; text: string };

const STORE = 'agenix:v1';
/** What the server said about each pending change (names, sums) — by call id. */
const ABOUT = 'agenix:about';
type About = Record<string, { money?: boolean; lines?: [string, string][] }>;
const ENDPOINT = '/staff/api/agenix';
const SUGGESTIONS = ['tasks', 'checklist', 'goals', 'find'] as const;
/** The CEO's assistant does the CEO's work (owner, 2026-12-11). */
const CEO_SUGGESTIONS = ['ceoToday', 'ceoPayroll', 'ceoDebtors', 'ceoStars'] as const;
/** Fields of a change worth showing in the confirm card (ids are noise). */
const SHOWN = ['title', 'text', 'body', 'description', 'status', 'deadline', 'period', 'done', 'priority'];

function toView(history: ApiMsg[]): View[] {
  const out: View[] = [];
  for (const m of history) {
    if (m.role === 'user') {
      if (typeof m.content === 'string') out.push({ role: 'user', text: m.content });
      continue;
    }
    const text = typeof m.content === 'string' ? m.content : m.content.filter((b) => b.type === 'text').map((b) => b.text ?? '').join('');
    if (!text.trim()) continue;
    const prev = out[out.length - 1];
    if (prev?.role === 'assistant') prev.text += `\n\n${text}`;
    else out.push({ role: 'assistant', text });
  }
  return out;
}

function loadAbout(): About {
  try {
    const v = JSON.parse(sessionStorage.getItem(ABOUT) ?? '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
}

function load(): ApiMsg[] {
  try {
    const v = JSON.parse(sessionStorage.getItem(STORE) ?? '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

/** A conversation ending in a tool call nobody answered can't be continued. */
function pendingCalls(history: ApiMsg[]): Call[] {
  const last = history[history.length - 1];
  if (!last || last.role !== 'assistant' || typeof last.content === 'string') return [];
  return last.content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id!, name: b.name!, input: b.input ?? {} }));
}

export function AgenixMark({ className }: { className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element
  return <img src="/staff/agenix/icon.png" alt="" draggable={false} className={className} />;
}

export function Agenix() {
  const t = useTranslations('agenix');
  const reduce = useReducedMotion();
  const [open, setOpen] = useState(false);
  const [status, setStatus] = useState<AgenixStatus | null>(null);
  const [history, setHistory] = useState<ApiMsg[]>([]);
  const [about, setAbout] = useState<About>({});
  const [live, setLive] = useState('');
  const [tool, setTool] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const loaded = useRef(false);

  // ── Corner + drag ──
  // Server and hydration render the default corner (hidden); the stored one
  // and `ready` arrive together right after hydration, so nothing jumps.
  const corner = useSyncExternalStore(subscribeCorner, readCorner, serverCorner);
  const ready = useSyncExternalStore(noop, () => true, () => false);
  const [dragging, setDragging] = useState(false);
  const dock = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: number; x0: number; y0: number; moved: boolean;
    bx: number; by: number; dx: number; dy: number;
    min: [number, number]; max: [number, number];
  } | null>(null);
  const frame = useRef(0);
  const dragEndAt = useRef(0);
  const hintId = useId();

  const view = useMemo(() => toView(history), [history]);
  const confirm = busy ? [] : pendingCalls(history);

  const save = (h: ApiMsg[]) => {
    setHistory(h);
    try {
      sessionStorage.setItem(STORE, JSON.stringify(h));
    } catch {
      /* full or blocked: the chat still works in memory */
    }
  };

  const refreshStatus = useCallback(() => {
    void getAgenixStatusAction().then((s) => {
      if (!('error' in s)) setStatus(s);
    });
  }, []);

  const toggle = () => {
    // The click that ends a drag is not a tap.
    if (performance.now() - dragEndAt.current < CLICK_GUARD_MS) return;
    if (!loaded.current) {
      loaded.current = true;
      setHistory(load());
      setAbout(loadAbout());
      refreshStatus();
    }
    setOpen((o) => !o);
  };

  // Keep the newest message in view.
  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [view.length, live, tool, open, confirm.length]);

  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => field.current?.focus(), 120);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function run(messages: ApiMsg[], approve?: boolean) {
    setBusy(true);
    setError(null);
    setLive('');
    setTool(null);
    let finalHistory: ApiMsg[] | null = null;
    try {
      const res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(approve === undefined ? { messages } : { messages, approve }),
      });
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => ({}))) as { error?: string };
        // A conversation the server can't continue must not lock the chat:
        // start over with just this question (once), instead of failing forever.
        const q = messages[messages.length - 1];
        if (j.error === 'invalidInput' && approve === undefined && messages.length > 1 && q?.role === 'user') {
          const fresh: ApiMsg[] = [q];
          save(fresh);
          await run(fresh);
          return;
        }
        if (j.error === 'invalidInput' && approve !== undefined) {
          // The change it was waiting for can't be found any more: drop it.
          save(messages.slice(0, -1));
        }
        setError(j.error ?? 'failed');
        if (approve === undefined) save(messages.slice(0, -1));
        return;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const raw = buf.slice(0, nl);
          buf = buf.slice(nl + 1);
          if (!raw) continue;
          const ev = JSON.parse(raw) as {
            t: string; v?: string; name?: string; code?: string; messages?: ApiMsg[];
            calls?: { id: string; money?: boolean; lines?: [string, string][] }[];
          };
          if (ev.t === 'text') {
            setTool(null);
            setLive((s) => s + (ev.v ?? ''));
          } else if (ev.t === 'tool') {
            setLive((s) => (s ? `${s}\n\n` : s));
            setTool(ev.name ?? null);
          } else if (ev.t === 'error') setError(ev.code ?? 'failed');
          else if (ev.t === 'confirm' && ev.calls) {
            // Only the cards waiting now are worth keeping.
            const next: About = {};
            for (const c of ev.calls) next[c.id] = { money: c.money, lines: c.lines };
            setAbout(next);
            try {
              sessionStorage.setItem(ABOUT, JSON.stringify(next));
            } catch {
              /* in memory is enough */
            }
          } else if (ev.t === 'done' && ev.messages) finalHistory = ev.messages;
        }
      }
    } catch {
      setError('network');
    } finally {
      if (finalHistory) save(finalHistory);
      setLive('');
      setTool(null);
      setBusy(false);
      refreshStatus();
    }
  }

  const send = (text: string) => {
    const q = text.trim().slice(0, 4000);
    if (!q || busy || confirm.length) return;
    setInput('');
    const next: ApiMsg[] = [...history, { role: 'user', content: q }];
    save(next);
    void run(next);
  };

  const reset = () => {
    if (busy) return;
    save([]);
    setError(null);
  };

  /** Glide from where the button is drawn now (`from`) into its resting corner. */
  const settle = (from: DOMRect) => {
    const el = dock.current;
    if (!el) return;
    el.style.transition = 'none';
    el.style.transform = '';
    const rest = el.getBoundingClientRect();
    const dx = from.left - rest.left;
    const dy = from.top - rest.top;
    if (reduce || (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5)) {
      el.style.transition = '';
      return;
    }
    el.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
    void el.offsetWidth; // commit the start position before animating
    el.style.transition = SNAP;
    el.style.transform = '';
  };

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!e.isPrimary || e.button !== 0) return;
    drag.current = { id: e.pointerId, x0: e.clientX, y0: e.clientY, moved: false, bx: 0, by: 0, dx: 0, dy: 0, min: [0, 0], max: [0, 0] };
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* pointer already gone */
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    const el = dock.current;
    if (!d || !el || d.id !== e.pointerId) return;
    const dx = e.clientX - d.x0;
    const dy = e.clientY - d.y0;
    if (!d.moved) {
      if (!isDrag(dx, dy)) return;
      d.moved = true;
      // Freeze a snap still in flight: the drag starts from what is drawn.
      const seen = el.getBoundingClientRect();
      el.style.transition = 'none';
      el.style.transform = '';
      const rest = el.getBoundingClientRect();
      d.bx = seen.left - rest.left;
      d.by = seen.top - rest.top;
      // Keep the whole button on screen.
      const pad = 4;
      d.min = [pad - rest.left, pad - rest.top];
      d.max = [window.innerWidth - pad - rest.right, window.innerHeight - pad - rest.bottom];
      setDragging(true);
    }
    d.dx = Math.min(d.max[0], Math.max(d.min[0], d.bx + dx));
    d.dy = Math.min(d.max[1], Math.max(d.min[1], d.by + dy));
    if (!frame.current) {
      frame.current = requestAnimationFrame(() => {
        frame.current = 0;
        const cur = drag.current;
        if (cur?.moved && dock.current) dock.current.style.transform = `translate3d(${cur.dx}px, ${cur.dy}px, 0)`;
      });
    }
  };

  const onPointerEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    drag.current = null;
    if (!d.moved) return; // a tap: the click that follows toggles the panel
    if (frame.current) {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    }
    dragEndAt.current = performance.now();
    const el = dock.current;
    if (!el) return;
    el.style.transform = `translate3d(${d.dx}px, ${d.dy}px, 0)`;
    const at = el.getBoundingClientRect();
    const c = nearestCorner(at.left + at.width / 2, at.top + at.height / 2, window.innerWidth, window.innerHeight);
    flushSync(() => {
      setDragging(false);
      writeCorner(c);
    });
    settle(at);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (!e.altKey || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    const next = neighbourCorner(corner, e.key);
    const el = dock.current;
    if (next === corner || !el) return;
    const from = el.getBoundingClientRect();
    flushSync(() => writeCorner(next));
    settle(from);
  };

  if (status?.level === 'off') return null;
  const blocked = status && !status.configured;
  const left = status && status.limit !== null ? Math.max(0, status.limit - status.used) : null;

  return (
    <>
      <AnimatePresence>
        {open && (
          <motion.section
            key="panel"
            role="dialog"
            aria-label="Agenix"
            data-corner={corner}
            data-dragging={dragging ? '' : undefined}
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.92, y: corner[0] === 't' ? -16 : 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.94, y: corner[0] === 't' ? -12 : 12 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
            style={{ transformOrigin: `${corner[0] === 't' ? 'top' : 'bottom'} ${corner[1] === 'l' ? 'left' : 'right'}` }}
            className="agenix-panel fixed z-[56] flex flex-col overflow-hidden rounded-[22px] border border-au-line bg-au-bg text-au-ink shadow-[0_24px_80px_-20px_rgba(0,0,0,.45)]"
          >
            {/* Header: the brand on black, as in the logo. */}
            <header className="relative flex h-14 shrink-0 items-center gap-2.5 bg-black px-4 text-white">
              <AgenixMark className="size-7" />
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/staff/agenix/wordmark.png" alt="Agenix" className="h-[15px] w-auto" />
              <span className="ms-1 rounded-full border border-white/20 px-1.5 text-[10px] font-semibold tracking-wide text-white/70 uppercase">
                {status?.level === 'edit' ? t('levelEdit') : t('levelRead')}
              </span>
              <div className="flex-1" />
              <button type="button" onClick={reset} disabled={busy || history.length === 0} aria-label={t('newChat')} title={t('newChat')} className="grid size-8 place-items-center rounded-full text-white/70 transition hover:bg-white/10 hover:text-white disabled:opacity-40">
                <RotateCcw className="size-4" aria-hidden />
              </button>
              <button type="button" onClick={() => setOpen(false)} aria-label={t('close')} className="grid size-8 place-items-center rounded-full text-white/70 transition hover:bg-white/10 hover:text-white">
                <X className="size-4" aria-hidden />
              </button>
              <span aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-[var(--agenix-green)] to-transparent opacity-70" />
            </header>

            <div ref={scroller} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-4 py-4 text-[14px] leading-[1.55]">
              {view.length === 0 && !busy && (
                <div className="flex flex-1 flex-col justify-center gap-4 py-4">
                  <span className="agenix-hero grid size-14 place-items-center rounded-2xl bg-black">
                    <AgenixMark className="size-9" />
                  </span>
                  <div className="flex flex-col gap-1.5">
                    <p className="text-lg font-bold tracking-tight">{t('hello')}</p>
                    <p className="text-sm text-au-muted">{blocked ? (status?.isCeo ? t('notConfiguredCeo') : t('notConfigured')) : status?.isCeo ? t('introCeo') : t('intro')}</p>
                  </div>
                  {blocked && status?.isCeo && (
                    <Link href="/settings?s=ai" onClick={() => setOpen(false)} className="inline-flex w-fit items-center gap-1.5 rounded-full bg-black px-3.5 py-2 text-sm font-semibold text-white">
                      <Settings className="size-4" aria-hidden />
                      {t('openSettings')}
                    </Link>
                  )}
                  {!blocked && (
                    <div className="flex flex-wrap gap-2">
                      {(status?.isCeo ? CEO_SUGGESTIONS : SUGGESTIONS).map((s) => (
                        <button key={s} type="button" onClick={() => send(t(`suggest.${s}`))} className="rounded-full border border-au-line bg-au-card px-3 py-1.5 text-[13px] font-medium text-au-ink transition hover:border-[var(--agenix-green)] hover:bg-au-card-2">
                          {t(`suggest.${s}`)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {view.map((m, i) =>
                m.role === 'user' ? (
                  <div key={i} className="ms-10 self-end rounded-[18px] rounded-br-md bg-au-ink px-3.5 py-2 whitespace-pre-wrap text-au-bg">
                    {m.text}
                  </div>
                ) : (
                  <div key={i} className="flex gap-2.5">
                    <span className="mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-black">
                      <AgenixMark className="size-4" />
                    </span>
                    <div className="min-w-0 flex-1 text-au-ink">
                      <AgenixText text={m.text} />
                    </div>
                  </div>
                ),
              )}

              {busy && (
                <div className="flex gap-2.5">
                  <span className="agenix-think mt-0.5 grid size-6 shrink-0 place-items-center rounded-full bg-black">
                    <AgenixMark className="size-4" />
                  </span>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    {live && <AgenixText text={live} />}
                    {(tool || !live) && (
                      <p className="flex items-center gap-2 text-[13px] text-au-muted">
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                        {tool ? (t.has(`tools.${tool}`) ? t(`tools.${tool}`) : t('tools.other')) : t('thinking')}
                      </p>
                    )}
                  </div>
                </div>
              )}

              {confirm.length > 0 && (
                <div className="flex flex-col gap-3 rounded-2xl border border-au-line bg-au-card p-3.5">
                  <p className="text-sm font-semibold">{t('confirmTitle')}</p>
                  <ul className="flex flex-col gap-2">
                    {confirm.map((c) => (
                      <li
                        key={c.id}
                        className={`rounded-xl px-3 py-2 text-[13px] ${about[c.id]?.money ? 'border border-au-accent bg-au-accent-soft' : 'bg-au-card-2'}`}
                      >
                        <p className="font-semibold">
                          {about[c.id]?.money ? `${t('money')} · ` : ''}
                          {t.has(`actions.${c.name}`) ? t(`actions.${c.name}`) : c.name}
                        </p>
                        {about[c.id]?.lines?.length
                          ? about[c.id]!.lines!.map(([k, v], i) => (
                              <p key={`${k}${i}`} className="text-au-muted">
                                <span className="text-au-ink">{t.has(`fields.${k}`) ? t(`fields.${k}`) : k}:</span> {v}
                              </p>
                            ))
                          : Object.entries(c.input)
                          .filter(([k, v]) => SHOWN.includes(k) && v !== '' && v !== null && v !== undefined)
                          .map(([k, v]) => (
                            <p key={k} className="text-au-muted">
                              <span className="text-au-ink">{t.has(`fields.${k}`) ? t(`fields.${k}`) : k}:</span> {String(v).slice(0, 300)}
                            </p>
                          ))}
                      </li>
                    ))}
                  </ul>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void run(history, true)} className="inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-full bg-black text-sm font-semibold text-white transition active:scale-[.97]">
                      <Check className="size-4 text-[var(--agenix-green)]" aria-hidden />
                      {t('approve')}
                    </button>
                    <button type="button" onClick={() => void run(history, false)} className="inline-flex h-9 flex-1 items-center justify-center rounded-full border border-au-line text-sm font-semibold text-au-ink transition hover:bg-au-card-2 active:scale-[.97]">
                      {t('decline')}
                    </button>
                  </div>
                </div>
              )}

              {error && (
                <p role="alert" className="rounded-xl bg-au-bad-soft px-3 py-2 text-[13px] text-au-bad">
                  {t.has(`err.${error}`) ? t(`err.${error}`) : t('err.failed')}
                </p>
              )}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                send(input);
              }}
              className="shrink-0 border-t border-au-line bg-au-card px-3 pt-2.5 pb-2"
            >
              <div className="flex items-end gap-2 rounded-2xl border border-au-line bg-au-bg px-3 py-1.5 transition focus-within:border-[var(--agenix-green)]">
                <textarea
                  ref={field}
                  rows={1}
                  value={input}
                  maxLength={4000}
                  disabled={!!blocked || confirm.length > 0}
                  onChange={(e) => {
                    setInput(e.target.value);
                    e.target.style.height = 'auto';
                    e.target.style.height = `${Math.min(e.target.scrollHeight, 140)}px`;
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      send(input);
                    }
                  }}
                  placeholder={confirm.length ? t('confirmFirst') : t('placeholder')}
                  className="max-h-[140px] min-h-[34px] flex-1 resize-none bg-transparent py-1.5 text-[14px] text-au-ink outline-none placeholder:text-au-muted disabled:opacity-60"
                />
                <button
                  type="submit"
                  disabled={busy || !input.trim() || !!blocked || confirm.length > 0}
                  aria-label={t('send')}
                  className="mb-0.5 grid size-8 shrink-0 place-items-center rounded-full bg-black text-white transition active:scale-90 disabled:opacity-30"
                >
                  {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ArrowUp className="size-4" aria-hidden />}
                </button>
              </div>
              <p className="mt-1.5 flex justify-between px-1 text-[11px] text-au-muted">
                <span>{t('footer')}</span>
                {left !== null && <span className="tabular-nums">{t('left', { n: left })}</span>}
              </p>
            </form>
          </motion.section>
        )}
      </AnimatePresence>

      {/* The corner button. The dock is placed by CSS per corner and only
          carries the drag/snap transform; the button inside keeps its own
          hover/tap scale. */}
      <div
        ref={dock}
        data-corner={corner}
        data-ready={ready ? '' : undefined}
        data-dragging={dragging ? '' : undefined}
        className="agenix-dock"
      >
        <motion.button
          type="button"
          onClick={toggle}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
          onKeyDown={onKeyDown}
          aria-label={open ? t('close') : t('open')}
          aria-expanded={open}
          aria-describedby={hintId}
          whileHover={reduce || dragging ? undefined : { scale: 1.06 }}
          whileTap={reduce ? undefined : { scale: 0.92 }}
          className="agenix-fab relative grid size-14 place-items-center rounded-full bg-black shadow-[0_10px_30px_-8px_rgba(0,0,0,.55)]"
        >
          <span aria-hidden className="agenix-halo pointer-events-none absolute inset-0 rounded-full" />
          <AnimatePresence mode="wait" initial={false}>
            {open ? (
              <motion.span key="x" initial={{ rotate: -90, opacity: 0 }} animate={{ rotate: 0, opacity: 1 }} exit={{ rotate: 90, opacity: 0 }} transition={{ duration: 0.18 }}>
                <X className="size-6 text-white" aria-hidden />
              </motion.span>
            ) : (
              <motion.span key="logo" initial={{ scale: 0.6, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0.6, opacity: 0 }} transition={{ duration: 0.18 }}>
                <AgenixMark className="agenix-spin size-9" />
              </motion.span>
            )}
          </AnimatePresence>
        </motion.button>
        <span id={hintId} className="sr-only">
          {t('dragHint')}
        </span>
      </div>
    </>
  );
}
