import { NextRequest, NextResponse } from 'next/server';
import { authenticate, callTool } from '@/lib/api/handle';
import { toolsFor } from '@/lib/api/tools';

// MCP server (Model Context Protocol, Streamable HTTP, JSON responses) for
// AI clients — Claude Desktop / claude.ai / Claude Code, ChatGPT, Cursor…
// Auth: `Authorization: Bearer psk_…` (Settings › AI va API). Each call runs
// as the key owner within their own site permissions; see lib/api/tools.ts.

export const dynamic = 'force-dynamic';

const PROTOCOL = '2025-06-18';
const SERVER = { name: 'persons-staff', title: 'Persons Staff', version: '1.0.0' };
const INSTRUCTIONS =
  'Persons LC staff site data (Uzbekistan, Asia/Tashkent time, amounts in UZS). ' +
  'Call whoami first to see whose access this is. Use search to find anything by name, phone or words. ' +
  'Everything is limited to what this staff member can see or do in the site.';

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

const reply = (id: Rpc['id'], result: unknown) => ({ jsonrpc: '2.0', id: id ?? null, result });
const fail = (id: Rpc['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });

export async function POST(req: NextRequest) {
  const key = await authenticate(req);
  if (!key) {
    return NextResponse.json(fail(null, -32001, 'invalid or missing API key'), {
      status: 401,
      headers: { 'WWW-Authenticate': 'Bearer realm="persons-staff"' },
    });
  }

  let body: Rpc | Rpc[];
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(fail(null, -32700, 'parse error'), { status: 400 });
  }

  const one = async (m: Rpc) => {
    if (m.id === undefined || m.id === null) return null; // notification
    switch (m.method) {
      case 'initialize':
        return reply(m.id, { protocolVersion: PROTOCOL, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER, instructions: INSTRUCTIONS });
      case 'ping':
        return reply(m.id, {});
      case 'tools/list':
        return reply(m.id, {
          tools: toolsFor(key.level).map((t) => ({
            name: t.name,
            description: t.description,
            inputSchema: t.input,
            annotations: { readOnlyHint: !t.write, destructiveHint: false, openWorldHint: false },
          })),
        });
      case 'tools/call': {
        const name = String(m.params?.name ?? '');
        const args = (m.params?.arguments ?? {}) as Record<string, unknown>;
        const r = await callTool(key, name, args);
        return reply(m.id, r.ok
          ? { content: [{ type: 'text', text: JSON.stringify(r.data) }], isError: false }
          : { content: [{ type: 'text', text: r.error }], isError: true });
      }
      default:
        return fail(m.id, -32601, `method not found: ${m.method}`);
    }
  };

  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map(one))).filter(Boolean);
    return out.length ? NextResponse.json(out) : new NextResponse(null, { status: 202 });
  }
  const out = await one(body);
  return out ? NextResponse.json(out) : new NextResponse(null, { status: 202 });
}

// No server-initiated stream; clients fall back to plain POST.
export function GET() {
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } });
}
