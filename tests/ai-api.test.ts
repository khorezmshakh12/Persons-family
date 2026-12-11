import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { effectiveLevel, hashKey, isKeyShape, keyFromHeaders, newKey, rateLimited, RATE_LIMIT, toDeadline } from '../src/lib/api/core';

test('everyone starts read-only; CEO is always edit; stored level wins for others', () => {
  assert.equal(effectiveLevel(['teacher'], null), 'read');
  assert.equal(effectiveLevel(['teacher'], 'off'), 'off');
  assert.equal(effectiveLevel(['teacher'], 'edit'), 'edit');
  assert.equal(effectiveLevel(['teacher'], 'bogus'), 'read');
  assert.equal(effectiveLevel(['it_developer', 'ceo'], 'off'), 'edit');
});

test('keys: shape, uniqueness, only the hash is a stable lookup', () => {
  const a = newKey();
  const b = newKey();
  assert.ok(isKeyShape(a.key) && isKeyShape(b.key));
  assert.notEqual(a.key, b.key);
  assert.equal(a.hash, hashKey(a.key));
  assert.equal(a.hash.length, 64);
  assert.ok(!a.hash.includes(a.key.slice(4, 20)));
  assert.equal(a.prefix, a.key.slice(0, 10));
  assert.ok(!isKeyShape('psk_short') && !isKeyShape(`xx_${a.key.slice(3)}`));
});

test('key is read from Bearer or X-API-Key', () => {
  assert.equal(keyFromHeaders(new Headers({ authorization: 'Bearer psk_abc' })), 'psk_abc');
  assert.equal(keyFromHeaders(new Headers({ 'x-api-key': 'psk_xyz' })), 'psk_xyz');
  assert.equal(keyFromHeaders(new Headers()), null);
});

test('rate limit: 120 a minute per key, then resets', () => {
  const t0 = 1_000_000;
  for (let i = 0; i < RATE_LIMIT; i++) assert.equal(rateLimited('k1', t0 + i), false);
  assert.equal(rateLimited('k1', t0 + 500), true);
  assert.equal(rateLimited('k2', t0 + 500), false);
  assert.equal(rateLimited('k1', t0 + 61_000), false);
});

test('deadlines are Tashkent time', () => {
  assert.equal(toDeadline('2026-12-12'), '2026-12-12T18:00:00+05:00');
  assert.equal(toDeadline('2026-12-12T09:30'), '2026-12-12T09:30:00+05:00');
  assert.equal(toDeadline('2026-12-12T04:30:00Z'), '2026-12-12T04:30:00.000Z');
  assert.throws(() => toDeadline('tomorrow'));
});

const tools = readFileSync('src/lib/api/tools.ts', 'utf8');
const blocks = [...tools.matchAll(/name: '([a-z_]+)',\s*\n\s*description:[\s\S]*?write: (true|false)/g)].map((m) => ({ name: m[1]!, write: m[2] === 'true' }));

test('tool list: read tools never write, no money / delete / raw-SQL tools', () => {
  assert.ok(blocks.length >= 20, `parsed ${blocks.length} tools`);
  for (const b of blocks) {
    assert.ok(!/delete|remove|pay|charge|balance|salary|finance_entry|sql|query_db|exec/.test(b.name), `${b.name} must not be a tool`);
    if (/^(list_|get_|search|whoami|my_|team_|ops_|staff_|company_)/.test(b.name)) assert.equal(b.write, false, `${b.name} is a read tool`);
  }
  assert.ok(tools.includes("all.filter((t) => level === 'edit' || !t.write)"), 'read keys must not see write tools');
  assert.ok(tools.includes('const all = opts.ceo ? [...TOOLS, ...(CEO_TOOLS as Tool[])] : TOOLS;'), 'CEO tools only on request');
});

test('API requests act as the key owner through getAuthState, never via cookie', () => {
  const s = readFileSync('src/lib/auth/session.ts', 'utf8');
  assert.ok(s.includes('currentApiPrincipal()'));
  assert.ok(s.includes('api ? apiUser(api) : await getCurrentUser()'));
  const route = readFileSync('src/app/api/mcp/route.ts', 'utf8');
  assert.ok(route.indexOf('authenticate(req)') < route.indexOf('req.json()'), 'key checked before the body is read');
  const handle = readFileSync('src/lib/api/handle.ts', 'utf8');
  assert.ok(handle.includes('runAsApiPrincipal') && handle.includes('rateLimited') && handle.includes('audit('));
});

test('only the CEO sets levels; turning someone off revokes their keys', () => {
  const a = readFileSync('src/lib/actions/ai-access.ts', 'utf8');
  const fn = a.slice(a.indexOf('export async function setAiLevelAction'));
  assert.ok(fn.includes("if (!m.isCeo) return { error: 'forbidden' }"));
  assert.ok(fn.includes("if (level === 'off') await tx`update api_keys set revoked_at"));
});
