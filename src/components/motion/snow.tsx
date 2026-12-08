'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { currentTheme, subscribeTheme, THEME_SWATCHES, type ThemeId } from '@/lib/themes';
import { currentMotionLevel, subscribeMotionLevel } from '@/lib/motion-level';
import { isSnowSeason, readSnow, SNOW_RGB, SNOW_SCALE, subscribeSnow, type SnowMode } from '@/lib/snow';

type Flake = {
  layer: 0 | 1 | 2;
  x: number;
  y: number;
  d: number;
  vy: number;
  a: number;
  amp: number;
  sw: number;
  ph: number;
  ph2: number;
  rot: number;
  vr: number;
  img: HTMLCanvasElement;
};

/** One six-armed snow crystal, drawn once and reused as a sprite. */
function crystal(rgb: string, lineWidth: number, branches: [number, number][], hex: number): HTMLCanvasElement {
  const s = document.createElement('canvas');
  s.width = s.height = 96;
  const c = s.getContext('2d');
  if (!c) return s;
  const R = 42;
  c.translate(48, 48);
  c.strokeStyle = `rgb(${rgb})`;
  c.lineWidth = lineWidth;
  c.lineCap = 'round';
  c.lineJoin = 'round';
  for (let i = 0; i < 6; i++) {
    c.rotate(Math.PI / 3);
    c.beginPath();
    c.moveTo(0, 0);
    c.lineTo(0, -R);
    for (const [at, len] of branches) {
      const p = at * R;
      const l = len * R;
      c.moveTo(-l * 0.866, -p - l * 0.5);
      c.lineTo(0, -p);
      c.lineTo(l * 0.866, -p - l * 0.5);
    }
    if (hex) {
      c.moveTo(-hex * R * 0.5, -hex * R * 0.866);
      c.lineTo(hex * R * 0.5, -hex * R * 0.866);
    }
    c.stroke();
  }
  return s;
}

function dot(rgb: string): HTMLCanvasElement {
  const s = document.createElement('canvas');
  s.width = s.height = 32;
  const c = s.getContext('2d');
  if (!c) return s;
  const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, `rgba(${rgb},1)`);
  g.addColorStop(0.5, `rgba(${rgb},.9)`);
  g.addColorStop(1, `rgba(${rgb},0)`);
  c.fillStyle = g;
  c.fillRect(0, 0, 32, 32);
  return s;
}

/**
 * Falling snow over the whole signed-in app: one fixed, click-through canvas
 * above the page and header but below dialogs and sheets (z-50).
 *
 * Three depth layers — far specks, mid crystals, near crystals — drift on a
 * slowly changing wind with the odd gust. Runs only in winter, when the
 * person has not switched it off (Settings › Qor), motion is not 'off', and
 * the connection is not Save-Data / 2G. Paused in hidden tabs.
 */
