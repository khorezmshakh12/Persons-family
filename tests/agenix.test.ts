import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cleanHistory, isAgenixModel, isUsableKey, normalizeBaseUrl, openKey, overLimit, sealKey, toolText, MAX_HISTORY } from '../src/lib/agenix/core';

process.env.AGENIX_SECRET ??= 'test-secret-for-agenix';

test('the AI key is stored encrypted and opens only unchanged', () => {
  const key = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
  const sealed = sealKey(key);
  assert.ok(!sealed.includes('abcdefghij'), 'no plain key in the stored value');
  assert.notEqual(sealKey(key), sealed, 'fresh IV each time');
  assert.equal(openKey(sealed), key);
  const parts = sealed.split('.');
  parts[3] = parts[3]!.slice(0, -2) + (parts[3]!.endsWith('A') ? 'BB' : 'AA');
  assert.equal(openKey(parts.join('.')), null, 'tampered value does not open');
  assert.equal(openKey(null), null);
  assert.equal(openKey('garbage'), null);
});

test('any Claude key is accepted: Anthropic or a gateway/reseller one', () => {
  assert.ok(isUsableKey('sk-ant-api03-abcdefghijklmnopqrstuvwxyz'));
  assert.ok(isUsableKey('cr_0123456789abcdef0123456789abcdef'), 'a key that does not start with sk');
  assert.ok(!isUsableKey('short'));
  assert.ok(!isUsableKey('has a space in the middle of it'));
  assert.ok(isAgenixModel('claude-opus-5-5'));
  assert.ok(isAgenixModel('anthropic/claude-sonnet-5.5'), 'gateway model names are allowed');
  assert.ok(!isAgenixModel('bad model'));
});

test('API address: https only, /v1 dropped, Anthropic itself = none', () => {
  assert.equal(normalizeBaseUrl(''), null);
  assert.equal(normalizeBaseUrl('https://api.anthropic.com/v1/'), null);
  assert.equal(normalizeBaseUrl('https://gw.example.com/v1'), 'https://gw.example.com');
  assert.equal(normalizeBaseUrl('https://gw.example.com/api/'), 'https://gw.example.com/api');
  assert.equal(normalizeBaseUrl('http://gw.example.com'), 'invalid');
  assert.equal(normalizeBaseUrl('https://u:p@gw.example.com'), 'invalid');
  assert.equal(normalizeBaseUrl('not a url'), 'invalid');
});

test('a new key, address or model is tested with a real call before it is saved', () => {
  const actions = readFileSync('src/lib/actions/agenix.ts', 'utf8');
  assert.ok(actions.indexOf('testAgenixKey(') < actions.indexOf('update agenix_settings set api_key_enc = ${sealKey'));
});

test('daily limit: CEO never limited, others stop at the limit', () => {
  assert.equal(overLimit(true, 999, 1), false);
  assert.equal(overLimit(false, 49, 50), false);
  assert.equal(overLimit(false, 50, 50), true);
  assert.equal(overLimit(false, 0, 0), true);
});

test('history from the browser: user first, only user/assistant, bounded', () => {
  assert.deepEqual(cleanHistory([{ role: 'user', content: 'salom' }]), [{ role: 'user', content: 'salom' }]);
  assert.equal(cleanHistory([]), null);
  assert.equal(cleanHistory([{ role: 'assistant', content: 'x' }]), null);
  assert.equal(cleanHistory([{ role: 'system', content: 'x' }]), null);
  assert.equal(cleanHistory([{ role: 'user', content: [{ text: 'no type' }] }]), null);
  assert.equal(cleanHistory(Array.from({ length: MAX_HISTORY + 1 }, () => ({ role: 'user', content: 'a' }))), null);
  assert.equal(cleanHistory([{ role: 'user', content: 'x'.repeat(500_000) }]), null);
});

test('tool output is capped', () => {
  assert.ok(toolText({ a: 'x'.repeat(100_000) }).length < 41_000);
  assert.equal(toolText(undefined), '{"ok":true}');
});

const route = readFileSync('src/app/api/agenix/route.ts', 'utf8');

test('Agenix runs tools as the signed-in person, within their AI level', () => {
  assert.ok(route.includes('await getAuthState()'), 'signed-in person only');
  assert.ok(route.includes("if (level === 'off')"), 'AI off = no Agenix');
  assert.ok(route.includes('toolsFor(level, { ceo })'), 'read level never sees write tools');
  assert.ok(route.includes('runAsApiPrincipal(principal'), 'tools run as the person');
  assert.ok(route.includes('uid: profile.id'), 'principal is the signed-in person');
});

test('changes wait for the person to approve; declined changes never run', () => {
  assert.ok(route.includes("send({ t: 'confirm'"));
  assert.ok(route.includes('writeNames.has(call.name) && !allowWrites'));
  assert.ok(route.includes('runCalls(calls, false, send)'), 'automatic runs never allow writes');
  assert.ok(route.includes("body.approve === true"));
});

test('daily limit is taken before the model is called; key never sent to the browser', () => {
  assert.ok(route.indexOf('takeMessage(') < route.indexOf('client.beta.messages.stream'));
  const actions = readFileSync('src/lib/actions/agenix.ts', 'utf8');
  assert.ok(!/key:\s*s\.key/.test(actions), 'status/admin never return the key');
  assert.ok(actions.includes("heldRoles(profile).includes('ceo')"));
});

test('a provider that cannot stream still answers (asked again without streaming)', () => {
  assert.ok(route.includes('client.beta.messages.create({ ...base, stream: false })'));
  assert.ok(route.includes('if (got || (e instanceof Anthropic.APIError && e.status)) throw e;'), 'real API errors are not retried');
});

