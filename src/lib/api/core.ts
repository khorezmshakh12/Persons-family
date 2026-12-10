import { createHash, randomBytes } from 'node:crypto';

/**
 * Pure parts of the AI / API access (no DB, no server-only), so tests can
 * reach them. See lib/api/keys.ts for the DB side.
 *
 * Levels (Settings › AI va API), set by the CEO per person:
 *   off  — no API keys work for this person
 *   read — the AI may look things up (everyone starts here)
 *   edit — the AI may also make the changes this person could make in the site
 * The CEO is always 'edit'. Either way the person's own site permissions
 * still decide WHAT can be read or changed.
 */
export const AI_LEVELS = ['off', 'read', 'edit'] as const;
export type AiLevel = (typeof AI_LEVELS)[number];
export const DEFAULT_AI_LEVEL: AiLevel = 'read';

export function isAiLevel(v: unknown): v is AiLevel {
  return typeof v === 'string' && (AI_LEVELS as readonly string[]).includes(v);
}

/** The level that applies to a person right now. */
export function effectiveLevel(held: readonly string[], stored: string | null | undefined): AiLevel {
  if (held.includes('ceo')) return 'edit';
  return isAiLevel(stored) ? stored : DEFAULT_AI_LEVEL;
}

/** Keys look like `psk_` + 43 base64url chars (32 random bytes). */
const KEY_RE = /^psk_[A-Za-z0-9_-]{43}$/;
export const isKeyShape = (k: string) => KEY_RE.test(k);

export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

export function newKey(): { key: string; prefix: string; hash: string } {
  const key = `psk_${randomBytes(32).toString('base64url')}`;
  return { key, prefix: key.slice(0, 10), hash: hashKey(key) };
}

/** Pulls the key from `Authorization: Bearer …` or `X-API-Key`. */
export function keyFromHeaders(h: Headers): string | null {
  const auth = h.get('authorization');
  if (auth?.toLowerCase().startsWith('bearer ')) return auth.slice(7).trim();
  return h.get('x-api-key');
}

// A simple per-instance limit: LIMIT calls a minute per key.
const WINDOW_MS = 60_000;
export const RATE_LIMIT = 120;
const hits = new Map<string, { at: number; n: number }>();
export function rateLimited(keyId: string, now = Date.now()): boolean {
  const h = hits.get(keyId);
  if (!h || now - h.at > WINDOW_MS) {
    hits.set(keyId, { at: now, n: 1 });
    if (hits.size > 5000) hits.clear();
    return false;
  }
  h.n++;
  return h.n > RATE_LIMIT;
}

export class ToolError extends Error {}

/** Tashkent wall-clock (YYYY-MM-DD or YYYY-MM-DDTHH:mm) or a full ISO time → ISO with offset. */
export function toDeadline(v: string): string {
  const s = v.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T18:00:00+05:00`;
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?$/.test(s)) return `${s.replace(' ', 'T').slice(0, 16)}:00+05:00`;
  if (!Number.isNaN(Date.parse(s)) && /[zZ]|[+-]\d{2}:?\d{2}$/.test(s)) return new Date(s).toISOString();
  throw new ToolError('deadline: use YYYY-MM-DD or YYYY-MM-DDTHH:mm (Tashkent time)');
}
