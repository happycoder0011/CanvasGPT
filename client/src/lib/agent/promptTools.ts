/**
 * "Prompt mode": tool calling for models that have no native function calling (or ignore it).
 * The tool list goes into the system prompt and the model answers with one JSON envelope
 *   { "content": string, "tool_calls": [{ "name": string, "arguments": "<json string>" }] }
 * which is zod-validated. A bad reply gets exactly one repair retry. The envelope schema is also
 * sent as `schema`, so providers with native structured output (json_schema, Gemini responseSchema,
 * Anthropic forced tool_use) enforce it, and everyone else falls back to schema-in-prompt.
 */
import { z } from 'zod';
import type { ChatMessage, LLMResponse, ToolCall, ToolDef } from './types';
import { LLMError } from './llm';

export function envelopeSchema(tools: ToolDef[]): Record<string, unknown> {
  return {
    type: 'object',
    properties: {
      content: { type: 'string', description: 'A short reply when no tool is needed, or empty.' },
      tool_calls: {
        type: 'array',
        description: 'Tools to run now, in order. Empty when you are done.',
        items: {
          type: 'object',
          properties: {
            name: { type: 'string', enum: tools.map((t) => t.function.name) },
            arguments: { type: 'string', description: 'The tool arguments as a JSON object encoded in a string.' },
          },
          required: ['name', 'arguments'],
        },
      },
    },
    required: ['content', 'tool_calls'],
  };
}

const Envelope = z.object({
  content: z.string().nullish(),
  tool_calls: z.array(z.object({ name: z.string(), arguments: z.union([z.string(), z.record(z.unknown())]) })).nullish(),
});

const compact = (t: ToolDef) => `- ${t.function.name}: ${t.function.description}\n  parameters: ${JSON.stringify(t.function.parameters)}`;

/** Rewrite an OpenAI-style conversation so it needs no native tool support. */
export function toPromptMessages(messages: ChatMessage[], tools: ToolDef[]): ChatMessage[] {
  const names = new Map<string, string>();
  const intro = `You cannot call functions natively. To use a tool, answer with ONE JSON object: {"content": "<short text or empty>", "tool_calls": [{"name": "<tool>", "arguments": "<JSON object as a string>"}]}. Use an empty tool_calls array when you are finished. Available tools:\n${tools.map(compact).join('\n')}`;
  const out: ChatMessage[] = [];
  let sysDone = false;
  for (const m of messages) {
    if (m.role === 'system') {
      out.push({ role: 'system', content: `${m.content ?? ''}\n\n${intro}` });
      sysDone = true;
    } else if (m.role === 'assistant') {
      for (const c of m.tool_calls ?? []) names.set(c.id, c.function.name);
      out.push({
        role: 'assistant',
        content: JSON.stringify({ content: m.content ?? '', tool_calls: (m.tool_calls ?? []).map((c) => ({ name: c.function.name, arguments: c.function.arguments })) }),
      });
    } else if (m.role === 'tool') {
      out.push({ role: 'user', content: `Tool result for ${names.get(m.tool_call_id ?? '') ?? 'tool'}: ${m.content ?? ''}` });
    } else out.push(m);
  }
  if (!sysDone) out.unshift({ role: 'system', content: intro });
  return out;
}

function extractJson(text: string): unknown {
  const stripped = text.replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  try { return JSON.parse(stripped); } catch { /* try the outermost braces */ }
  const a = stripped.indexOf('{');
  const b = stripped.lastIndexOf('}');
  if (a >= 0 && b > a) return JSON.parse(stripped.slice(a, b + 1));
  throw new Error('No JSON object found');
}

export type ParseOutcome = { ok: true; value: LLMResponse } | { ok: false; error: string };

export function parsePromptReply(text: string | null | undefined, tools: ToolDef[]): ParseOutcome {
  if (!text || !text.trim()) return { ok: false, error: 'The reply was empty' };
  let json: unknown;
  try { json = extractJson(text); } catch (e) { return { ok: false, error: e instanceof Error ? e.message : 'Invalid JSON' }; }
  const parsed = Envelope.safeParse(json);
  if (!parsed.success) return { ok: false, error: parsed.error.issues.map((i) => `${i.path.join('.') || 'reply'}: ${i.message}`).join('; ') };
  const known = new Set(tools.map((t) => t.function.name));
  const calls: ToolCall[] = [];
  for (const [i, c] of (parsed.data.tool_calls ?? []).entries()) {
    if (!known.has(c.name)) return { ok: false, error: `Unknown tool "${c.name}". Use one of: ${[...known].join(', ')}` };
    calls.push({ id: `pm_${Date.now().toString(36)}_${i}`, type: 'function', function: { name: c.name, arguments: typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments) } });
  }
  return { ok: true, value: { content: parsed.data.content ? parsed.data.content : null, tool_calls: calls.length ? calls : undefined } };
}

export type RawChat = (req: { messages: ChatMessage[]; schema: Record<string, unknown> }) => Promise<LLMResponse>;

/** One round trip in prompt mode: ask, validate, and repair once. */
export async function runPromptMode(chat: RawChat, messages: ChatMessage[], tools: ToolDef[]): Promise<LLMResponse> {
  const schema = envelopeSchema(tools);
  const base = toPromptMessages(messages, tools);
  const first = await chat({ messages: base, schema });
  const a = parsePromptReply(first.content, tools);
  if (a.ok) return a.value;
  const retry = await chat({
    messages: [
      ...base,
      { role: 'assistant', content: first.content ?? '' },
      { role: 'user', content: `That reply was not valid (${a.error}). Reply again with ONLY the JSON object, matching the schema.` },
    ],
    schema,
  });
  const b = parsePromptReply(retry.content, tools);
  if (b.ok) return b.value;
  throw new LLMError(`The model did not return valid structured output (${b.error})`, 422, 'invalid_output');
}
