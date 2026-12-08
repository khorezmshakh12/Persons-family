'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowUp, Wifi, WifiOff } from 'lucide-react';
import { usePathname } from '@/i18n/navigation';
import { motionAllowed } from '@/lib/motion-level';

const TZ = 'Asia/Tashkent';

function daypart(): 'morning' | 'day' | 'evening' | 'night' {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  if (hour >= 5 && hour < 11) return 'morning';
  if (hour >= 11 && hour < 17) return 'day';
  if (hour >= 17 && hour < 21) return 'evening';
  return 'night';
}

/**
 * The JS half of Motion 50 (styles: app/motion-50.css). One mount in the
 * signed-in layout, everything by event delegation so no page has to opt in:
 *
 *  - html[data-scrolled] (header lift) and the back-to-top button
 *  - the route loading bar: starts on an in-app link click, ends on arrival
 *  - press ripple and the primary button's pull toward the pointer
 *  - the hero's pointer-following light and time-of-day tint, and the same
 *    light on whichever card is under the pointer
 *  - cards below the fold settling in as they scroll into view
 *  - the connection strip (offline / back online)
 *
 * It only ever adds classes, attributes and custom properties that React
 * does not manage, and nothing here can hide content: the reveal is a
 * transform, never an opacity.
 */
export function MotionFx() {
  const t = useTranslations('common');
  const pathname = usePathname();
  const [far, setFar] = useState(false);
  const [route, setRoute] = useState<'idle' | 'run' | 'done'>('idle');
  const [net, setNet] = useState<'off' | 'back' | null>(null);
  const path = useRef(pathname);

  // Scroll state: header shadow + back-to-top. Hysteresis so it never flickers.
  useEffect(() => {
    const html = document.documentElement;
    let raf = 0;
    const read = () => {
      raf = 0;
      const y = window.scrollY;
      if (y > 24) html.setAttribute('data-scrolled', '');
      else if (y < 4) html.removeAttribute('data-scrolled');
      setFar(y > 700);
    };
    const onScroll = () => {
      if (!raf) raf = requestAnimationFrame(read);
    };
    read();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      cancelAnimationFrame(raf);
      html.removeAttribute('data-scrolled');
    };
  }, []);

  // Time-of-day tint for the hero. Re-read every 10 minutes.
  useEffect(() => {
    const html = document.documentElement;
    const apply = () => html.setAttribute('data-daypart', daypart());
    apply();
    const id = setInterval(apply, 600_000);
    return () => {
      clearInterval(id);
      html.removeAttribute('data-daypart');
    };
  }, []);

  // Route bar: start on an in-app link click.
  useEffect(() => {
    let giveUp: ReturnType<typeof setTimeout> | undefined;
    const onClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!a || a.target === '_blank' || a.hasAttribute('download')) return;
      let url: URL;
      try {
        url = new URL(a.href, location.href);
      } catch {
        return;
      }
      if (url.origin !== location.origin || url.pathname === location.pathname) return;
      setRoute('run');
      clearTimeout(giveUp);
      // A navigation that never lands (cancelled, external redirect) must not leave the bar up.
      giveUp = setTimeout(() => setRoute('idle'), 10_000);
    };
    document.addEventListener('click', onClick);
    return () => {
      document.removeEventListener('click', onClick);
      clearTimeout(giveUp);
    };
  }, []);

  // Arrival: finish the bar, then arm the below-the-fold reveal for the new page.
  useEffect(() => {
    const arrived = path.current !== pathname;
    path.current = pathname;
    let hide: ReturnType<typeof setTimeout> | undefined;
    if (arrived) {
      setRoute((r) => (r === 'run' ? 'done' : r));
      hide = setTimeout(() => setRoute('idle'), 600);
    }

    let io: IntersectionObserver | undefined;
    const arm = setTimeout(() => {
      if (!motionAllowed() || typeof IntersectionObserver === 'undefined') return;
      const fold = window.innerHeight;
      const cards = Array.from(document.querySelectorAll<HTMLElement>('.app-main .shadow-au-card.rounded-au-card')).filter(
        (el) => !el.dataset.m50 && el.getBoundingClientRect().top > fold && !el.parentElement?.closest('.m50-below'),
      );
      if (cards.length === 0) return;
      io = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const el = entry.target as HTMLElement;
            io?.unobserve(el);
            el.classList.add('m50-in');
            el.classList.remove('m50-below');
            setTimeout(() => el.classList.remove('m50-in'), 900);
          }
        },
        { rootMargin: '0px 0px -8% 0px' },
      );
      for (const el of cards) {
        el.dataset.m50 = '1';
        el.classList.add('m50-below');
        io.observe(el);
      }
    }, 400);

    return () => {
      clearTimeout(hide);
      clearTimeout(arm);
      io?.disconnect();
      // Never leave a card shifted if the page changes before it scrolled in.
      document.querySelectorAll('.m50-below').forEach((el) => el.classList.remove('m50-below'));
    };
  }, [pathname]);

  // Pointer effects: ripple, primary-button pull, hero light.
  useEffect(() => {
    const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
    let raf = 0;
    let last: PointerEvent | null = null;
    let pulled: HTMLElement | null = null;
    let lit: HTMLElement | null = null;

    const release = () => {
      if (pulled) pulled.style.translate = '';
      pulled = null;
    };

    const onDown = (e: PointerEvent) => {
      if (!motionAllowed()) return;
      const btn = (e.target as Element | null)?.closest?.('[data-slot="button"], .btn-motion') as HTMLElement | null;
      if (!btn || btn.matches(':disabled, [aria-disabled="true"]')) return;
      const r = btn.getBoundingClientRect();
      btn.style.setProperty('--rx', `${((e.clientX - r.left) / r.width) * 100}%`);
      btn.style.setProperty('--ry', `${((e.clientY - r.top) / r.height) * 100}%`);
      btn.classList.remove('m50-rip');
      void btn.offsetWidth;
      btn.classList.add('m50-rip');
      setTimeout(() => btn.classList.remove('m50-rip'), 700);
    };

    const frame = () => {
      raf = 0;
      const e = last;
      if (!e || !motionAllowed()) return;
      const target = e.target as Element | null;
      const hero = target?.closest?.('.bg-au-hero') as HTMLElement | null;
      if (hero) {
        const r = hero.getBoundingClientRect();
        hero.style.setProperty('--m50-sx', `${e.clientX - r.left}px`);
        hero.style.setProperty('--m50-sy', `${e.clientY - r.top}px`);
      }
      // The card under the pointer carries the light; the one just left lets go of it.
      const card = target?.closest?.('.shadow-au-card.rounded-au-card') as HTMLElement | null;
      if (card !== lit && lit) {
        lit.style.removeProperty('--mx');
        lit.style.removeProperty('--my');
      }
      lit = card;
      if (card) {
        const r = card.getBoundingClientRect();
        card.style.setProperty('--mx', `${e.clientX - r.left}px`);
        card.style.setProperty('--my', `${e.clientY - r.top}px`);
      }
      const btn = target?.closest?.('.btn-motion.bg-au-primary') as HTMLElement | null;
      if (btn !== pulled) release();
      if (btn) {
        const r = btn.getBoundingClientRect();
        const dx = Math.max(-4, Math.min(4, (e.clientX - r.left - r.width / 2) * 0.12));
        const dy = Math.max(-3, Math.min(3, (e.clientY - r.top - r.height / 2) * 0.2));
        btn.style.translate = `${dx}px ${dy}px`;
        pulled = btn;
      }
    };
    const onMove = (e: PointerEvent) => {
      last = e;
      if (!raf) raf = requestAnimationFrame(frame);
    };

    document.addEventListener('pointerdown', onDown, { passive: true });
    if (fine) document.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('pointerleave', release);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('pointermove', onMove);
      document.removeEventListener('pointerleave', release);
      cancelAnimationFrame(raf);
      release();
    };
  }, []);

  // Connection strip.
  useEffect(() => {
    let hide: ReturnType<typeof setTimeout> | undefined;
    const off = () => {
      clearTimeout(hide);
      setNet('off');
    };
    const on = () => {
      setNet((s) => (s === 'off' ? 'back' : s));
      hide = setTimeout(() => setNet(null), 2600);
    };
    if (!navigator.onLine) off();
    window.addEventListener('offline', off);
    window.addEventListener('online', on);
    return () => {
      window.removeEventListener('offline', off);
      window.removeEventListener('online', on);
      clearTimeout(hide);
    };
  }, []);

  return (
    <>
      <div aria-hidden className="m50-route" data-s={route === 'idle' ? undefined : route} />
      <div role="status" aria-live="polite" className="m50-net" data-s={net ?? undefined}>
        {net === 'off' && (
          <>
            <WifiOff className="size-3.5" aria-hidden /> {t('offline')}
          </>
        )}
        {net === 'back' && (
          <>
            <Wifi className="size-3.5" aria-hidden /> {t('backOnline')}
          </>
        )}
      </div>
      <button
        type="button"
        className="m50-top"
        data-on={far || undefined}
        tabIndex={far ? 0 : -1}
        aria-hidden={!far}
        aria-label={t('backToTop')}
        onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
      >
        <ArrowUp className="size-[18px]" strokeWidth={2} aria-hidden />
      </button>
    </>
  );
}