import { fromOpenAI, toOpenAI } from '../src/lib/agenix/openai-compat';

test('OpenAI-style reseller: history, tools and tool results translate both ways', () => {
  const req = toOpenAI(
    [{ text: 'sys A' }, { text: 'sys B' }],
    [
      { role: 'user', content: 'vazifalarim?' },
      { role: 'assistant', content: [{ type: 'text', text: 'qarayman' }, { type: 'tool_use', id: 't1', name: 'list_tasks', input: { mine: true } }] },
      { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: '[{"title":"X"}]' }] },
    ],
    [{ name: 'list_tasks', description: 'tasks', input_schema: { type: 'object' } }],
    'claude-sonnet-5-5',
    1000,
  );
  assert.equal(req.messages[0]!.content, 'sys A\n\nsys B');
  assert.deepEqual(req.messages[2], { role: 'assistant', content: 'qarayman', tool_calls: [{ id: 't1', type: 'function', function: { name: 'list_tasks', arguments: '{"mine":true}' } }] });
  assert.deepEqual(req.messages[3], { role: 'tool', tool_call_id: 't1', content: '[{"title":"X"}]' });
  assert.equal(req.tools![0]!.function.name, 'list_tasks');

  const call = fromOpenAI({ choices: [{ message: { content: null, tool_calls: [{ id: 'c9', function: { name: 'list_tasks', arguments: '{"mine":true}' } }] }, finish_reason: 'tool_calls' }], usage: { prompt_tokens: 5, completion_tokens: 2 } })!;
  assert.equal(call.stop_reason, 'tool_use');
  assert.deepEqual(call.content, [{ type: 'tool_use', id: 'c9', name: 'list_tasks', input: { mine: true } }]);
  const text = fromOpenAI({ choices: [{ message: { content: 'Salom!' }, finish_reason: 'stop' }] })!;
  assert.deepEqual(text.content, [{ type: 'text', text: 'Salom!' }]);
  assert.equal(fromOpenAI({ error: 'x' }), null);
});

test('Agenix falls back stream → plain → OpenAI format', () => {
  assert.ok(route.includes("remember('plain')") && route.includes("remember('openai')"));
});

test('Agenix never hangs: call timeout, silence watchdog, heartbeat, fast effort', () => {
  assert.ok(route.includes('timeout: 120_000'), 'no 10-minute SDK default');
  assert.ok(route.includes('s.abort()') && route.includes('IDLE_MS'), 'silent provider is aborted and asked again');
  assert.ok(route.includes("send({ t: 'ping' })"), 'heartbeat keeps the connection alive');
  assert.ok(route.includes("{ output_config: { effort: 'low' } }"), 'resellers get low effort too');
});

test('CEO tools: only for a person holding the CEO role, never for API keys', () => {
  assert.ok(route.includes("const ceo = heldRoles(profile).includes('ceo') && level === 'edit'"), 'CEO only');
  assert.ok(route.includes("runTool(level as 'read' | 'edit', call.name, args, { ceo })"));
  const tools = readFileSync('src/lib/api/tools.ts', 'utf8');
  assert.ok(tools.includes("if (CEO_NAMES.has(toolName) && profile.role !== 'ceo') throw new ToolError('forbidden: CEO only')"), 'second lock at run time');
  for (const f of ['src/app/api/mcp/route.ts', 'src/app/api/v1/tools/route.ts']) {
    assert.ok(!readFileSync(f, 'utf8').includes('ceo:'), `${f} must not ask for CEO tools`);
  }
  assert.ok(readFileSync('src/lib/api/handle.ts', 'utf8').includes('runTool(key.level, tool, args)'), 'API keys run without CEO tools');
});

test('CEO changes are confirmed with readable names and sums', () => {
  assert.ok(route.includes('describeCalls('), 'confirm card resolves ids to names');
  const ceo = readFileSync('src/lib/api/ceo-tools.ts', 'utf8');
  const blocks = [...ceo.matchAll(/name: '([a-z_]+)',\s*\n\s*description:[\s\S]*?write: (true|false)/g)];
  assert.ok(blocks.length >= 20, `parsed ${blocks.length} CEO tools`);
  for (const m of blocks) assert.ok(!/sql|query_db|exec|code|setting|role/.test(m[1]!), `${m[1]} must not be a tool`);
});

test('a broken turn never locks the chat (2026-12-11: 400s in production)', () => {
  // null blocks a provider's stream can leave are dropped, not fatal
  assert.deepEqual(
    cleanHistory([{ role: 'user', content: 'a' }, { role: 'assistant', content: [null, { type: 'text', text: 'b' }] }, { role: 'user', content: 'c' }]),
    [{ role: 'user', content: 'a' }, { role: 'assistant', content: [{ type: 'text', text: 'b' }] }, { role: 'user', content: 'c' }],
  );
  // an empty answer is skipped
  assert.deepEqual(
    cleanHistory([{ role: 'user', content: 'a' }, { role: 'assistant', content: [] }, { role: 'user', content: 'c' }]),
    [{ role: 'user', content: 'a' }, { role: 'user', content: 'c' }],
  );
  assert.equal(cleanHistory([{ role: 'assistant', content: [] }]), null);
  const route = readFileSync('src/app/api/agenix/route.ts', 'utf8');
  assert.match(route, /refuse\('history'/, 'refused conversations are logged with their shape');
  assert.match(route, /if \(calls\.length === 0\) break;/, 'a tool call decides, not the stop reason');
  const ui = readFileSync('src/components/agenix/agenix.tsx', 'utf8');
  assert.match(ui, /j\.error === 'invalidInput' && approve === undefined/, 'the chat starts over instead of failing forever');
});
