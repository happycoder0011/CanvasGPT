import { describe, expect, it } from 'vitest';
import { envelopeSchema, parsePromptReply, toPromptMessages } from './promptTools';
import type { ChatMessage, ToolDef } from './types';

const tools: ToolDef[] = [
  { type: 'function', function: { name: 'create_block', description: 'Create', parameters: { type: 'object', properties: { content: { type: 'string' } } } } },
  { type: 'function', function: { name: 'auto_layout', description: 'Tidy', parameters: { type: 'object', properties: {} } } },
];

describe('prompt mode', () => {
  it('builds an envelope schema whose tool names are an enum', () => {
    const s = envelopeSchema(tools) as { properties: { tool_calls: { items: { properties: { name: { enum: string[] } } } } } };
    expect(s.properties.tool_calls.items.properties.name.enum).toEqual(['create_block', 'auto_layout']);
  });

  it('rewrites tool messages as plain text and lists the tools in the system prompt', () => {
    const m: ChatMessage[] = [
      { role: 'system', content: 'S' }, { role: 'user', content: 'U' },
      { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'create_block', arguments: '{"content":"x"}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: '{"ok":true}' },
    ];
    const out = toPromptMessages(m, tools);
    expect(out[0]!.content).toContain('create_block');
    expect(out.some((x) => x.role === 'tool')).toBe(false);
    expect(out[2]!.role).toBe('assistant');
    expect(JSON.parse(out[2]!.content!).tool_calls[0].name).toBe('create_block');
    expect(out[3]).toEqual({ role: 'user', content: 'Tool result for create_block: {"ok":true}' });
  });

  it('adds a system prompt when there is none', () => {
    expect(toPromptMessages([{ role: 'user', content: 'U' }], tools)[0]!.role).toBe('system');
  });

  it('parses valid envelopes (fenced, surrounded by prose, object or string arguments)', () => {
    const a = parsePromptReply('```json\n{"content":"","tool_calls":[{"name":"create_block","arguments":{"content":"hi"}}]}\n```', tools);
    expect(a.ok && a.value.tool_calls![0]!.function).toEqual({ name: 'create_block', arguments: '{"content":"hi"}' });
    const b = parsePromptReply('Here you go: {"content":"ok","tool_calls":[]} thanks', tools);
    expect(b).toEqual({ ok: true, value: { content: 'ok', tool_calls: undefined } });
    const c = parsePromptReply('{"content":null,"tool_calls":[{"name":"auto_layout","arguments":"{}"}]}', tools);
    expect(c.ok).toBe(true);
  });

  it('rejects empty, non-JSON, wrongly shaped and unknown-tool replies with a reason', () => {
    expect(parsePromptReply('', tools)).toMatchObject({ ok: false });
    expect(parsePromptReply('no json here', tools)).toMatchObject({ ok: false });
    expect(parsePromptReply('{"tool_calls":"nope"}', tools)).toMatchObject({ ok: false, error: expect.stringContaining('tool_calls') });
    expect(parsePromptReply('{"content":"","tool_calls":[{"name":"rm_rf","arguments":"{}"}]}', tools)).toMatchObject({ ok: false, error: expect.stringContaining('Unknown tool') });
  });
});