export function Snow() {
  const mode = useSyncExternalStore<SnowMode>(subscribeSnow, readSnow, () => 'off');
  const level = useSyncExternalStore(subscribeMotionLevel, currentMotionLevel, () => 'off' as const);
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, () => 'aurora' as ThemeId);
  const ref = useRef<HTMLCanvasElement>(null);
  const [ok, setOk] = useState(false);

  useEffect(() => {
    const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    const lowData = c?.saveData || /(^|-)2g$/.test(c?.effectiveType ?? '');
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time season/capability read after mount
    if (isSnowSeason() && !lowData) setOk(true);
  }, []);

  const on = ok && mode !== 'off' && level !== 'off';
  const dark = THEME_SWATCHES[theme].dark;

  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext('2d');
    if (!on || !cv || !ctx) return;

    const rgb = dark ? SNOW_RGB.dark : SNOW_RGB.light;
    const scale = SNOW_SCALE[mode];
    const mid = [crystal(rgb, 11, [[0.52, 0.3]], 0), crystal(rgb, 11, [[0.4, 0.26], [0.72, 0.18]], 0), crystal(rgb, 11, [[0.62, 0.26]], 0.3)];
    const near = [
      crystal(rgb, 7.5, [[0.32, 0.26], [0.56, 0.22], [0.8, 0.14]], 0),
      crystal(rgb, 7.5, [[0.5, 0.32], [0.78, 0.16]], 0.26),
      crystal(rgb, 7.5, [[0.36, 0.2], [0.6, 0.3]], 0.18),
    ];
    const speck = dot(rgb);

    let W = 0;
    let H = 0;
    let dpr = 1;
    const flakes: Flake[] = [];
    let raf = 0;
    let last = 0;
    let t = 0;

    const pick = (set: HTMLCanvasElement[]) => set[Math.floor(Math.random() * set.length)]!;
    const make = (anywhere: boolean): Flake => {
      const p = Math.random();
      const u = Math.random();
      const base = {
        x: Math.random() * (W + 160) - 80,
        y: anywhere ? Math.random() * H : -30 - Math.random() * 60,
        ph: Math.random() * 6.28,
        ph2: Math.random() * 6.28,
        rot: Math.random() * 6.28,
      };
      if (p < 0.5) return { ...base, layer: 0, d: (3 + u * 2.5) * scale, vy: 22 + u * 14, a: 0.7 + u * 0.25, amp: 5, sw: 0.7 + u * 0.6, vr: 0, img: speck };
      const vr = (Math.random() - 0.5) * 1.2;
      if (p < 0.88) return { ...base, layer: 1, d: (8 + u * 4) * scale, vy: 38 + u * 22, a: 0.9, amp: 12, sw: 0.5 + u * 0.5, vr, img: pick(mid) };
      return { ...base, layer: 2, d: (13 + u * 6) * scale, vy: 58 + u * 26, a: 0.7 + u * 0.2, amp: 20, sw: 0.35 + u * 0.3, vr, img: pick(near) };
    };

    const measure = () => {
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = window.innerWidth;
      H = window.innerHeight;
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
      // Density follows the viewport: ~95 flakes on a 1100×640 window, capped.
      const want = Math.round(95 * Math.min(2, Math.max(0.4, (W * H) / (1100 * 640))));
      while (flakes.length < want) flakes.push(make(true));
      flakes.length = want;
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000 || 0);
      last = now;
      t += dt;
      // Wind: a slow base current plus an occasional gust.
      const wind = 10 + Math.sin(t * 0.11) * 14 + Math.sin(t * 0.037 + 1.3) * 10;
      const gust = Math.max(0, Math.sin(t * 0.23 + 2)) * Math.max(0, Math.sin(t * 0.071)) * 46;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      for (let i = 0; i < flakes.length; i++) {
        let f = flakes[i]!;
        const depth = f.layer === 0 ? 0.45 : f.layer === 1 ? 0.8 : 1.25;
        const local = Math.sin(f.y * 0.008 + t * 0.5 + f.ph2) * 7;
        const flutter = Math.cos(f.ph + t * f.sw * 2.1) * f.amp * f.sw * 2.1 + Math.cos(f.ph2 + t * f.sw * 0.83) * f.amp * 0.5;
        f.x += ((wind + gust + local) * depth + flutter) * dt;
        f.y += f.vy * (1 + Math.sin(f.ph2 + t * f.sw * 1.7) * 0.16) * dt;
        f.rot += f.vr * dt;
        if (f.y > H + 24) {
          f = make(false);
          flakes[i] = f;
        }
        if (f.x < -90) f.x += W + 170;
        else if (f.x > W + 90) f.x -= W + 170;
        const cos = Math.cos(f.rot) * dpr;
        const sin = Math.sin(f.rot) * dpr;
        ctx.setTransform(cos, sin, -sin, cos, f.x * dpr, f.y * dpr);
        ctx.globalAlpha = f.a;
        ctx.drawImage(f.img, -f.d / 2, -f.d / 2, f.d, f.d);
      }
      ctx.globalAlpha = 1;
      raf = requestAnimationFrame(frame);
    };

    const sync = () => {
      cancelAnimationFrame(raf);
      if (document.visibilityState === 'hidden') return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };

    measure();
    sync();
    window.addEventListener('resize', measure);
    document.addEventListener('visibilitychange', sync);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', measure);
      document.removeEventListener('visibilitychange', sync);
    };
  }, [on, mode, dark]);

  if (!on) return null;
  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-[45] h-full w-full" />;
}
