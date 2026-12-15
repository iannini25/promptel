import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runPrompt } from '../src/run.js';
import { resolveTarget, parseModelString, registerProvider, getProvider } from '../src/providers/index.js';
import { acceptsSampling, effortLevels, supportsFallback, prepareAnthropic } from '../src/providers/anthropic.js';
import { prepareOpenAI } from '../src/providers/openai.js';
import { PromptelError } from '../src/errors.js';

const SRC = `prompt T {
  context { role: "sys"; }
  params { q: string; }
  body { text\`Q: \${params.q}\`; }
  constraints { maxTokens: 100; temperature: 0.2; topP: 0.9; stop: ["END"]; effort: "high"; }
  output { format: "json"; schema: { answer: string, note?: string }; }
}`;
const TEXT_SRC = 'prompt T { params { q: string; } body { text`Q: ${params.q}`; } }';

function fakeAnthropic(reply) {
  const calls = [];
  const stream = (body) => {
    calls.push(body);
    return { finalMessage: async () => (typeof reply === 'function' ? reply(body) : reply) };
  };
  return { calls, client: { messages: { stream }, beta: { messages: { stream } } } };
}
function fakeOpenAI(reply) {
  const calls = [];
  return { calls, client: { chat: { completions: { create: async (body) => { calls.push(body); if (reply instanceof Error) throw reply; return reply; } } } } };
}
const msg = (text, extra = {}) => ({ model: 'claude-opus-5-5', stop_reason: 'end_turn', content: [{ type: 'thinking', thinking: '' }, { type: 'text', text }], usage: { input_tokens: 3, output_tokens: 4 }, ...extra });
const env = { ANTHROPIC_API_KEY: 'k', OPENAI_API_KEY: 'k' };

test('model strings and provider inference', () => {
  assert.deepEqual(parseModelString('anthropic/claude-sonnet-5-5'), { provider: 'anthropic', model: 'claude-sonnet-5-5' });
  assert.deepEqual(parseModelString('openrouter/anthropic/claude-x'), { provider: 'openrouter', model: 'anthropic/claude-x' });
  assert.deepEqual(parseModelString('claude/claude-haiku-4-5'), { provider: 'anthropic', model: 'claude-haiku-4-5' });
  assert.equal(parseModelString('claude-haiku-4-5').provider, 'anthropic');
  assert.equal(parseModelString('gpt-5-mini').provider, 'openai');
  assert.equal(parseModelString('mock').provider, 'mock');
  assert.equal(parseModelString('mystery').provider, null);
});

test('target resolution order and errors', () => {
  const ast = { constraints: { model: 'openai/gpt-x' } };
  assert.equal(resolveTarget({ model: 'mock' }, ast, env).provider, 'mock');
  assert.equal(resolveTarget({}, ast, env).model, 'gpt-x');
  assert.equal(resolveTarget({}, { constraints: {} }, { ...env, PROMPTEL_MODEL: 'groq/llama', GROQ_API_KEY: 'g' }).provider, 'groq');
  assert.equal(resolveTarget({}, { constraints: {} }, { ...env, PROMPTEL_MODEL: 'gemini/gemini-2.5-flash', GEMINI_API_KEY: 'gm' }).provider, 'gemini');
  assert.equal(resolveTarget({}, { constraints: {} }, { OPENAI_API_KEY: 'k', PROMPTEL_PROVIDER: 'openai' }).model, 'gpt-5-mini');
  assert.equal(resolveTarget({}, { constraints: {} }, { OPENAI_API_KEY: 'k' }).provider, 'openai', 'first provider with a key');
  assert.equal(resolveTarget({ provider: 'anthropic', model: 'anthropic/claude-haiku-4-5' }, null, env).model, 'claude-haiku-4-5');
  assert.equal(resolveTarget({ provider: 'ollama' }, null, {}).baseURL, 'http://localhost:11434/v1');
  const err = (fn) => { try { fn(); } catch (e) { return e instanceof PromptelError ? e.code : e; } return null; };
  assert.equal(err(() => resolveTarget({}, { constraints: {} }, {})), 'PT401');
  assert.equal(err(() => resolveTarget({ model: 'anthropic/claude-x' }, null, {})), 'PT401');
  assert.equal(err(() => resolveTarget({ model: 'mystery' }, null, env)), 'PT402');
  assert.equal(err(() => resolveTarget({ provider: 'nope' }, null, env)), 'PT402');
  assert.equal(err(() => resolveTarget({}, { constraints: {} }, { PROMPTEL_PROVIDER: 'nope' })), 'PT402');
  assert.equal(err(() => resolveTarget({ provider: 'openai-compatible' }, null, {})), 'PT402');
  assert.equal(err(() => resolveTarget({ provider: 'openai' }, null, { PROMPTEL_API_KEY: 'p' })), 'PT401', 'PROMPTEL_API_KEY never goes to a named provider');
  const dry = resolveTarget({ provider: 'openai', dryRun: true }, null, { PROMPTEL_API_KEY: 'p' });
  assert.equal(dry.warnings[0].code, 'PT804');
  assert.equal(dry.apiKey, null);
  const compat = resolveTarget({ provider: 'openai-compatible', baseUrl: 'https://llm.example/v1' }, null, { PROMPTEL_API_KEY: 'p' });
  assert.equal(compat.apiKey, 'p');
  assert.equal(err(() => resolveTarget({ provider: 'openai-compatible', baseUrl: 'http://llm.example/v1' }, null, { PROMPTEL_API_KEY: 'p' })), 'PT402', 'plain http only for localhost');
  assert.equal(resolveTarget({ provider: 'ollama', baseUrl: 'http://localhost:11434/v1' }, null, {}).provider, 'ollama');
  assert.equal(err(() => resolveTarget({ model: 'openai/gpt-x', allowedProviders: ['mock'] }, null, env)), 'PT402');
});

