'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { currentTheme, subscribeTheme, THEME_SWATCHES, type ThemeId } from '@/lib/themes';
import { currentMotionLevel, subscribeMotionLevel } from '@/lib/motion-level';
import {
  isSnowSeason,
  PILE_PALETTE,
  readSnow,
  readSnowSound,
  SNOW_FILL_SECONDS,
  SNOW_IDLE_MS,
  SNOW_PALETTE,
  SNOW_SCALE,
  subscribeSnow,
  type SnowMode,
  type SnowPalette,
} from '@/lib/snow';
import { createSnowSound } from '@/lib/snow-sound';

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

/** Column width (CSS px) of the settled-snow height map. */
const COL = 4;
/** How much heavier the snowfall gets while it settles. */
const HEAVY = 2.6;

/**
 * Falling snow over the whole signed-in app: one fixed, click-through canvas
 * above the page and header but below dialogs and sheets (z-50).
 *
 * Four depth layers — far specks, mid crystals, fine near crystals and a few
 * out-of-focus ones in front — tumble down on a slowly changing wind with the
 * odd gust. Runs only in winter, when the
 * person has not switched it off (Settings › Qor), motion is not 'off', and
 * the connection is not Save-Data / 2G. Paused in hidden tabs.
 *
 * On a desktop (fine pointer) left alone for SNOW_IDLE_MS, the snowfall
 * thickens and settles: a drift grows from the bottom, shaped by the wind,
 * until it covers the screen (SNOW_FILL_SECONDS), with the soft hush of snow
 * (Settings › Qor › Ovoz). Any mouse move, key, wheel or touch melts it away.
 */
