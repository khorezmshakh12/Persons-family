import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Pure parts of Agenix, the in-site AI assistant (no DB, no server-only), so
 * tests can reach them.
 */

/** Models offered in the picker. The first is the default. Any other model
 * id is allowed too (a gateway or reseller may name models its own way). */
export const AGENIX_MODELS = ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'] as const;
export type AgenixModel = string;
export const isAgenixModel = (v: unknown): v is AgenixModel =>
  typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:@/-]{1,119}$/.test(v);

/** Any Claude key: Anthropic's own (`sk-ant-…`) or one from a gateway or
 * reseller. Only rule: one token, no spaces. The real check is a test call. */
export const isUsableKey = (k: string) => /^[!-~]{16,400}$/.test(k);
export const isOfficialKey = (k: string) => k.startsWith('sk-ant-');

/**
 * The API address for a gateway or reseller key. Empty = Anthropic itself.
 * https only; a trailing `/` or `/v1` is dropped because the SDK adds
 * `/v1/messages` itself. Returns 'invalid' for anything else.
 */
export function normalizeBaseUrl(raw: string | null | undefined): string | null | 'invalid' {
  const v = (raw ?? '').trim();
  if (!v) return null;
  let u: URL;
  try {
    u = new URL(v);
  } catch {
    return 'invalid';
  }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.hash) return 'invalid';
  const path = u.pathname.replace(/\/+$/, '').replace(/\/v1$/, '');
  const out = `${u.origin}${path}`;
  return out === 'https://api.anthropic.com' ? null : out;
}

/**
 * The AI key is stored encrypted. The encryption key comes from
 * AGENIX_SECRET, or — so nothing new has to be set up on the server — is
 * derived from the database password the server already holds. If that
 * secret ever changes, the stored key simply stops decrypting and the CEO
 * enters it again; nothing else breaks.
 */
function secretKey(): Buffer {
  const base = process.env.AGENIX_SECRET || process.env.DB_PASSWORD || process.env.DATABASE_URL;
  if (!base) throw new Error('no secret available to encrypt the AI key');
  return Buffer.from(hkdfSync('sha256', base, 'persons-staff', 'agenix-ai-key-v1', 32));
}

export function sealKey(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', secretKey(), iv);
  const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), body.toString('base64url')].join('.');
}

/** null when it can't be opened (secret changed, tampered row). */
export function openKey(sealed: string | null | undefined): string | null {
  if (!sealed) return null;
  try {
    const [v, iv, tag, body] = sealed.split('.');
    if (v !== 'v1' || !iv || !tag || !body) return null;
    const d = createDecipheriv('aes-256-gcm', secretKey(), Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** The CEO is never limited; 0 = nobody else may use it today. */
export function overLimit(isCeo: boolean, used: number, limit: number): boolean {
  return !isCeo && used >= limit;
}

/** Limits on what a browser may send back as the conversation. */
export const MAX_HISTORY = 60;
export const MAX_HISTORY_BYTES = 400_000;
export const MAX_USER_TEXT = 4000;
export const MAX_STEPS = 8;

type Block = { type?: unknown; [k: string]: unknown };
type Msg = { role?: unknown; content?: unknown };

/**
 * Checks the conversation a browser sent: user/assistant turns only, content a
 * string or a list of blocks, within size limits. Returns null if it is not
 * acceptable. (Whatever the history says, every tool still runs with the
 * person's own permissions, so a forged history can't open anything more.)
 */
export function cleanHistory(raw: unknown): { role: 'user' | 'assistant'; content: string | Block[] }[] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_HISTORY) return null;
  if (JSON.stringify(raw).length > MAX_HISTORY_BYTES) return null;
  const out: { role: 'user' | 'assistant'; content: string | Block[] }[] = [];
  for (const m of raw as Msg[]) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) return null;
    if (typeof m.content === 'string') {
      if (!m.content.trim() || m.content.length > MAX_USER_TEXT * 4) return null;
    } else if (!Array.isArray(m.content)) {
      return null;
    } else {
      // Gaps a provider's stream can leave (null blocks) are dropped, not fatal:
      // one bad turn must not lock the person out of the chat for good.
      const blocks = (m.content as unknown[]).filter((b) => b !== null && b !== undefined);
      if (blocks.some((b) => typeof (b as Block).type !== 'string')) return null;
      if (blocks.length === 0) {
        if (m.role === 'user') return null;
        continue; // an empty answer adds nothing and the API would refuse it
      }
      out.push({ role: m.role, content: blocks as Block[] });
      continue;
    }
    out.push({ role: m.role, content: m.content as string | Block[] });
  }
  if (!out.length || out[0]!.role !== 'user') return null;
  return out;
}

/** Tool output handed back to the model is capped so one big list can't flood it. */
export function toolText(data: unknown, max = 40_000): string {
  const s = JSON.stringify(data ?? { ok: true });
  return s.length > max ? `${s.slice(0, max)}… (cut: ask for something narrower)` : s;
}
