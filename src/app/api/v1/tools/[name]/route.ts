import { NextRequest, NextResponse } from 'next/server';
import { authenticate, callTool } from '@/lib/api/handle';

// REST: POST /staff/api/v1/tools/<name> with a JSON body of arguments.
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest, { params }: { params: Promise<{ name: string }> }) {
  const key = await authenticate(req);
  if (!key) return NextResponse.json({ error: 'invalid or missing API key' }, { status: 401 });
  const { name } = await params;
  let args: Record<string, unknown> = {};
  try {
    const text = await req.text();
    if (text.trim()) args = JSON.parse(text);
  } catch {
    return NextResponse.json({ error: 'body must be JSON' }, { status: 400 });
  }
  const r = await callTool(key, name, args);
  return r.ok ? NextResponse.json({ data: r.data }) : NextResponse.json({ error: r.error }, { status: r.status });
}