export function Snow() {
  const mode = useSyncExternalStore<SnowMode>(subscribeSnow, readSnow, () => 'off');
  const soundOn = useSyncExternalStore(subscribeSnow, readSnowSound, () => false);
  const level = useSyncExternalStore(subscribeMotionLevel, currentMotionLevel, () => 'off' as const);
  const theme = useSyncExternalStore(subscribeTheme, currentTheme, () => 'aurora' as ThemeId);
  const ref = useRef<HTMLCanvasElement>(null);
  const soundOnRef = useRef(soundOn);
  const [ok, setOk] = useState(false);

  useEffect(() => {
    const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    const lowData = c?.saveData || /(^|-)2g$/.test(c?.effectiveType ?? '');
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time season/capability read after mount
    if (isSnowSeason() && !lowData) setOk(true);
  }, []);

  useEffect(() => {
    soundOnRef.current = soundOn;
  }, [soundOn]);

  const on = ok && mode !== 'off' && level !== 'off';
  const dark = THEME_SWATCHES[theme].dark;

  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext('2d');
    if (!on || !cv || !ctx) return;

    const pal = dark ? SNOW_PALETTE.dark : SNOW_PALETTE.light;
    const pileCol = dark ? PILE_PALETTE.dark : PILE_PALETTE.light;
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
    let want = 0;
    let active = 0;
    let raf = 0;
    let last = 0;
    let t = 0;

    // Settled snow: one height per COL-wide column (index 0 and cols-1 sit just off-screen).
    const canSettle = window.matchMedia('(pointer: fine)').matches;
    let cols = 0;
    let h = new Float32Array(0);
    let tmp = new Float32Array(0);
    let rough = new Float32Array(0);
    let drift = new Float32Array(0);
    let phase: 'falling' | 'settling' | 'melting' = 'falling';
    let lastInput = performance.now();
    let settleFrom = 0;
    // depth: 0 = at the crest .. 1 = the bottom of the screen (squared, so most sit near the surface).
    const glints = Array.from({ length: 70 }, () => ({ at: Math.random(), depth: Math.random(), ph: Math.random() * 6.28, rate: 0.6 + Math.random() * 1.4 }));
    // A tile of tiny bright and shaded specks, laid over the drift as texture.
    const grain = (() => {
      const s = document.createElement('canvas');
      s.width = s.height = 180;
      const c = s.getContext('2d');
      if (!c) return null;
      for (let n = 0; n < 1400; n++) {
        const lit = n % 3 !== 0;
        c.fillStyle = lit ? `rgba(255,255,255,${0.35 + Math.random() * 0.5})` : `rgba(${pileCol.bottom},${0.25 + Math.random() * 0.35})`;
        c.beginPath();
        c.arc(Math.random() * 180, Math.random() * 180, 0.35 + Math.random() * (lit ? 0.9 : 0.7), 0, 6.283);
        c.fill();
      }
      return ctx.createPattern(s, 'repeat');
    })();
    const sound = createSnowSound();

    const pick = (set: HTMLCanvasElement[]) => set[Math.floor(Math.random() * set.length)]!;
    /** `spread` lets fresh flakes start up to that far above the top, so a heavier fall arrives gradually. */
    const make = (anywhere: boolean, spread = 60): Flake => {
      const p = Math.random();
      const u = Math.random();
      const base = {
        x: Math.random() * (W + 160) - 80,
        y: anywhere ? Math.random() * H : -40 - Math.random() * spread,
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
      want = Math.round(95 * Math.min(2, Math.max(0.4, (W * H) / (1100 * 640))));
      const cap = Math.round(want * HEAVY);
      while (flakes.length < cap) flakes.push(make(true));
      flakes.length = cap;
      active = want;
      // A resize starts the drift over.
      cols = Math.ceil(W / COL) + 3;
      h = new Float32Array(cols);
      tmp = new Float32Array(cols);
      rough = new Float32Array(cols);
      drift = new Float32Array(cols);
      const seed = Math.random() * 100;
      for (let i = 0; i < cols; i++) {
        // Fine crest texture, and the slow rise and fall of the drift along the screen.
        rough[i] = Math.sin(i * 0.9 + seed) * 1.1 + Math.sin(i * 0.37 + seed * 2) * 1.6 + Math.sin(i * 2.3) * 0.5;
        drift[i] = 0.78 + 0.16 * Math.sin(i * 0.018 + seed) + 0.1 * Math.sin(i * 0.051 + seed * 3) + 0.08 * Math.sin(i * 0.007);
      }
      phase = 'falling';
    };

    // The hush plays only while snow settles in a visible tab and the person wants it.
    let hushing = false;
    const syncSound = () => {
      const want = phase === 'settling' && soundOnRef.current && document.visibilityState === 'visible';
      if (want === hushing) return;
      hushing = want;
      if (want) sound.start();
      else sound.stop();
    };

    const colOf = (x: number) => Math.max(1, Math.min(cols - 2, Math.round(x / COL) + 1));

    const wake = () => {
      lastInput = performance.now();
      if (phase === 'settling') {
        phase = 'melting';
        syncSound();
      }
    };
    const unlock = () => {
      sound.unlock();
      wake();
      // The context was just created suspended; re-apply the current wish.
      hushing = false;
      sound.stop();
      syncSound();
    };

    /** Smooth the drift (snow slumps, no needle peaks) and keep it inside the screen. */
    const relax = () => {
      tmp.set(h);
      for (let i = 1; i < cols - 1; i++) {
        const v = tmp[i]! + 0.22 * (tmp[i - 1]! + tmp[i + 1]! - 2 * tmp[i]!);
        h[i] = Math.min(H + 40, v);
      }
      h[0] = h[1]!;
      h[cols - 1] = h[cols - 2]!;
    };

    const drawPile = () => {
      let top = H;
      let any = false;
      for (let i = 0; i < cols; i++) {
        if (h[i]! > 0.4) any = true;
        top = Math.min(top, H - h[i]!);
      }
      if (!any) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const crest = (i: number) => H - h[i]! - rough[i]! * Math.min(1, h[i]! / 26);
      const line = new Path2D();
      line.moveTo(-COL * 2, crest(0));
      for (let i = 1; i < cols - 1; i++) {
        const x = (i - 1) * COL;
        const nx = i * COL;
        line.quadraticCurveTo(x, crest(i), (x + nx) / 2, (crest(i) + crest(i + 1)) / 2);
      }
      line.lineTo(W + COL * 2, crest(cols - 1));
      const body = new Path2D(line);
      body.lineTo(W + COL * 2, H + 4);
      body.lineTo(-COL * 2, H + 4);
      body.closePath();

      const g = ctx.createLinearGradient(0, Math.max(0, top - 4), 0, H);
      g.addColorStop(0, `rgb(${pileCol.top})`);
      g.addColorStop(Math.min(0.35, 40 / Math.max(40, H - top)), `rgb(${pileCol.top})`);
      g.addColorStop(1, `rgb(${pileCol.bottom})`);
      ctx.fillStyle = g;
      ctx.fill(body);

      ctx.save();
      ctx.clip(body);
      // Strata: the drift's earlier surfaces, faint cool bands that follow the crest.
      for (const [dy, w, a] of [[22, 22, 0.22], [70, 34, 0.16], [150, 48, 0.12]] as const) {
        ctx.translate(0, dy);
        ctx.strokeStyle = `rgba(${pileCol.bottom},${a})`;
        // Three widths stacked give a soft-edged band without a blur filter.
        for (const k of [1, 0.6, 0.3]) {
          ctx.lineWidth = w * k;
          ctx.stroke(line);
        }
        ctx.translate(0, -dy);
      }
      // Grain: packed crystals, so the drift reads as snow and not as a flat fill.
      if (grain) {
        ctx.globalAlpha = 0.8;
        ctx.fillStyle = grain;
        ctx.fill(body);
      }
      ctx.globalAlpha = 1;
      ctx.restore();

      // The crest: a bright rim with a soft shadow just above it.
      ctx.save();
      ctx.shadowColor = pileCol.crest;
      ctx.shadowBlur = 12 * dpr;
      ctx.shadowOffsetY = -2 * dpr;
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      ctx.lineWidth = 2;
      ctx.stroke(line);
      ctx.restore();

      // Glints: crystals in the drift catching the light, mostly near the surface.
      for (const s of glints) {
        const i = Math.max(1, Math.min(cols - 2, Math.floor(s.at * (cols - 2)) + 1));
        const c = Math.max(-4, crest(i));
        const y = c + 5 + s.depth * s.depth * (H - c - 10);
        if (h[i]! < 14 || y > H - 4) continue;
        const k = Math.max(0, Math.sin(t * s.rate + s.ph)) ** 10;
        if (k < 0.02) continue;
        const x = (i - 1) * COL;
        ctx.globalAlpha = k;
        ctx.fillStyle = '#fff';
        ctx.fillRect(x - 0.6, y - 3, 1.2, 6);
        ctx.fillRect(x - 3, y - 0.6, 6, 1.2);
        ctx.drawImage(speck, x - 3, y - 3, 6, 6);
      }
      ctx.globalAlpha = 1;
    };

    const frame = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000 || 0);
      last = now;
      t += dt;

      if (canSettle && phase !== 'settling' && now - lastInput > SNOW_IDLE_MS) {
        phase = 'settling';
        settleFrom = now;
      }
      syncSound();
      const settling = phase === 'settling';
      const ramp = settling ? Math.min(1, (now - settleFrom) / 20_000) : 0;

      // Heavier snowfall while settling; fresh flakes start above the top and arrive gradually.
      const target = Math.round(want * (1 + (HEAVY - 1) * ramp));
      if (target > active) {
        for (let i = active; i < target; i++) flakes[i] = make(false, H * 0.8);
      }
      active = Math.max(want, target);

      // Wind: a slow base current plus an occasional gust.
      const wind = 10 + Math.sin(t * 0.11) * 14 + Math.sin(t * 0.037 + 1.3) * 10;
      const gust = Math.max(0, Math.sin(t * 0.23 + 2)) * Math.max(0, Math.sin(t * 0.071)) * 46;

      if (settling) {
        // Steady build-up, leaning a little downwind, so the screen is covered in SNOW_FILL_SECONDS.
        const rate = (H / SNOW_FILL_SECONDS) * ramp * dt;
        const lean = Math.sign(wind) * 0.18;
        for (let i = 0; i < cols; i++) h[i] = h[i]! + rate * drift[i]! * (1 + lean * (i / cols - 0.5));
        relax();
      } else if (phase === 'melting') {
        let max = 0;
        const k = Math.exp(-dt * 4.5);
        for (let i = 0; i < cols; i++) {
          h[i] = h[i]! * k;
          max = Math.max(max, h[i]!);
        }
        if (max < 0.5) {
          h.fill(0);
          phase = 'falling';
        }
      }

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, cv.width, cv.height);
      for (let i = 0; i < active; i++) {
        let f = flakes[i]!;
        const depth = DEPTH[f.layer];
        const local = Math.sin(f.y * 0.008 + t * 0.5 + f.ph2) * 7;
        const flutter = Math.cos(f.ph + t * f.sw * 2.1) * f.amp * f.sw * 2.1 + Math.cos(f.ph2 + t * f.sw * 0.83) * f.amp * 0.5;
        f.x += ((wind + gust + local) * depth + flutter) * dt;
        f.y += f.vy * (1 + Math.sin(f.ph2 + t * f.sw * 1.7) * 0.16) * dt;
        f.rot += f.vr * dt;
        f.tum += f.vt * dt;
        if (settling && f.layer < 3 && f.x > 0 && f.x < W) {
          // Landing on the drift leaves a small heap where it touched.
          const c = colOf(f.x);
          if (f.y >= H - h[c]!) {
            const amt = f.layer === 0 ? 0.35 : f.d * 0.09;
            for (let k = -3; k <= 3; k++) {
              const j = c + k;
              if (j > 0 && j < cols - 1) h[j] = h[j]! + amt * Math.exp(-(k * k) / 4);
            }
            f = make(false);
            flakes[i] = f;
          }
        }
        if (f.y > H + 24) {
          // Back to the normal density once the heavy fall is over.
          if (!settling && i >= want) {
            flakes[i] = flakes[active - 1]!;
            flakes[active - 1] = f;
            active--;
            i--;
            continue;
          }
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
      if (phase !== 'falling') drawPile();
      raf = requestAnimationFrame(frame);
    };

    const sync = () => {
      cancelAnimationFrame(raf);
      syncSound();
      if (document.visibilityState === 'hidden') return;
      last = performance.now();
      raf = requestAnimationFrame(frame);
    };

    const opts = { capture: true, passive: true } as const;
    measure();
    sync();
    window.addEventListener('resize', measure);
    document.addEventListener('visibilitychange', sync);
    for (const ev of ['mousemove', 'wheel', 'scroll', 'touchstart'] as const) window.addEventListener(ev, wake, opts);
    for (const ev of ['pointerdown', 'keydown'] as const) window.addEventListener(ev, unlock, opts);
    return () => {
      cancelAnimationFrame(raf);
      sound.dispose();
      window.removeEventListener('resize', measure);
      document.removeEventListener('visibilitychange', sync);
      for (const ev of ['mousemove', 'wheel', 'scroll', 'touchstart'] as const) window.removeEventListener(ev, wake, opts);
      for (const ev of ['pointerdown', 'keydown'] as const) window.removeEventListener(ev, unlock, opts);
    };
  }, [on, mode, dark]);

  if (!on) return null;
  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-[45] h-full w-full" />;
}
