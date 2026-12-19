'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useTranslations } from 'next-intl';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { ArrowUpRight, X } from 'lucide-react';
import { BTN_PRIMARY, CARD_INTERACTIVE, CHIP_ACCENT, SURFACE_CARD } from '@/lib/glass';
import { cn } from '@/lib/utils';

/** Subtle concentric Aurora rings — same visual DNA as HeroBanner's HeroDeco,
 * painted purely with `var(--au-accent)` so every theme adapts automatically. */
function ManifestoRings({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 400 400"
      fill="none"
      stroke="var(--au-accent)"
      aria-hidden
      className={cn('pointer-events-none select-none', className)}
    >
      <circle cx="200" cy="200" r="76" strokeOpacity="0.45" />
      <circle cx="200" cy="200" r="120" strokeOpacity="0.3" />
      <circle cx="200" cy="200" r="160" strokeOpacity="0.18" />
      <circle cx="200" cy="200" r="198" strokeOpacity="0.1" />
    </svg>
  );
}

const emptySubscribe = () => () => {};

/**
 * Dashboard "Grow or Die" core principle trigger + full-screen editorial
 * manifesto overlay.
 *
 * On the Dashboard itself only the clean "Grow or Die" label is shown so the
 * command center stays calm. Clicking opens a full-viewport centered Persons
 * Aurora manifesto overlay rendered via a body portal above all navigation
 * chrome.
 */
export function GrowOrDiePrinciple() {
  const t = useTranslations('dashboard.growOrDie');
  const reduceMotion = useReducedMotion();
  const isClient = useSyncExternalStore(emptySubscribe, () => true, () => false);
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);

  const handleClose = useCallback(() => {
    setOpen(false);
    // Restore keyboard focus to the trigger button after closing.
    requestAnimationFrame(() => triggerRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!open) return;

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const frame = requestAnimationFrame(() => closeBtnRef.current?.focus());
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        handleClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);

    return () => {
      cancelAnimationFrame(frame);
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open, handleClose]);

  const overlay = isClient
    ? createPortal(
          <AnimatePresence>
            {open && (
              <motion.div
                key="grow-or-die-overlay"
                role="dialog"
                aria-modal="true"
                aria-labelledby="grow-or-die-title"
                initial={reduceMotion ? false : { opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={reduceMotion ? { opacity: 0 } : { opacity: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.22, ease: 'easeOut' }}
                onClick={handleClose}
                className="fixed inset-0 z-[100] overflow-y-auto bg-au-hero text-au-ink"
              >
                {/* Ambient Aurora geometry */}
                <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden>
                  <ManifestoRings className="absolute -top-28 -right-24 size-[460px] opacity-55 sm:size-[560px]" />
                  <ManifestoRings className="absolute -bottom-36 -left-28 size-[420px] opacity-40 sm:size-[520px]" />
                </div>

                {/* Top-right close button */}
                <div className="fixed top-4 right-4 z-20 sm:top-6 sm:right-6">
                  <button
                    ref={closeBtnRef}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleClose();
                    }}
                    aria-label={t('close')}
                    className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full border border-au-line bg-au-card text-au-ink shadow-au-card transition-colors hover:bg-au-card-2 focus-visible:ring-2 focus-visible:ring-au-accent focus-visible:outline-none"
                  >
                    <X className="size-5" strokeWidth={1.75} aria-hidden />
                  </button>
                </div>

                {/* Centered editorial stage */}
                <div className="relative z-10 flex min-h-full items-center justify-center px-4 py-16 sm:px-8 sm:py-20">
                  <motion.article
                    initial={reduceMotion ? false : { opacity: 0, y: 18, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 12, scale: 0.985 }}
                    transition={
                      reduceMotion
                        ? { duration: 0 }
                        : { type: 'spring', stiffness: 320, damping: 28, mass: 0.9 }
                    }
                    onClick={(e) => e.stopPropagation()}
                    className={cn(
                      SURFACE_CARD,
                      'relative w-full max-w-[740px] overflow-hidden px-6 py-9 text-center sm:px-14 sm:py-14',
                    )}
                  >
                    {/* Top apricot signature ribbon */}
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-au-accent"
                    />

                    <div className="flex justify-center">
                      <span className={cn(CHIP_ACCENT, 'h-7 rounded-full px-3.5 text-[11px] tracking-[0.14em] uppercase')}>
                        {t('eyebrow')}
                      </span>
                    </div>

                    <h2
                      id="grow-or-die-title"
                      className="mt-5 font-display text-[42px] leading-[1.06] font-normal tracking-[-0.02em] text-au-ink italic sm:text-[62px]"
                    >
                      {t('title')}
                    </h2>

                    <p className="mt-2.5 text-lg font-semibold tracking-[-0.01em] text-au-accent-text sm:text-2xl">
                      {t('subtitle')}
                    </p>

                    <div aria-hidden className="mx-auto my-7 h-[2px] w-16 rounded-full bg-au-accent" />

                    <div className="mx-auto max-w-[600px] space-y-5 text-left sm:text-center">
                      <p className="text-[17px] leading-[1.6] font-semibold text-au-ink sm:text-[20px]">
                        {t('p1')}
                      </p>

                      <p className="text-[15.5px] leading-[1.72] text-au-ink sm:text-[18px]">
                        {t('p2')}
                      </p>

                      <p className="text-[15.5px] leading-[1.72] text-au-muted sm:text-[17.5px]">
                        {t('p3')}
                      </p>

                      <blockquote className="relative mt-7 overflow-hidden rounded-au-ctl border border-au-line bg-au-card-2 px-5 py-5 text-left sm:px-8 sm:py-6 sm:text-center">
                        <span
                          aria-hidden
                          className="absolute inset-y-0 left-0 w-[3px] bg-au-accent sm:inset-x-0 sm:inset-y-auto sm:top-0 sm:h-[2px] sm:w-auto"
                        />
                        <p className="font-display text-[23px] leading-[1.32] font-normal text-au-ink italic sm:text-[30px]">
                          {t('p4')}
                        </p>
                      </blockquote>
                    </div>

                    <div className="mt-9 flex justify-center">
                      <button
                        type="button"
                        onClick={handleClose}
                        className={cn(BTN_PRIMARY, 'min-w-[140px] cursor-pointer px-7')}
                      >
                        {t('close')}
                      </button>
                    </div>
                  </motion.article>
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )
      : null;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('triggerAria')}
        aria-haspopup="dialog"
        aria-expanded={open}
        className={cn(
          SURFACE_CARD,
          CARD_INTERACTIVE,
          'group relative flex w-full items-center justify-between gap-3 overflow-hidden px-5 py-3.5 text-left',
        )}
      >
        <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-au-accent" />
        <span className="flex items-center gap-3 pl-1">
          <span
            aria-hidden
            className="size-2 shrink-0 rounded-full bg-au-accent ring-4 ring-au-accent-soft"
          />
          <span className="font-display text-[22px] leading-none font-normal tracking-[-0.01em] text-au-ink italic sm:text-[25px]">
            {t('trigger')}
          </span>
        </span>
        <span
          aria-hidden
          className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-au-card-2 text-au-muted transition-colors duration-150 group-hover:bg-au-accent-soft group-hover:text-au-accent-text"
        >
          <ArrowUpRight className="size-4" strokeWidth={1.75} />
        </span>
      </button>
      {overlay}
    </>
  );
}
