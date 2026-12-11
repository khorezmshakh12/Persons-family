import Anthropic from '@anthropic-ai/sdk';
import { cookies } from 'next/headers';
import { getAuthState, ACTIVE_ROLE_COOKIE } from '@/lib/auth/session';
import { runAsApiPrincipal } from '@/lib/api/principal';
import { runTool, toolsFor, MONEY_TOOLS } from '@/lib/api/tools';
import { describeCalls } from '@/lib/agenix/describe';
import { ToolError } from '@/lib/api/core';
import { cleanHistory, MAX_STEPS, MAX_USER_TEXT, overLimit, toolText } from '@/lib/agenix/core';
import { addTokens, agenixClient, agenixLevel, auditAgenix, heldRoles, isAnthropicDirect, loadAgenixSettings, takeMessage } from '@/lib/agenix/server';
import { tashkentDayKey } from '@/lib/time';
import { openAIChat, shapeOf, toOpenAI } from '@/lib/agenix/openai-compat';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

/**
 * Agenix — the corner AI assistant. The browser keeps the conversation and
 * sends it each turn; this route runs the model and the site tools as the
 * signed-in person (same permissions, same AI level as their API keys) and
 * streams back newline-delimited JSON events:
 *   {t:'text', v}            a piece of the answer
 *   {t:'tool', name}         a tool is being used (shown as a status line)
 *   {t:'confirm', calls}     the model wants to CHANGE something — the
 *                            person must approve; the browser sends the
 *                            conversation back with `approve: true|false`
 *   {t:'done', messages}     the full conversation to keep for next time
 *   {t:'error', code}
 */

type Msg = Anthropic.Beta.BetaMessageParam;
type ToolUse = Anthropic.Beta.BetaToolUseBlock;
type Mode = 'stream' | 'plain' | 'openai';
/** What format each provider address answered in (see ask()). */
const providerMode = new Map<string, Mode>();
/** Provider addresses that refused the effort setting. */
const noEffort = new Set<string>();
/** Longest silence allowed from the provider while it answers. */
const IDLE_MS = 45_000;

const CEO_RULES = `You work for the CEO, so you can do everything the CEO can do on the site: give or take stars (ball), warnings, give, edit (deadline, text, person, stars), approve, reject or delete tasks, review KPI plans, decide leave, post news, HR, finance and the rest — through the CEO tools.
- Look things up first (ids, current state, amounts) and act on the exact record. If the request is ambiguous (two people with the same name, unclear month or amount), ask one short question instead of guessing.
- Money: say the exact amount (so'm), the person and the month before the change. Never round or invent a figure.
- Every change is shown to the CEO as a card and runs only after they press «Tasdiqlash». One change per card when amounts are involved.`;

function system(p: { name: string; role: string; level: string; today: string; ceo: boolean }) {
  return [
    {
      type: 'text' as const,
      text: `You are Agenix, the AI assistant inside the Persons staff site (Persons LC, an English learning centre in Andijan, Uzbekistan).
You help staff find information on the site and, when allowed, make changes they could make themselves.

How you work:
- Get facts only from the tools. Never invent names, numbers, dates or statuses. If a tool says "forbidden", tell the person that this part of the site is not open to their role — do not try to get around it.
- You only reach site data through these tools. You cannot change code, settings or roles.${p.ceo ? '' : ' You cannot change salaries or payments, and you cannot delete anything.'} If asked for something no tool does, say so plainly and point to the page where a person can do it.
- Before a change (creating a task, changing a status, commenting, ticking a checklist…), say in one sentence what you are about to do, then call the tool. The site asks the person to confirm; if they decline, accept it.
- Reply in the language the person writes in (usually Uzbek, Latin script); keep it short and practical. Use short lists for several items. Money in so'm with spaces between thousands.
- Dates and times are Asia/Tashkent.`,
      cache_control: { type: 'ephemeral' as const },
    },
    {
      type: 'text' as const,
      text: `${p.ceo ? `${CEO_RULES}\n\n` : ''}The person you are talking to: ${p.name}, position "${p.role}". AI level: ${p.level === 'edit' ? 'may read and make changes' : 'read-only (no changes)'}. Today is ${p.today}.`,
    },
  ];
}

const line = (o: unknown) => `${JSON.stringify(o)}\n`;

