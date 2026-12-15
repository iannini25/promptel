// OpenAI and OpenAI-compatible providers (Groq, OpenRouter, Ollama, any
// --base-url), via the official openai SDK's Chat Completions API.

import { diag, PromptelError } from '../errors.js';

const JSON_ONLY = 'Respond with only a valid JSON value: no prose and no code fences.';
const MARKDOWN = 'Format the answer in Markdown.';

/** OpenAI reasoning models reject non-default temperature/top_p. */
function rejectsSampling(provider, model) {
  return provider === 'openai' && /^(o\d|gpt-5)/.test(model);
}

export function prepareOpenAI(request, model, { provider, baseURL, defaultBase }) {
  const warnings = [];
  const s = request.settings;
  const messages = [];
  let system = request.system || '';
  const body = { model };
  const strict = provider === 'openai';
  if (request.output.format === 'markdown') system = system ? `${system}\n\n${MARKDOWN}` : MARKDOWN;
  if (request.output.format === 'json') {
    if (request.output.schema && strict) {
      body.response_format = {
        type: 'json_schema',
        json_schema: { name: 'output', strict: true, schema: request.output.strictSchema || request.output.schema },
      };
    } else {
      body.response_format = { type: 'json_object' };
      const schemaNote = request.output.schema
        ? `${JSON_ONLY} It must match this JSON Schema:\n${JSON.stringify(request.output.schema)}`
        : JSON_ONLY;
      system = system ? `${system}\n\n${schemaNote}` : schemaNote;
    }
  }
  if (system) messages.push({ role: 'system', content: system });
  for (const m of request.messages) messages.push({ role: m.role, content: m.content });
  body.messages = messages;
  if (s.maxTokens) {
    if (provider === 'openai') body.max_completion_tokens = s.maxTokens;
    else body.max_tokens = s.maxTokens;
  }
  for (const [key, wire] of [['temperature', 'temperature'], ['topP', 'top_p']]) {
    if (s[key] == null) continue;
    if (rejectsSampling(provider, model)) warnings.push(diag('PT801', `${key} was not sent: ${model} does not accept it`));
    else body[wire] = s[key];
  }
  if (s.stop && s.stop.length) {
    if (provider === 'openai' && /^o\d/.test(model)) warnings.push(diag('PT801', `stop was not sent: ${model} does not accept stop sequences`));
    else body.stop = s.stop;
  }
  if (s.effort) warnings.push(diag('PT801', `effort is not sent to ${provider}`));
  const url = baseURL || defaultBase || 'https://api.openai.com/v1';
  let host;
  try {
    host = new URL(url).host;
  } catch {
    host = url;
  }
  return { host, body, warnings, strictSchema: strict && !!request.output.schema };
}

function mapError(e, provider, model) {
  const status = e && e.status;
  const msg = (e && e.message ? String(e.message) : String(e)).slice(0, 500);
  if (e && /Connection|Timeout/.test(e.constructor && e.constructor.name)) return diag('PT406', `could not reach ${provider}: ${msg}`);
  if (status === 401 || status === 403) return diag('PT403', `${provider} rejected the credentials (${status})`);
  if (status === 429 || (status >= 500 && status < 600)) return diag('PT404', `${provider} is unavailable or rate limited (${status}): ${msg}`);
  if (status === 400 || status === 404 || status === 422) return diag('PT407', `${provider} rejected the request for ${model} (${status}): ${msg}`);
  return diag('PT406', `request to ${provider} failed: ${msg}`);
}

function family({ name, aliases = [], keyEnvs, defaultModel, baseURL, needsKey = true }) {
  return {
    name,
    aliases,
    keyEnvs,
    defaultModel,
    baseURL,
    needsKey,
    create({ apiKey, baseURL: base, client }) {
      const effectiveBase = base || baseURL;
      return {
        prepare: (request, model) => prepareOpenAI(request, model, { provider: name, baseURL: base, defaultBase: baseURL }),
        async send(prepared) {
          let c = client;
          if (!c) {
            const { default: OpenAI } = await import('openai');
            c = new OpenAI({ apiKey: apiKey || 'not-needed', ...(effectiveBase ? { baseURL: effectiveBase } : {}) });
          }
          let res;
          try {
            res = await c.chat.completions.create(prepared.body);
          } catch (e) {
            throw new PromptelError(mapError(e, name, prepared.body.model));
          }
          const choice = (res.choices && res.choices[0]) || {};
          const message = choice.message || {};
          if (message.refusal) throw new PromptelError(diag('PT405', `the model declined: ${String(message.refusal).slice(0, 300)}`));
          if (choice.finish_reason === 'content_filter') throw new PromptelError(diag('PT405', 'the provider filtered the answer (finish_reason content_filter)'));
          const warnings = [];
          if (choice.finish_reason === 'length') {
            warnings.push(diag('PT503', 'the answer was cut off at maxTokens', { hint: 'raise constraints.maxTokens' }));
          }
          return {
            text: message.content || '',
            stopReason: choice.finish_reason === 'length' ? 'max_tokens' : choice.finish_reason || null,
            servedBy: res.model || prepared.body.model,
            usage: res.usage ? { inputTokens: res.usage.prompt_tokens, outputTokens: res.usage.completion_tokens } : null,
            warnings,
          };
        },
      };
    },
  };
}

// Default model IDs for the OpenAI-compatible family. They are only used when
// neither --model nor constraints.model names one; check `promptel doctor`.
export const openaiFamily = [
  family({ name: 'openai', keyEnvs: ['OPENAI_API_KEY'], defaultModel: 'gpt-5-mini', baseURL: 'https://api.openai.com/v1' }),
  family({ name: 'groq', keyEnvs: ['GROQ_API_KEY'], defaultModel: 'llama-3.3-70b-versatile', baseURL: 'https://api.groq.com/openai/v1' }),
  family({ name: 'openrouter', keyEnvs: ['OPENROUTER_API_KEY'], defaultModel: 'anthropic/claude-sonnet-5-5', baseURL: 'https://openrouter.ai/api/v1' }),
  family({ name: 'gemini', keyEnvs: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'], defaultModel: 'gemini-2.5-flash', baseURL: 'https://generativelanguage.googleapis.com/v1beta/openai/' }),
  family({ name: 'ollama', keyEnvs: [], defaultModel: 'llama3.3', baseURL: 'http://localhost:11434/v1', needsKey: false }),
  family({ name: 'openai-compatible', keyEnvs: ['PROMPTEL_API_KEY'], defaultModel: 'default', needsKey: false }),
];
