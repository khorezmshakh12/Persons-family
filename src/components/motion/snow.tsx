'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { currentTheme, subscribeTheme, THEME_SWATCHES, type ThemeId } from '@/lib/themes';
import { currentMotionLevel, subscribeMotionLevel } from '@/lib/motion-level';
import { isSnowSeason, readSnow, SNOW_PALETTE, SNOW_SCALE, subscribeSnow, type SnowMode, type SnowPalette } from '@/lib/snow';

type Flake = {
  layer: 0 | 1 | 2 | 3;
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
  /** Tumble phase and speed: the flake turns over in the air (0 = never). */
  tum: number;
  vt: number;
  img: HTMLCanvasElement;
};

/** How strongly each depth layer is carried by the wind. */
const DEPTH = [0.45, 0.8, 1.1, 1.5] as const;

type CrystalSpec = { w: number; br: [number, number][]; tip?: boolean; hex?: number; blur?: number };

/** One snow crystal — six arms, side branches, optional centre hexagon and
 * tip beads, over a soft glow — drawn once and reused as a sprite. */
function crystal(p: SnowPalette, o: CrystalSpec): HTMLCanvasElement {
  const N = 160;
  const s = document.createElement('canvas');
  s.width = s.height = N;
  const c = s.getContext('2d');
  if (!c) return s;
  const R = N * 0.37;
  c.translate(N / 2, N / 2);
  c.lineCap = 'round';
  c.lineJoin = 'round';
  if (o.blur && 'filter' in c) c.filter = `blur(${o.blur}px)`;
  // Pass 0 lays the glow, pass 1 the crisp lines on top.
  for (let pass = 0; pass < 2; pass++) {
    c.shadowColor = `rgba(${p.glow},${pass ? 0 : p.glowAlpha})`;
    c.shadowBlur = pass ? 0 : N * 0.07;
    const g = c.createRadialGradient(0, 0, 0, 0, 0, R);
    g.addColorStop(0, `rgb(${p.core})`);
    g.addColorStop(1, `rgb(${p.edge})`);
    c.strokeStyle = g;
    c.fillStyle = g;
    for (let i = 0; i < 6; i++) {
      c.rotate(Math.PI / 3);
      c.lineWidth = o.w;
      c.beginPath();
      c.moveTo(0, 0);
      c.lineTo(0, -R);
      c.stroke();
      for (const [at, len] of o.br) {
        const y = at * R;
        const l = len * R;
        c.lineWidth = o.w * 0.72;
        c.beginPath();
        c.moveTo(-l * 0.866, -y - l * 0.5);
        c.lineTo(0, -y);
        c.lineTo(l * 0.866, -y - l * 0.5);
        c.stroke();
      }
      if (o.tip) {
        c.beginPath();
        c.arc(0, -R, o.w * 0.8, 0, Math.PI * 2);
        c.fill();
      }
    }
    if (o.hex) {
      c.lineWidth = o.w * 0.72;
      c.beginPath();
      for (let h = 0; h < 6; h++) {
        const an = (h * Math.PI) / 3 + Math.PI / 6;
        const x = Math.cos(an) * o.hex * R;
        const y = Math.sin(an) * o.hex * R;
        if (h) c.lineTo(x, y);
        else c.moveTo(x, y);
      }
      c.closePath();
      c.stroke();
      c.globalAlpha = 0.28;
      c.fill();
      c.globalAlpha = 1;
    }
  }
  return s;
}

function dot(p: SnowPalette): HTMLCanvasElement {
  const s = document.createElement('canvas');
  s.width = s.height = 32;
  const c = s.getContext('2d');
  if (!c) return s;
  const g = c.createRadialGradient(16, 16, 0, 16, 16, 16);
  g.addColorStop(0, `rgba(${p.core},1)`);
  g.addColorStop(0.45, `rgba(${p.edge},.85)`);
  g.addColorStop(1, `rgba(${p.edge},0)`);
  c.fillStyle = g;
  c.fillRect(0, 0, 32, 32);
  return s;
}

