/**
 * Agenix over an OpenAI-style reseller (`/v1/chat/completions`). Many Claude
 * resellers only speak this format. The chat history stays in Anthropic's
 * shape everywhere else; these pure functions translate one turn there and
 * back, so the tool loop does not change.
 */

type Block = { type: string; [k: string]: unknown };
type AMsg = { role: 'user' | 'assistant'; content: string | Block[] };
type ATool = { name: string; description?: string; input_schema: unknown };

export type OAIMessage =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[] }
  | { role: 'tool'; tool_call_id: string; content: string };

const textOf = (c: unknown): string =>
  typeof c === 'string'
    ? c
    : Array.isArray(c)
      ? c.map((b: Block) => (b?.type === 'text' ? String(b.text ?? '') : '')).join('')
      : '';

export function toOpenAI(system: { text: string }[], messages: AMsg[], tools: ATool[], model: string, maxTokens: number) {
  const out: OAIMessage[] = [{ role: 'system', content: system.map((s) => s.text).join('\n\n') }];
  for (const m of messages) {
    if (typeof m.content === 'string') {
      out.push({ role: m.role, content: m.content } as OAIMessage);
      continue;
    }
    if (m.role === 'assistant') {
      const calls = m.content
        .filter((b) => b.type === 'tool_use')
        .map((b) => ({ id: String(b.id), type: 'function' as const, function: { name: String(b.name), arguments: JSON.stringify(b.input ?? {}) } }));
      out.push({ role: 'assistant', content: textOf(m.content) || null, ...(calls.length ? { tool_calls: calls } : {}) });
      continue;
    }
    for (const b of m.content) {
      if (b.type === 'tool_result') {
        out.push({ role: 'tool', tool_call_id: String(b.tool_use_id), content: (b.is_error ? 'ERROR: ' : '') + textOf(b.content) });
      }
    }
    const text = textOf(m.content);
    if (text) out.push({ role: 'user', content: text });
  }
  return {
    model,
    max_tokens: maxTokens,
    messages: out,
    ...(tools.length
      ? { tools: tools.map((t) => ({ type: 'function', function: { name: t.name, description: t.description ?? '', parameters: t.input_schema } })) }
      : {}),
  };
}

/** The reseller's reply as an Anthropic-shaped message (text + tool_use blocks), or null. */
export function fromOpenAI(res: unknown): {
  content: Block[];
  stop_reason: string;
  usage: { input_tokens: number; output_tokens: number };
} | null {
  const r = res as {
    choices?: { message?: { content?: unknown; tool_calls?: unknown[] }; finish_reason?: string }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  const ch = r?.choices?.[0];
  if (!ch?.message) return null;
  const content: Block[] = [];
  const text = textOf(ch.message.content);
  if (text) content.push({ type: 'text', text });
  for (const raw of ch.message.tool_calls ?? []) {
    const c = raw as { id?: string; function?: { name?: string; arguments?: string } };
    if (!c?.function?.name) continue;
    let input: unknown = {};
    try {
      input = JSON.parse(c.function.arguments || '{}');
    } catch {
      input = {};
    }
    content.push({ type: 'tool_use', id: c.id || `call_${content.length}`, name: c.function.name, input });
  }
  const f = ch.finish_reason;
  const stop_reason = content.some((b) => b.type === 'tool_use') ? 'tool_use' : f === 'length' ? 'max_tokens' : f === 'content_filter' ? 'refusal' : 'end_turn';
  return { content, stop_reason, usage: { input_tokens: r.usage?.prompt_tokens ?? 0, output_tokens: r.usage?.completion_tokens ?? 0 } };
}

/** The top-level keys of an unknown reply, for the log (never values). */
export const shapeOf = (v: unknown) => (v && typeof v === 'object' ? Object.keys(v).slice(0, 12).join(',') : typeof v);

/** One OpenAI-format call to a reseller. */
export async function openAIChat(baseUrl: string, key: string, body: unknown, timeoutMs: number) {
  const r = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}`, 'x-api-key': key },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = (await r.json().catch(() => null)) as unknown;
  return { status: r.status, ok: r.ok, json, msg: r.ok ? fromOpenAI(json) : null };
}
