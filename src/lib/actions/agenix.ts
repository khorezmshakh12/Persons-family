'use server';

import { z } from 'zod';
import { sql } from '@/lib/db/client';
import { getAuthState } from '@/lib/auth/session';
import { AGENIX_MODELS, isAgenixModel, isUsableKey, normalizeBaseUrl, sealKey, type AgenixModel } from '@/lib/agenix/core';
import { agenixLevel, heldRoles, loadAgenixSettings, testAgenixKey, usedToday } from '@/lib/agenix/server';
import { startOfTashkentMonthKey, tashkentDayKey } from '@/lib/time';
import type { AiLevel } from '@/lib/api/core';

/** Agenix — the corner AI assistant. The CEO sets the key, model and daily
 * limit; everyone else only reads their own status. */

export type AgenixStatus = {
  level: AiLevel;
  configured: boolean;
  isCeo: boolean;
  used: number;
  limit: number | null;
};

export async function getAgenixStatusAction(): Promise<AgenixStatus | { error: string }> {
  const { profile } = await getAuthState();
  if (!profile) return { error: 'sessionExpired' };
  try {
    const isCeo = heldRoles(profile).includes('ceo');
    const [s, level, used] = await Promise.all([loadAgenixSettings(), agenixLevel(profile), usedToday(profile.id)]);
    return { level, configured: !!s.key, isCeo, used, limit: isCeo ? null : s.dailyLimit };
  } catch (e) {
    console.error('[agenix] status failed', e instanceof Error ? e.message : e);
    return { error: 'loadFailed' };
  }
}

export type AgenixUsageRow = { name: string; today: number; month: number; tokens: number };
export type AgenixAdmin = {
  hint: string | null;
  sealed: boolean;
  readable: boolean;
  baseUrl: string | null;
  model: AgenixModel;
  models: readonly AgenixModel[];
  dailyLimit: number;
  usage: AgenixUsageRow[];
};

function ceo({ profile }: Awaited<ReturnType<typeof getAuthState>>) {
  if (!profile) return { error: 'sessionExpired' as const };
  if (!heldRoles(profile).includes('ceo')) return { error: 'forbidden' as const };
  return { profile };
}

export async function getAgenixAdminAction(): Promise<AgenixAdmin | { error: string }> {
  const c = ceo(await getAuthState());
  if (!c.profile) return { error: c.error };
  try {
    const s = await loadAgenixSettings();
    const usage = await sql<{ first_name: string; last_name: string; today: number; month: number; tokens: number }[]>`
      select p.first_name, p.last_name,
        coalesce(sum(u.messages) filter (where u.day = ${tashkentDayKey()}), 0)::int as today,
        coalesce(sum(u.messages), 0)::int as month,
        coalesce(sum(u.input_tokens + u.output_tokens), 0)::float8 as tokens
      from agenix_usage u join profiles p on p.id = u.user_id
      where u.day >= ${startOfTashkentMonthKey()}
      group by p.id, p.first_name, p.last_name
      order by month desc limit 50`;
    return {
      hint: s.hint,
      sealed: s.sealed,
      readable: !!s.key,
      baseUrl: s.baseUrl,
      model: s.model,
      models: AGENIX_MODELS,
      dailyLimit: s.dailyLimit,
      usage: usage.map((u) => ({ name: `${u.first_name} ${u.last_name}`.trim(), today: u.today, month: u.month, tokens: u.tokens })),
    };
  } catch (e) {
    console.error('[agenix] admin load failed', e instanceof Error ? e.message : e);
    return { error: 'loadFailed' };
  }
}

const settingsSchema = z.object({
  key: z.string().trim().max(400).optional(),
  baseUrl: z.string().trim().max(300).optional(),
  model: z.string().trim().refine(isAgenixModel),
  dailyLimit: z.number().int().min(0).max(1000),
});

/**
 * CEO only. An empty `key` keeps the current one. Any Claude key is accepted
 * (Anthropic's own or a gateway/reseller one, with its API address); before
 * anything is saved, one tiny real call proves the key, address and model work.
 */
export async function saveAgenixSettingsAction(input: {
  key?: string;
  baseUrl?: string;
  model: string;
  dailyLimit: number;
}): Promise<{ error?: string; detail?: string }> {
  const c = ceo(await getAuthState());
  if (!c.profile) return { error: c.error };
  const p = settingsSchema.safeParse(input);
  if (!p.success) return { error: 'invalidInput' };
  const key = p.data.key || '';
  if (key && !isUsableKey(key)) return { error: 'badKey' };
  const baseUrl = normalizeBaseUrl(p.data.baseUrl);
  if (baseUrl === 'invalid') return { error: 'badUrl' };
  try {
    const s = await loadAgenixSettings();
    const useKey = key || s.key;
    if (useKey && (key || baseUrl !== s.baseUrl || p.data.model !== s.model)) {
      const t = await testAgenixKey(useKey, baseUrl, p.data.model);
      if (!t.ok) return { error: t.code, detail: t.detail };
    }
    if (key) {
      await sql`
        update agenix_settings set api_key_enc = ${sealKey(key)}, key_hint = ${key.slice(-4)}, base_url = ${baseUrl},
          model = ${p.data.model}, daily_limit = ${p.data.dailyLimit}, updated_by = ${c.profile.id}, updated_at = now()
        where id`;
    } else {
      await sql`
        update agenix_settings set base_url = ${baseUrl}, model = ${p.data.model}, daily_limit = ${p.data.dailyLimit},
          updated_by = ${c.profile.id}, updated_at = now()
        where id`;
    }
    return {};
  } catch (e) {
    console.error('[agenix] save failed', e instanceof Error ? e.message : e);
    return { error: 'saveFailed' };
  }
}

/** CEO only: removes the AI key; Agenix stops for everyone until a new one is set. */
export async function clearAgenixKeyAction(): Promise<{ error?: string }> {
  const c = ceo(await getAuthState());
  if (!c.profile) return { error: c.error };
  try {
    await sql`update agenix_settings set api_key_enc = null, key_hint = null, updated_by = ${c.profile.id}, updated_at = now() where id`;
    return {};
  } catch (e) {
    console.error('[agenix] clear failed', e instanceof Error ? e.message : e);
    return { error: 'saveFailed' };
  }
}