test('anthropic: no sampling params on current models, effort and structured output via output_config', () => {
  assert.equal(acceptsSampling('claude-opus-5-5'), false);
  assert.equal(acceptsSampling('claude-sonnet-5-5'), false);
  assert.equal(acceptsSampling('claude-opus-4-7'), false);
  assert.equal(acceptsSampling('claude-haiku-4-5'), true);
  assert.equal(acceptsSampling('claude-sonnet-4-6'), true);
  assert.deepEqual(effortLevels('claude-haiku-4-5'), []);
  assert.ok(effortLevels('claude-opus-5-5').includes('xhigh'));
  assert.equal(supportsFallback('claude-opus-5-5'), true);
  assert.equal(supportsFallback('claude-haiku-4-5'), false);
  const req = { system: 'sys', messages: [{ role: 'user', content: 'u' }], settings: { maxTokens: 10, temperature: 0.5, topP: 0.9, stop: ['X'], effort: 'high' }, output: { format: 'json', schema: { type: 'object' } } };
  const p = prepareAnthropic(req, 'claude-opus-5-5', {});
  assert.equal(p.body.temperature, undefined);
  assert.equal(p.body.top_p, undefined);
  assert.deepEqual(p.body.output_config, { effort: 'high', format: { type: 'json_schema', schema: { type: 'object' } } });
  assert.equal(p.body.fallbacks, 'default');
  assert.deepEqual(p.betas, ['server-side-fallback-2026-07-01']);
  assert.deepEqual(p.warnings.map((w) => w.code), ['PT801', 'PT801']);
  const old = prepareAnthropic(req, 'claude-haiku-4-5', {});
  assert.equal(old.body.temperature, 0.5);
  assert.equal(old.body.output_config.effort, undefined);
  assert.equal(old.betas, null);
  assert.equal(prepareAnthropic(req, 'claude-opus-5-5', { env: { PROMPTEL_ANTHROPIC_FALLBACK: '0' } }).betas, null);
  assert.equal(prepareAnthropic(req, 'claude-opus-5-5', { baseURL: 'https://proxy.example/v1' }).body.fallbacks, undefined, 'no beta through proxies');
  const jsonNoSchema = prepareAnthropic({ ...req, system: null, output: { format: 'json', schema: null } }, 'claude-opus-5-5', {});
  assert.match(jsonNoSchema.body.system, /valid JSON/);
});

