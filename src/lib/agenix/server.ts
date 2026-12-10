import 'server-only';
import { sql } from '@/lib/db/client';
import { effectiveLevel, type AiLevel } from '@/lib/api/core';
import { isAgenixModel, openKey, AGENIX_MODELS, type AgenixModel } from '@/lib/agenix/core';
import { tashkentDayKey } from '@/lib/time';
import Anthropic from '@anthropic-ai/sdk';
import { openAIChat, shapeOf } from '@/lib/agenix/openai-compat';
import type { Profile } from '@/lib/auth/session';

export type AgenixSettings = {
  key: string | null;
  sealed: boolean;
  hint: string | null;
  /** A gateway or reseller API address; null = Anthropic itself. */
  baseUrl: string | null;
  model: AgenixModel;
  dailyLimit: number;
};

export async function loadAgenixSettings(): Promise<AgenixSettings> {
  const [row] = await sql<{ api_key_enc: string | null; key_hint: string | null; base_url: string | null; model: string; daily_limit: number }[]>`
    select api_key_enc, key_hint, base_url, model, daily_limit from agenix_settings where id`;
  const key = openKey(row?.api_key_enc);
  return {
    key,
    sealed: !!row?.api_key_enc,
    hint: row?.key_hint ?? null,
    baseUrl: row?.base_url ?? null,
    model: isAgenixModel(row?.model) ? row.model : AGENIX_MODELS[0],
    dailyLimit: row?.daily_limit ?? 50,
  };
}

export function heldRoles(p: Profile): string[] {
  return p.roles ?? [p.role];
}

/** The person's AI level (Settings › AI va API) — the same one API keys use. */
export async function agenixLevel(p: Profile): Promise<AiLevel> {
  const [row] = await sql<{ level: string | null }[]>`select level from ai_access where user_id = ${p.id}`;
  return effectiveLevel(heldRoles(p), row?.level);
}

export async function usedToday(userId: string): Promise<number> {
  const [row] = await sql<{ messages: number }[]>`
    select messages from agenix_usage where user_id = ${userId} and day = ${tashkentDayKey()}`;
  return row?.messages ?? 0;
}

/**
 * Counts one message against today's limit, atomically: returns false (and
 * counts nothing) when the person is already at the limit.
 */
export async function takeMessage(userId: string, limit: number | null): Promise<boolean> {
  const day = tashkentDayKey();
  const rows = await sql`
    insert into agenix_usage (user_id, day, messages) values (${userId}, ${day}, 1)
    on conflict (user_id, day) do update set messages = agenix_usage.messages + 1
    where ${limit === null} or agenix_usage.messages < ${limit ?? 0}
    returning messages`;
  return rows.length > 0;
}

export async function addTokens(userId: string, input: number, output: number) {
  await sql`
    insert into agenix_usage (user_id, day, input_tokens, output_tokens) values (${userId}, ${tashkentDayKey()}, ${input}, ${output})
    on conflict (user_id, day) do update set
      input_tokens = agenix_usage.input_tokens + excluded.input_tokens,
      output_tokens = agenix_usage.output_tokens + excluded.output_tokens`.catch((e) =>
    console.error('[agenix] usage failed', e instanceof Error ? e.message : e),
  );
}

export async function auditAgenix(userId: string, tool: string, args: unknown, ok: boolean, error?: string) {
  const trimmed = JSON.parse(JSON.stringify(args ?? {}, (_k, v) => (typeof v === 'string' && v.length > 300 ? `${v.slice(0, 300)}…` : v)));
  await sql`
    insert into api_audit (key_id, user_id, tool, args, ok, error, source)
    values (null, ${userId}, ${tool}, ${sql.json(trimmed)}, ${ok}, ${error ?? null}, 'agenix')
  `.catch((e) => console.error('[agenix] audit failed', e instanceof Error ? e.message : e));
}

/**
 * The client for the stored key. A gateway or reseller key goes to its own
 * address and gets the key in both usual headers (some read `x-api-key`,
 * some `Authorization`).
 */
export function agenixClient(key: string, baseUrl: string | null, opts: { maxRetries?: number; timeout?: number } = {}) {
  return new Anthropic({
    apiKey: key,
    maxRetries: opts.maxRetries ?? 2,
    ...(opts.timeout ? { timeout: opts.timeout } : {}),
    ...(baseUrl ? { baseURL: baseUrl, defaultHeaders: { 'x-api-key': key } } : {}),
  });
}

/** Anthropic-only extras (fallback beta, effort) are left out for other providers. */
export const isAnthropicDirect = (key: string, baseUrl: string | null) => !baseUrl && key.startsWith('sk-ant-');

export type KeyTest = { ok: true } | { ok: false; code: 'keyRejected' | 'noCredit' | 'modelNotFound' | 'unreachable' | 'testFailed'; detail?: string };

/** One tiny real call, so a wrong key, address or model shows up when saving, not in the chat. */
export async function testAgenixKey(key: string, baseUrl: string | null, model: string): Promise<KeyTest> {
  try {
    const res = (await agenixClient(key, baseUrl, { maxRetries: 0, timeout: 25_000 }).messages.create({
      model,
      max_tokens: 16,
      messages: [{ role: 'user', content: 'ping' }],
    })) as unknown;
    if (Array.isArray((res as { content?: unknown })?.content)) return { ok: true };
    // Not an Anthropic reply: an OpenAI-style reseller? (Agenix speaks both.)
    if (!baseUrl) return { ok: false, code: 'testFailed', detail: 'format' };
    return await testOpenAI(key, baseUrl, model);
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) return { ok: true }; // the key works, it is just busy
    // A reseller that only speaks the OpenAI format may 404 or refuse /v1/messages.
    if (baseUrl && !(e instanceof Anthropic.AuthenticationError)) {
      const t = await testOpenAI(key, baseUrl, model).catch(() => null);
      if (t?.ok) return t;
    }
    const msg = e instanceof Error ? e.message.slice(0, 200) : String(e);
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) return { ok: false, code: 'keyRejected' };
    if (/credit|balance|billing|quota|insufficient/i.test(msg)) return { ok: false, code: 'noCredit' };
    if (e instanceof Anthropic.NotFoundError || (e instanceof Anthropic.BadRequestError && /model/i.test(msg))) return { ok: false, code: 'modelNotFound' };
    if (e instanceof Anthropic.APIConnectionError) return { ok: false, code: 'unreachable' };
    console.error('[agenix] key test failed', msg);
    return { ok: false, code: 'testFailed', detail: e instanceof Anthropic.APIError ? String(e.status ?? '') : '' };
  }
}

async function testOpenAI(key: string, baseUrl: string, model: string): Promise<KeyTest> {
  try {
    const r = await openAIChat(baseUrl, key, { model, max_tokens: 16, messages: [{ role: 'user', content: 'ping' }] }, 25_000);
    if (r.msg) return { ok: true };
    if (r.status === 401 || r.status === 403) return { ok: false, code: 'keyRejected' };
    const raw = JSON.stringify(r.json ?? '').slice(0, 300);
    if (/credit|balance|billing|quota|insufficient/i.test(raw)) return { ok: false, code: 'noCredit' };
    if (r.status === 404 || /model/i.test(raw)) return { ok: false, code: 'modelNotFound' };
    console.error('[agenix] OpenAI-format key test failed', r.status, shapeOf(r.json));
    return { ok: false, code: 'testFailed', detail: String(r.status) };
  } catch {
    return { ok: false, code: 'unreachable' };
  }
}
