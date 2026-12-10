/**
 * Falling snow over the signed-in app (Settings › Qor), per device.
 *   off              — no snow
 *   small/medium/large — the flake size
 * It only ever snows in winter (December–February, Tashkent time); outside
 * the season the effect and its settings card are both absent, so nobody
 * has to remember to switch it off. People who never chose get 'medium'.
 * Motion level 'off' (which folds in reduced-motion) always wins.
 */
import { tashkentYmd } from '@/lib/time';

export const SNOW_MODES = ['off', 'small', 'medium', 'large'] as const;
export type SnowMode = (typeof SNOW_MODES)[number];
export const SNOW_KEY = 'persons-snow';
export const DEFAULT_SNOW: SnowMode = 'medium';
const EVENT = 'persons-snow-change';

/** Flake size multiplier per mode ('medium' is the approved prototype size). */
export const SNOW_SCALE: Record<Exclude<SnowMode, 'off'>, number> = { small: 0.7, medium: 1, large: 1.45 };

/** Flake palette as `r,g,b` triples. White disappears on the light themes,
 * so those get an icy blue (deeper at the core, lighter at the tips); dark
 * themes get white with a faint blue glow. */
export const SNOW_PALETTE = {
  light: { core: '74,128,206', edge: '128,176,232', glow: '120,170,235', glowAlpha: 0.55 },
  dark: { core: '255,255,255', edge: '226,238,255', glow: '150,195,255', glowAlpha: 0.9 },
} as const;
export type SnowPalette = (typeof SNOW_PALETTE)[keyof typeof SNOW_PALETTE];

/** Settled snow (the drift that builds up while nobody touches the mouse):
 * bright on top, a cool shade lower down, a soft shadow along its crest so
 * it still reads on the light themes. */
export const PILE_PALETTE = {
  light: { top: '255,255,255', bottom: '212,226,245', crest: 'rgba(70,105,160,0.34)' },
  dark: { top: '250,252,255', bottom: '192,209,234', crest: 'rgba(0,0,0,0.38)' },
} as const;
export type PilePalette = (typeof PILE_PALETTE)[keyof typeof PILE_PALETTE];

/** After this long with no mouse, key, wheel or touch, snow starts to settle. */
export const SNOW_IDLE_MS = 20_000;
/** Seconds of steady settling until the drift covers the whole screen. */
export const SNOW_FILL_SECONDS = 180;

export const SNOW_SOUND_KEY = 'persons-snow-sound';

/** The hush of snow while it settles; on unless switched off. */
export function readSnowSound(): boolean {
  try {
    return localStorage.getItem(SNOW_SOUND_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setSnowSound(on: boolean) {
  try {
    localStorage.setItem(SNOW_SOUND_KEY, on ? '1' : '0');
  } catch {
    /* storage blocked */
  }
  window.dispatchEvent(new Event(EVENT));
}

export function isSnowMode(v: unknown): v is SnowMode {
  return typeof v === 'string' && (SNOW_MODES as readonly string[]).includes(v);
}

/** `month` is 1–12. */
export function isSnowMonth(month: number): boolean {
  return month === 12 || month === 1 || month === 2;
}

export function isSnowSeason(at: Date = new Date()): boolean {
  return isSnowMonth(tashkentYmd(at).month);
}

export function readSnow(): SnowMode {
  try {
    const v = localStorage.getItem(SNOW_KEY);
    if (isSnowMode(v)) return v;
  } catch {
    /* storage blocked */
  }
  return DEFAULT_SNOW;
}

export function setSnow(mode: SnowMode) {
  try {
    localStorage.setItem(SNOW_KEY, mode);
  } catch {
    /* storage blocked */
  }
  window.dispatchEvent(new Event(EVENT));
}

export function subscribeSnow(onChange: () => void) {
  window.addEventListener(EVENT, onChange);
  window.addEventListener('storage', onChange);
  return () => {
    window.removeEventListener(EVENT, onChange);
    window.removeEventListener('storage', onChange);
  };
}