test('openai family request shapes', () => {
  const req = { system: 's', messages: [{ role: 'user', content: 'u' }], settings: { maxTokens: 10, temperature: 0.5, stop: ['X'], effort: 'low' }, output: { format: 'json', schema: { type: 'object' }, strictSchema: { type: 'object', strict: 1 } } };
  const o = prepareOpenAI(req, 'gpt-5-mini', { provider: 'openai' });
  assert.equal(o.body.max_completion_tokens, 10);
  assert.equal(o.body.temperature, undefined, 'reasoning models reject temperature');
  assert.equal(o.body.response_format.json_schema.strict, true);
  assert.deepEqual(o.body.response_format.json_schema.schema, { type: 'object', strict: 1 });
  assert.equal(o.host, 'api.openai.com');
  const g = prepareOpenAI(req, 'llama', { provider: 'groq', defaultBase: 'https://api.groq.com/openai/v1' });
  assert.equal(g.body.max_tokens, 10);
  assert.equal(g.body.temperature, 0.5);
  assert.equal(g.body.response_format.type, 'json_object');
  assert.match(g.body.messages[0].content, /JSON Schema/);
  assert.equal(g.host, 'api.groq.com');
  assert.ok(g.warnings.some((w) => w.code === 'PT801'));
  const gm = prepareOpenAI(req, 'gemini-2.5-flash', { provider: 'gemini', defaultBase: 'https://generativelanguage.googleapis.com/v1beta/openai/' });
  assert.equal(gm.host, 'generativelanguage.googleapis.com');
  assert.equal(gm.body.model, 'gemini-2.5-flash');
  assert.equal(gm.body.response_format.type, 'json_object');
  assert.ok(gm.warnings.some((w) => w.code === 'PT801'));
});

test('run with anthropic: parses JSON output and validates it', async () => {
  const fake = fakeAnthropic(msg('{"answer":"42"}'));
  const r = await runPrompt(SRC, { q: 'life' }, { model: 'anthropic/claude-opus-5-5', env, clients: { anthropic: fake.client } });
  assert.deepEqual(r.data.output, { answer: '42' });
  assert.equal(r.data.servedBy, 'claude-opus-5-5');
  assert.deepEqual(r.data.usage, { inputTokens: 3, outputTokens: 4 });
  assert.equal(fake.calls[0].system, 'sys');
  assert.equal(fake.calls[0].messages[0].content, 'Q: life');
  assert.equal(fake.calls[0].stop_sequences[0], 'END');
  assert.ok(r.diagnostics.every((d) => d.severity === 'warning'));
});

test('run: output failures are exit-4 diagnostics with the raw answer kept', async () => {
  const codes = async (reply) => {
    const r = await runPrompt(SRC, { q: 'x' }, { model: 'anthropic/claude-opus-5-5', env, clients: { anthropic: fakeAnthropic(reply).client } });
    return { r, codes: r.diagnostics.filter((d) => d.severity === 'error').map((d) => d.code) };
  };
  assert.deepEqual((await codes(msg('not json'))).codes, ['PT501']);
  const bad = await codes(msg('{"answer": 1}'));
  assert.deepEqual(bad.codes, ['PT502']);
  assert.deepEqual(bad.r.data.output, { answer: 1 });
  assert.deepEqual((await codes(msg('```json\n{"answer":"x"}\n```'))).codes, [], 'a single fenced block is accepted');
  assert.deepEqual((await codes(msg('{"ans', { stop_reason: 'max_tokens' }))).codes, ['PT503']);
});

test('run: refusals and API errors map to PT4xx', async () => {
  const refusal = fakeAnthropic(msg('', { stop_reason: 'refusal', stop_details: { category: 'cyber' } }));
  await assert.rejects(runPrompt(TEXT_SRC, { q: 'x' }, { model: 'anthropic/claude-opus-5-5', env, clients: { anthropic: refusal.client } }), (e) => e.code === 'PT405' && /cyber/.test(e.message));
  const failing = (status, name = 'APIError') => {
    const err = Object.assign(new Error(`boom ${status}`), { status });
    Object.defineProperty(err, 'constructor', { value: { name } });
    return { messages: { stream: () => ({ finalMessage: async () => { throw err; } }) }, beta: { messages: { stream: () => ({ finalMessage: async () => { throw err; } }) } } };
  };
  for (const [status, code] of [[401, 'PT403'], [429, 'PT404'], [529, 'PT404'], [400, 'PT407'], [418, 'PT406']]) {
    await assert.rejects(runPrompt(TEXT_SRC, { q: 'x' }, { model: 'anthropic/claude-haiku-4-5', env, clients: { anthropic: failing(status) } }), (e) => e.code === code, `${status}`);
  }
  await assert.rejects(runPrompt(TEXT_SRC, { q: 'x' }, { model: 'anthropic/claude-haiku-4-5', env, clients: { anthropic: failing(undefined, 'APIConnectionError') } }), (e) => e.code === 'PT406');
});