/**
 * A refused conversation, with its shape (roles, block types, sizes — never
 * the text) in the log, so a broken turn can be traced (2026-12-11: two
 * blind 400s in production right after the CEO assistant went live).
 */
function refuse(why: string, raw: unknown) {
  const kind = (b: unknown) => (b && typeof (b as { type?: unknown }).type === 'string' ? (b as { type: string }).type : String(b));
  const shape = Array.isArray(raw)
    ? raw.slice(-6).map((m: { role?: unknown; content?: unknown }) => {
        const c = m?.content;
        return `${String(m?.role)}:${typeof c === 'string' ? `s${c.length}` : Array.isArray(c) ? `[${c.map(kind).join(',')}]` : typeof c}`;
      })
    : typeof raw;
  console.error('[agenix] refused', why, Array.isArray(raw) ? raw.length : '-', JSON.stringify(shape));
  return Response.json({ error: 'invalidInput' }, { status: 400 });
}

export async function POST(req: Request) {
  const { profile } = await getAuthState();
  if (!profile) return Response.json({ error: 'sessionExpired' }, { status: 401 });

  let body: { messages?: unknown; approve?: unknown };
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: 'invalidInput' }, { status: 400 });
  }
  const history = cleanHistory(body.messages) as Msg[] | null;
  if (!history) return refuse('history', body.messages);

  const [settings, level] = await Promise.all([loadAgenixSettings(), agenixLevel(profile)]);
  if (level === 'off') return Response.json({ error: 'aiOff' }, { status: 403 });
  if (!settings.key) return Response.json({ error: 'notConfigured' }, { status: 409 });

  const last = history[history.length - 1]!;
  const approving = typeof body.approve === 'boolean';
  const pending = approving && last.role === 'assistant' && Array.isArray(last.content)
    ? (last.content as Anthropic.Beta.BetaContentBlockParam[]).filter((b): b is ToolUse => b.type === 'tool_use')
    : [];
  if (approving && pending.length === 0) return refuse('noPending', body.messages);
  if (!approving) {
    if (last.role !== 'user' || typeof last.content !== 'string' || last.content.length > MAX_USER_TEXT) {
      return refuse('lastTurn', body.messages);
    }
    const isCeo = heldRoles(profile).includes('ceo');
    const limit = isCeo ? null : settings.dailyLimit;
    if (limit !== null && overLimit(false, 0, limit)) return Response.json({ error: 'limit' }, { status: 429 });
    if (!(await takeMessage(profile.id, limit))) return Response.json({ error: 'limit' }, { status: 429 });
  }

  // A person who holds the CEO role gets the CEO's assistant, whatever role
  // they have switched to in the browser (owner, 2026-12-11: Agenix can do
  // all the CEO can — only for the CEO). Everyone else: their active role.
  const ceo = heldRoles(profile).includes('ceo') && level === 'edit';
  const activeRole = ceo ? 'ceo' : (await cookies()).get(ACTIVE_ROLE_COOKIE)?.value;
  const principal = { uid: profile.id, keyId: 'agenix', level, issuedAt: Math.floor(Date.now() / 1000), activeRole } as const;
  const tools = toolsFor(level, { ceo });
  const writeNames = new Set(tools.filter((t) => t.write).map((t) => t.name));
  const apiTools: Anthropic.Beta.BetaToolUnion[] = tools.map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.input as Anthropic.Beta.BetaTool.InputSchema,
  }));
  // No call may hang: 2 min per call at most (the SDK default is 10 min).
  const client = agenixClient(settings.key, settings.baseUrl, { maxRetries: 1, timeout: 120_000 });
  const direct = isAnthropicDirect(settings.key, settings.baseUrl);
  // Low effort = fast answers. The fallback beta exists only on Anthropic's
  // own API; a reseller gets just the effort, unless it once refused it.
  const extras = (): Pick<Anthropic.Beta.MessageCreateParams, 'output_config' | 'betas' | 'fallbacks'> =>
    direct
      ? { output_config: { effort: 'low' }, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }
      : settings.baseUrl && noEffort.has(settings.baseUrl)
        ? {}
        : { output_config: { effort: 'low' } };
  const sys = system({
    name: `${profile.first_name} ${profile.last_name}`.trim(),
    role: ceo ? 'ceo' : profile.role,
    level,
    today: tashkentDayKey(),
    ceo,
  });

  async function runCalls(calls: ToolUse[], allowWrites: boolean, send: (o: unknown) => void) {
    const results: Anthropic.Beta.BetaToolResultBlockParam[] = [];
    for (const call of calls) {
      const args = (call.input ?? {}) as Record<string, unknown>;
      if (writeNames.has(call.name) && !allowWrites) {
        results.push({ type: 'tool_result', tool_use_id: call.id, content: 'The person declined this change. Do not retry it.', is_error: true });
        await auditAgenix(profile!.id, call.name, args, false, 'declined');
        continue;
      }
      send({ t: 'tool', name: call.name });
      try {
        const data = await runAsApiPrincipal(principal, () => runTool(level as 'read' | 'edit', call.name, args, { ceo }));
        results.push({ type: 'tool_result', tool_use_id: call.id, content: toolText(data) });
        await auditAgenix(profile!.id, call.name, args, true);
      } catch (e) {
        const known = e instanceof ToolError;
        if (!known) console.error('[agenix] tool failed', call.name, e instanceof Error ? e.message : e);
        const msg = known ? e.message : 'internal error';
        results.push({ type: 'tool_result', tool_use_id: call.id, content: msg, is_error: true });
        await auditAgenix(profile!.id, call.name, args, false, known ? msg : e instanceof Error ? e.message.slice(0, 300) : 'error');
      }
    }
    return results;
  }

  /**
   * One model turn, in whatever format the key's provider speaks:
   *  - 'stream': Anthropic Messages API, streamed (the default);
   *  - 'plain':  the same without streaming (some resellers send no chunks);
   *  - 'openai': an OpenAI-style reseller (/v1/chat/completions); the reply
   *              is turned back into the Anthropic shape, so the loop below
   *              does not change.
   * What worked is remembered per provider address.
   */
  const mode = { v: (settings.baseUrl && providerMode.get(settings.baseUrl)) || 'stream' } as { v: Mode };
  const remember = (m: Mode) => {
    mode.v = m;
    if (settings.baseUrl) providerMode.set(settings.baseUrl, m);
  };
  async function ask(messages: Msg[], send: (o: unknown) => void): Promise<Anthropic.Beta.BetaMessage> {
    const base = { model: settings.model, max_tokens: 16000, system: sys, tools: apiTools, messages };
    if (mode.v === 'stream') {
      for (let attempt = 0; attempt < 2; attempt++) {
        let got = false;
        let stalled = false;
        const s = client.beta.messages.stream({ ...base, ...extras() });
        // A provider that goes silent mid-answer must not leave the person
        // waiting: no event for IDLE_MS → abort and ask again.
        let timer = setTimeout(() => ((stalled = true), s.abort()), IDLE_MS);
        s.on('streamEvent', () => {
          clearTimeout(timer);
          timer = setTimeout(() => ((stalled = true), s.abort()), IDLE_MS);
        });
        s.on('text', (v) => {
          got = true;
          send({ t: 'text', v });
        });
        try {
          return await s.finalMessage();
        } catch (e) {
          if (!direct && settings.baseUrl && e instanceof Anthropic.BadRequestError && /output_config|effort/i.test(e.message) && !noEffort.has(settings.baseUrl)) {
            noEffort.add(settings.baseUrl);
            continue;
          }
          if (stalled && !got && attempt === 0) {
            console.error('[agenix] provider went silent, asking again');
            continue;
          }
          if (stalled) throw new Error('stalled');
          // A real answer from the API (bad key, limit, bad request) is final.
          if (got || (e instanceof Anthropic.APIError && e.status)) throw e;
          console.error('[agenix] stream failed, asking without streaming', e instanceof Error ? e.message.slice(0, 200) : e);
          remember('plain');
          break;
        } finally {
          clearTimeout(timer);
        }
      }
    }
    if (mode.v === 'plain') {
      const msg = (await client.beta.messages.create({ ...base, stream: false })) as unknown;
      if (Array.isArray((msg as { content?: unknown })?.content)) {
        const m = msg as Anthropic.Beta.BetaMessage;
        for (const b of m.content) if (b.type === 'text' && b.text) send({ t: 'text', v: b.text });
        return m;
      }
      console.error('[agenix] not an Anthropic reply, trying the OpenAI format; shape:', shapeOf(msg));
      if (!settings.baseUrl) throw new Error('unexpected reply from the AI provider');
      remember('openai');
    }
    const r = await openAIChat(settings.baseUrl!, settings.key!, toOpenAI(sys, messages as never, apiTools as never, settings.model, 16000), 170_000);
    if (!r.msg) {
      console.error('[agenix] OpenAI-format call failed', r.status, shapeOf(r.json));
      if (r.status === 401 || r.status === 403) throw new Anthropic.AuthenticationError(401, r.json as object, 'key rejected', new Headers());
      if (r.status === 429) throw new Anthropic.RateLimitError(429, r.json as object, 'busy', new Headers());
      throw new Error(`AI provider answered ${r.status}`);
    }
    for (const b of r.msg.content) if (b.type === 'text' && b.text) send({ t: 'text', v: b.text });
    return r.msg as unknown as Anthropic.Beta.BetaMessage;
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const enc = new TextEncoder();
      let closed = false;
      const send = (o: unknown) => {
        if (!closed) controller.enqueue(enc.encode(line(o)));
      };
      // Keeps the connection alive while a tool or the model works.
      const ping = setInterval(() => send({ t: 'ping' }), 10_000);
      const t0 = Date.now();
      let steps = 0;
      const messages: Msg[] = [...history];
      let tokensIn = 0;
      let tokensOut = 0;
      try {
        if (approving) {
          messages.push({ role: 'user', content: await runCalls(pending, body.approve === true, send) });
        }
        for (let step = 0; step < MAX_STEPS; step++) {
          steps = step + 1;
          const msg = await ask(messages, send);
          tokensIn += (msg.usage.input_tokens ?? 0) + (msg.usage.cache_read_input_tokens ?? 0) + (msg.usage.cache_creation_input_tokens ?? 0);
          tokensOut += msg.usage.output_tokens ?? 0;
          messages.push({ role: 'assistant', content: msg.content.filter(Boolean) as Anthropic.Beta.BetaContentBlockParam[] });

          if (msg.stop_reason === 'refusal') {
            send({ t: 'error', code: 'refusal' });
            break;
          }
          const calls = msg.content.filter((b): b is ToolUse => b.type === 'tool_use');
          if (msg.stop_reason === 'max_tokens' && calls.length) {
            // A cut-off tool call must not run. Drop the turn and stop.
            messages.pop();
            send({ t: 'error', code: 'tooLong' });
            break;
          }
          // Some providers say end_turn even with a tool call in the answer:
          // the call decides, so it is never left hanging unanswered.
          if (calls.length === 0) break;
          if (calls.some((c) => writeNames.has(c.name))) {
            const writes = calls.filter((c) => writeNames.has(c.name));
            const about = await runAsApiPrincipal(principal, () => describeCalls(writes.map((c) => ({ id: c.id, name: c.name, input: (c.input ?? {}) as Record<string, unknown> })))).catch(
              (e) => (console.error('[agenix] describe failed', e instanceof Error ? e.message : e), {} as Record<string, never>),
            );
            send({ t: 'confirm', calls: writes.map((c) => ({ id: c.id, name: c.name, input: c.input, money: MONEY_TOOLS.has(c.name), lines: about[c.id] ?? [] })) });
            break;
          }
          messages.push({ role: 'user', content: await runCalls(calls, false, send) });
          if (step === MAX_STEPS - 1) send({ t: 'error', code: 'tooManySteps' });
        }
      } catch (e) {
        const code =
          e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError ? 'badKey'
          : e instanceof Anthropic.RateLimitError || (e instanceof Error && e.message === 'stalled') ? 'busy'
          : e instanceof Anthropic.BadRequestError ? 'badRequest'
          : 'failed';
        console.error('[agenix] model call failed', code, e instanceof Error ? e.message.slice(0, 300) : e);
        send({ t: 'error', code });
      } finally {
        // A trailing tool call with no result can't be sent back next time;
        // keep it only when it is waiting for the person's approval.
        clearInterval(ping);
        send({ t: 'done', messages });
        closed = true;
        console.log('[agenix] turn', JSON.stringify({ ms: Date.now() - t0, steps, model: settings.model, mode: mode.v, in: tokensIn, out: tokensOut }));
        await addTokens(profile!.id, tokensIn, tokensOut);
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store', 'x-accel-buffering': 'no' },
  });
}
