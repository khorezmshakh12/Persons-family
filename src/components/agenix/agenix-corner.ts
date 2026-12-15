/**
 * Where the Agenix button rests: one of the four screen corners. The person
 * can drag it (or Alt+Arrow it) to any corner; the choice is kept per device
 * in localStorage. Pure helpers + a tiny external store for
 * useSyncExternalStore — no React import, safe to load in node tests.
 */

export type Corner = 'tl' | 'tr' | 'bl' | 'br';

export const CORNERS: readonly Corner[] = ['tl', 'tr', 'bl', 'br'];
export const DEFAULT_CORNER: Corner = 'br';
export const CORNER_KEY = 'agenix-corner';
/** A press that moves less than this is a tap, not a drag (px). */
export const DRAG_THRESHOLD = 6;
/** A click arriving this soon after a drag ended belongs to the drag (ms). */
export const CLICK_GUARD_MS = 400;

export function isCorner(v: unknown): v is Corner {
  return typeof v === 'string' && (CORNERS as readonly string[]).includes(v);
}

/** The corner whose quadrant the point (x, y) is in, for a w × h viewport. */
export function nearestCorner(x: number, y: number, w: number, h: number): Corner {
  const top = Number.isFinite(y) && Number.isFinite(h) ? y < h / 2 : false;
  const left = Number.isFinite(x) && Number.isFinite(w) ? x < w / 2 : false;
  return `${top ? 't' : 'b'}${left ? 'l' : 'r'}` as Corner;
}

/** Alt+Arrow: the neighbouring corner in that direction (same corner at an edge). */
export function neighbourCorner(c: Corner, key: string): Corner {
  const v = c[0] as 't' | 'b';
  const h = c[1] as 'l' | 'r';
  switch (key) {
    case 'ArrowUp':
      return `t${h}` as Corner;
    case 'ArrowDown':
      return `b${h}` as Corner;
    case 'ArrowLeft':
      return `${v}l` as Corner;
    case 'ArrowRight':
      return `${v}r` as Corner;
    default:
      return c;
  }
}

/** True once the press has travelled far enough to count as a drag. */
export function isDrag(dx: number, dy: number, threshold = DRAG_THRESHOLD): boolean {
  return Math.hypot(dx, dy) >= threshold;
}

// ── Per-device store (useSyncExternalStore) ────────────────────────────────
// Falls back to memory when storage is blocked (private mode, Telegram).
let memory: Corner | null = null;
const listeners = new Set<() => void>();

export function readCorner(): Corner {
  try {
    const v = window.localStorage.getItem(CORNER_KEY);
    if (isCorner(v)) return v;
  } catch {
    /* blocked storage: memory below */
  }
  return memory ?? DEFAULT_CORNER;
}

export function writeCorner(c: Corner): void {
  memory = c;
  try {
    window.localStorage.setItem(CORNER_KEY, c);
  } catch {
    /* kept in memory for this tab */
  }
  for (const l of listeners) l();
}

export function subscribeCorner(l: () => void): () => void {
  listeners.add(l);
  // Another tab moved it: follow.
  const onStorage = (e: StorageEvent) => {
    if (e.key === CORNER_KEY) l();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener('storage', onStorage);
  };
}

export const serverCorner = (): Corner => DEFAULT_CORNER;
