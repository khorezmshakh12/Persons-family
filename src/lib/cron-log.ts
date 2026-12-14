import 'server-only';
import type { NextRequest } from 'next/server';
import { sql } from '@/lib/db/client';
import { botJobMode } from '@/lib/bot-jobs';
import { runMuted } from '@/lib/bot-mute';
import { tashkentDayKey } from '@/lib/time';
import { botOffReason } from '@/lib/work-calendar';

/** Wraps a cron handler so every authorised run lands in cron_runs (shown
 * in Platforma › Tizim holati). Rejected (401) calls are not logged, so a
 * stranger hitting the URL can't fill the table. Logging never fails a run.
 *
 * Bot o'chirgichi (Platforma › Bot va dam olish kunlari, 2026-12-14): on a
 * day the CEO switched this bot off, a 'skip' job (penalties) does nothing
 * and a 'mute' job runs its data work with every Telegram send dropped
 * (lib/bot-mute.ts). The check fails open: if it errors, the bot runs. */
export function withCronLog(job: string, handler: (req: NextRequest) => Promise<Response>) {
  return async (req: NextRequest): Promise<Response> => {
    const started = new Date().toISOString();
    const authorised = !!process.env.CRON_SECRET && req.headers.get('authorization') === `Bearer ${process.env.CRON_SECRET}`;
    const kind = req.nextUrl?.searchParams.get('kind');
    const key = kind ? `${job}:${kind}` : job;
    const off = authorised ? await botOffReason(key, tashkentDayKey()).catch(() => null) : null;

    if (off && botJobMode(key) === 'skip') {
      const res = Response.json({ ok: true, skipped: 'bot-off', reason: off, job: key });
      await sql`insert into cron_runs (job, started_at, finished_at, ok, detail)
        values (${job}, ${started}, now(), true, ${JSON.stringify({ skipped: 'bot-off', reason: off, job: key })})`.catch(() => {});
      return res;
    }

    let res: Response;
    try {
      res = off ? await runMuted(off, () => handler(req)) : await handler(req);
    } catch (error) {
      await sql`insert into cron_runs (job, started_at, finished_at, ok, detail)
        values (${job}, ${started}, now(), false, ${String(error instanceof Error ? error.message : error).slice(0, 500)})`.catch(() => {});
      throw error;
    }
    if (res.status !== 401) {
      const body = await res.clone().text().catch(() => '');
      const detail = off ? `[jim: ${off}] ${body}` : body;
      await sql`insert into cron_runs (job, started_at, finished_at, ok, detail)
        values (${job}, ${started}, now(), ${res.status < 400}, ${detail.slice(0, 500)})`.catch(() => {});
    }
    return res;
  };
}
