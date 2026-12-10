import { NextRequest, NextResponse } from 'next/server';
import { authenticate } from '@/lib/api/handle';
import { toolsFor } from '@/lib/api/tools';

// REST: GET /staff/api/v1/tools — the tools this key may call.
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const key = await authenticate(req);
  if (!key) return NextResponse.json({ error: 'invalid or missing API key' }, { status: 401 });
  return NextResponse.json({
    level: key.level,
    tools: toolsFor(key.level).map((t) => ({ name: t.name, description: t.description, write: t.write, input: t.input })),
  });
}