test('run with openai: refusal, truncation, errors', async () => {
  const ok = fakeOpenAI({ model: 'gpt-5-mini-2026', choices: [{ message: { content: '{"answer":"a","note":null}' }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 2 } });
  const r = await runPrompt(SRC, { q: 'x' }, { model: 'openai/gpt-5-mini', env, clients: { openai: ok.client } });
  assert.deepEqual(r.data.output, { answer: 'a' }, 'strict-mode nulls are stripped');
  assert.equal(r.data.servedBy, 'gpt-5-mini-2026');
  assert.equal(ok.calls[0].response_format.json_schema.schema.required.length, 2);
  const refused = fakeOpenAI({ choices: [{ message: { refusal: 'no' } }] });
  await assert.rejects(runPrompt(TEXT_SRC, { q: 'x' }, { model: 'openai/gpt-5-mini', env, clients: { openai: refused.client } }), (e) => e.code === 'PT405');
  const cut = fakeOpenAI({ choices: [{ message: { content: 'partial' }, finish_reason: 'length' }] });
  const rc = await runPrompt(TEXT_SRC, { q: 'x' }, { model: 'openai/gpt-5-mini', env, clients: { openai: cut.client } });
  assert.equal(rc.data.stopReason, 'max_tokens');
  assert.equal(rc.diagnostics[0].code, 'PT503');
  const boom = fakeOpenAI(Object.assign(new Error('nope'), { status: 401 }));
  await assert.rejects(runPrompt(TEXT_SRC, { q: 'x' }, { model: 'openai/gpt-5-mini', env, clients: { openai: boom.client } }), (e) => e.code === 'PT403');
});

test('mock provider: deterministic, schema-valid, overridable; dry run sends nothing', async () => {
  const a = await runPrompt(SRC, { q: 'x' }, { model: 'mock', env: {} });
  assert.deepEqual(a.data.output, { answer: 'mock answer' });
  const t1 = await runPrompt(TEXT_SRC, { q: 'x' }, { model: 'mock', env: {} });
  const t2 = await runPrompt(TEXT_SRC, { q: 'x' }, { model: 'mock', env: {} });
  assert.equal(t1.data.text, t2.data.text);
  assert.match(t1.data.text, /^\[mock [0-9a-f]{8}\] Q: x$/);
  const over = await runPrompt(SRC, { q: 'x' }, { model: 'mock', mockResponse: '{"answer": 5}', env: {} });
  assert.equal(over.diagnostics[0].code, 'PT502');
  const envOver = await runPrompt(TEXT_SRC, { q: 'x' }, { model: 'mock', env: { PROMPTEL_MOCK_RESPONSE: 'fixed' } });
  assert.equal(envOver.data.text, 'fixed');
  const jsonNoSchema = await runPrompt('prompt J { output { format: "json"; } }', {}, { model: 'mock', env: {} });
  assert.deepEqual(jsonNoSchema.data.output, { mock: true });
  const dry = await runPrompt(SRC, { q: 'x' }, { model: 'anthropic/claude-opus-5-5', dryRun: true, env, clients: { anthropic: { messages: { stream: () => { throw new Error('network!'); } } } } });
  assert.equal(dry.data.dryRun, true);
  assert.equal(dry.data.host, 'api.anthropic.com');
  assert.equal(dry.data.request.model, 'claude-opus-5-5');
  assert.ok(!JSON.stringify(dry.data).includes('"k"'), 'the key is never in the output');
});

test('custom providers can be registered', async () => {
  registerProvider({
    name: 'echo-test',
    keyEnvs: [],
    needsKey: false,
    defaultModel: 'e1',
    create: () => ({
      prepare: (request, model) => ({ host: 'local', body: { model, request }, warnings: [] }),
      send: async (p) => ({ text: p.body.request.messages[0].content.toUpperCase(), stopReason: 'end_turn', servedBy: p.body.model, usage: null, warnings: [] }),
    }),
  });
  assert.ok(getProvider('echo-test'));
  const r = await runPrompt(TEXT_SRC, { q: 'x' }, { model: 'echo-test/e2', env: {} });
  assert.equal(r.data.text, 'Q: X');
  assert.throws(() => registerProvider({}), /needs/);
});
