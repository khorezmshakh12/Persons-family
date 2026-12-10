import 'server-only';
import { sql } from '@/lib/db/client';
import { effectiveLevel, type AiLevel } from '@/lib/api/core';
import { isAgenixModel, openKey, AGENIX_MODELS, type AgenixModel } from '@/lib/agenix/core';
import { tashkentDayKey } from '@/lib/time';
import type { Profile } from '@/lib/auth/session';

export type AgenixSettings = { key: string | null; sealed: boolean; hint: string | null; model: AgenixModel; dailyLimit: number };

export async function loadAgenixSettings(): Promise<AgenixSettings> {
  const [row] = await sql<{ api_key_enc: string | null; key_hint: string | null; model: string; daily_limit: number }[]>`
    select api_key_enc, key_hint, model, daily_limit from agenix_settings where id`;
  const key = openKey(row?.api_key_enc);
  return {
    key,
    sealed: !!row?.api_key_enc,
    hint: row?.key_hint ?? null,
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