/**
 * Falling snow over the whole signed-in app: one fixed, click-through canvas
 * above the page and header but below dialogs and sheets (z-50).
 *
 * Four depth layers — far specks, mid crystals, fine near crystals and a few
 * out-of-focus ones in front — tumble down on a slowly changing wind with the
 * odd gust. Runs only in winter, when the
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

    const pal = dark ? SNOW_PALETTE.dark : SNOW_PALETTE.light;
    const scale = SNOW_SCALE[mode];
    // Mid distance: crisp, simple patterns that still read at ~10px.
    const mid = [
      crystal(pal, { w: 9, br: [[0.5, 0.32]] }),
      crystal(pal, { w: 9, br: [[0.36, 0.26], [0.68, 0.2]] }),
      crystal(pal, { w: 9, br: [[0.6, 0.28]], hex: 0.26 }),
      crystal(pal, { w: 9, br: [[0.44, 0.3]], tip: true }),
    ];
    // Near: fine, richer patterns.
    const near = [
      crystal(pal, { w: 5.5, br: [[0.26, 0.22], [0.46, 0.28], [0.66, 0.22], [0.84, 0.13]], hex: 0.12 }),
      crystal(pal, { w: 5.5, br: [[0.5, 0.3], [0.74, 0.18]], tip: true, hex: 0.3 }),
      crystal(pal, { w: 5.5, br: [[0.3, 0.18], [0.52, 0.32], [0.78, 0.16]], hex: 0.2 }),
      crystal(pal, { w: 5.5, br: [[0.4, 0.24], [0.6, 0.24], [0.8, 0.14]], tip: true }),
    ];
    // In front of the lens: large, out of focus, faint.
    const bokeh = [crystal(pal, { w: 9, br: [[0.5, 0.3]], hex: 0.2, blur: 3.5 }), crystal(pal, { w: 9, br: [[0.4, 0.26], [0.7, 0.18]], blur: 3.5 })];
    const speck = dot(pal);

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
        y: anywhere ? Math.random() * H : -40 - Math.random() * 60,
        ph: Math.random() * 6.28,
        ph2: Math.random() * 6.28,
        rot: Math.random() * 6.28,
      };
      // `d` is the sprite's drawn size; the visible crystal is ~74% of it (the rest is room for the glow).
      if (p < 0.46) return { ...base, layer: 0, d: (3 + u * 2.5) * scale, vy: 20 + u * 12, a: 0.65 + u * 0.3, amp: 5, sw: 0.7 + u * 0.6, vr: 0, tum: 0, vt: 0, img: speck };
      const vr = (Math.random() - 0.5) * 1.1;
      const tum = Math.random() * 6.28;
      const vt = 0.5 + Math.random() * 1.1;
      if (p < 0.8) return { ...base, layer: 1, d: (12 + u * 5) * scale, vy: 34 + u * 18, a: 0.95, amp: 12, sw: 0.5 + u * 0.5, vr, tum, vt, img: pick(mid) };
      if (p < 0.95) return { ...base, layer: 2, d: (19 + u * 8) * scale, vy: 50 + u * 22, a: 0.92, amp: 18, sw: 0.4 + u * 0.3, vr, tum, vt, img: pick(near) };
      return { ...base, layer: 3, d: (34 + u * 16) * scale, vy: 82 + u * 30, a: 0.22 + u * 0.1, amp: 24, sw: 0.3 + u * 0.25, vr, tum, vt: vt * 0.6, img: pick(bokeh) };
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
        const depth = DEPTH[f.layer];
        const local = Math.sin(f.y * 0.008 + t * 0.5 + f.ph2) * 7;
        const flutter = Math.cos(f.ph + t * f.sw * 2.1) * f.amp * f.sw * 2.1 + Math.cos(f.ph2 + t * f.sw * 0.83) * f.amp * 0.5;
        f.x += ((wind + gust + local) * depth + flutter) * dt;
        f.y += f.vy * (1 + Math.sin(f.ph2 + t * f.sw * 1.7) * 0.16) * dt;
        f.rot += f.vr * dt;
        f.tum += f.vt * dt;
        if (f.y > H + 24) {
          f = make(false);
          flakes[i] = f;
        }
        if (f.x < -90) f.x += W + 170;
        else if (f.x > W + 90) f.x -= W + 170;
        const cos = Math.cos(f.rot) * dpr;
        const sin = Math.sin(f.rot) * dpr;
        // Tumbling: squash along one axis, and catch the light when face-on.
        const tc = Math.cos(f.tum);
        const sx = f.vt ? (tc < 0 ? -1 : 1) * Math.max(0.55, Math.abs(tc)) : 1;
        ctx.setTransform(cos * sx, sin * sx, -sin, cos, f.x * dpr, f.y * dpr);
        ctx.globalAlpha = f.a * (f.vt ? 0.72 + 0.28 * Math.abs(tc) : 1);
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
