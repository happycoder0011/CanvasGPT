import { beforeEach, describe, expect, it } from 'vitest';
import { useCanvasStore } from '@/stores/canvas.store';
import { executeTool, parseArgs } from './tools';
import { emptyEffects, type LLMClient, type ToolCall } from './types';
import { runAgent } from './loop';
import { createOfflineLLM, createXaiLLM, LLMError } from './llm';
import { detectMode, processInput } from './pipeline';

const ctx = () => ({ store: useCanvasStore, effects: emptyEffects() });
const S = () => useCanvasStore.getState();
const byKind = (k: string) => Object.values(S().blocks).filter((b) => b.meta.kind === k);

beforeEach(() => S().resetCanvas());

describe('tool executor', () => {
  it('rejects unknown tools and bad args with a hint instead of throwing', () => {
    expect(executeTool('nope', '{}', ctx())).toMatchObject({ ok: false, hint: expect.stringContaining('create_block') });
    expect(executeTool('create_block', '{not json', ctx())).toMatchObject({ ok: false });
    expect(executeTool('create_block', { kind: 'idea' }, ctx())).toMatchObject({ ok: false, error: expect.stringContaining('content') });
    expect(executeTool('create_block', { kind: 'spaceship', content: 'x' }, ctx())).toMatchObject({ ok: false });
    expect(executeTool('connect', { fromId: 'zzz', toId: 'yyy' }, ctx())).toMatchObject({ ok: false, error: expect.stringContaining('not found') });
    expect(executeTool('update_block', { id: 'x' }, ctx())).toMatchObject({ ok: false });
    expect(Object.keys(S().blocks)).toHaveLength(0);
  });

  it('repairs sloppy JSON (trailing commas, fences) and coerces kind aliases', () => {
    expect(parseArgs('```json\n{"a":1,}\n```')).toEqual({ ok: true, value: { a: 1 } });
    const r = executeTool('create_block', '{"kind":"Concept","content":"Habits compound over time",}', ctx());
    expect(r.ok).toBe(true);
    expect(byKind('idea')).toHaveLength(1);
  });

  it('creates book → chapter → note with contains edges, and resolves short ids and titles', () => {
    const c = ctx();
    executeTool('create_block', { kind: 'book', content: 'Atomic Habits' }, c);
    const ch = executeTool('create_block', { kind: 'chapter', content: 'Chapter 1: Surprising power' }, c) as { ok: true; id: string };
    const n = executeTool('create_block', { kind: 'quote', content: '"You do not rise to the level of your goals."', parentId: ch.id }, c) as { ok: true; id: string };
    expect(n.ok).toBe(true);
    const idea = executeTool('create_block', { kind: 'idea', content: 'Systems beat goals' }, c) as { ok: true; id: string };
    expect(executeTool('connect', { fromId: n.id, toId: 'Systems beat goals', relation: 'supports' }, c).ok).toBe(true);
    const rels = S().connections.map((x) => x.relation);
    expect(rels.filter((r) => r === 'contains').length).toBeGreaterThanOrEqual(3);
    expect(rels).toContain('supports');
    expect(S().blocks[S().book.currentChapterId!]!.meta.kind).toBe('chapter');
    expect(idea.ok).toBe(true);
  });

  it('merges near-duplicates instead of creating a second node', () => {
    const c = ctx();
    executeTool('create_block', { kind: 'idea', content: 'Small habits compound into remarkable results' }, c);
    const r = executeTool('create_block', { kind: 'idea', content: 'small habits compound into remarkable results over years' }, c);
    expect(r).toMatchObject({ ok: true, merged: true });
    expect(byKind('idea')).toHaveLength(1);
  });
});

describe('agent loop', () => {
  it('feeds tool errors back so the model can correct itself', async () => {
    let round = 0;
    const seen: string[] = [];
    const llm: LLMClient = async ({ messages }) => {
      round++;
      const last = messages[messages.length - 1]!;
      if (last.role === 'tool') seen.push(last.content!);
      const tc = (args: object): ToolCall => ({ id: `c${round}`, type: 'function', function: { name: 'create_block', arguments: JSON.stringify(args) } });
      if (round === 1) return { content: null, tool_calls: [tc({ kind: 'idea' })] };
      if (round === 2) return { content: null, tool_calls: [tc({ kind: 'idea', content: 'Identity-based habits' })] };
      return { content: 'done' };
    };
    const res = await runAgent({ llm, system: 's', user: 'u' });
    expect(res.stoppedReason).toBe('done');
    expect(JSON.parse(seen[0]!).ok).toBe(false);
    expect(res.effects.created).toHaveLength(2); // placeholder book root + the idea
  });

  it('stops after repeated failing rounds', async () => {
    const llm: LLMClient = async () => ({ content: null, tool_calls: [{ id: 'x', type: 'function', function: { name: 'delete_block', arguments: '{"id":"missing"}' } }] });
    const res = await runAgent({ llm, system: 's', user: 'u', maxSteps: 10 });
    expect(res.stoppedReason).toBe('repeated_errors');
  });
});

describe('pipeline (offline rules)', () => {
  const llm = () => createOfflineLLM();

  it('detects modes', () => {
    expect(detectMode('Chapter 3').mode).toBe('chapter');
    expect(detectMode('Chapter 1: The Boy Who Lived').mode).toBe('chapter');
    expect(detectMode('Chapter 3: How to Build Better Habits in 4 Simple Steps').mode).toBe('chapter');
    expect(detectMode('Ch 2: Identity-based habits start with who you want to become').mode).toBe('note');
    expect(detectMode('Book: Atomic Habits by James Clear').mode).toBe('book');
    expect(detectMode('/tidy').mode).toBe('command');
    expect(detectMode('? what is the main theme').mode).toBe('command');
    expect(detectMode('summarise chapter 2').mode).toBe('command');
    expect(detectMode('Why do habits stick?').mode).toBe('note');
  });

  it('builds a connected map from a sequence of notes', async () => {
    await processInput('Book: Atomic Habits by James Clear', { llm: llm() });
    await processInput('Chapter 1', { llm: llm() });
    await processInput('"You do not rise to the level of your goals, you fall to the level of your systems."', { llm: llm() });
    await processInput('Habits are the compound interest of self-improvement', { llm: llm() });
    await processInput('Ch 2: Identity-based habits start with who you want to become', { llm: llm() });
    await processInput('Why do habits stick?', { llm: llm() });
    expect(S().book).toMatchObject({ title: 'Atomic Habits', author: 'James Clear' });
    expect(byKind('chapter')).toHaveLength(2);
    expect(byKind('quote')).toHaveLength(1);
    expect(byKind('question')).toHaveLength(1);
    const q = byKind('question')[0]!;
    const parent = S().connections.find((c) => c.targetId === q.id)!;
    expect(S().blocks[parent.sourceId]!.meta.title).toMatch(/2/);
  });

  it('runs periodic synthesis and creates chapter + book summaries', async () => {
    await processInput('Book: Deep Work', { llm: llm() });
    await processInput('Chapter 1', { llm: llm() });
    for (const n of ['Deep work is rare and valuable', 'Shallow work is easy to replicate', 'Attention residue slows switching'])
      await processInput(n, { llm: llm(), synthesisEvery: 3 });
    expect(byKind('summary').length).toBeGreaterThanOrEqual(2);
    expect(S().book.notesSinceSynthesis).toBe(0);
  });

  it('falls back to offline rules when the model call fails (non-auth)', async () => {
    const failing: LLMClient = async () => { throw new LLMError('rate limited', 429); };
    const res = await processInput('Habits are votes for the person you want to be', { llm: failing, fallbackOnError: true });
    expect(res.usedFallback).toBe(true);
    expect(res.status).toMatch(/offline/);
    expect(byKind('idea')).toHaveLength(1);
  });

  it('does not fall back when the key is rejected', async () => {
    const failing: LLMClient = async () => { throw new LLMError('bad key', 401); };
    await expect(processInput('Habits are votes for the person you want to be', { llm: failing, fallbackOnError: true }))
      .rejects.toMatchObject({ status: 401 });
    expect(byKind('idea')).toHaveLength(0);
  });

  it('undo reverts one agent turn', async () => {
    await processInput('Habits are votes', { llm: llm() });
    const before = Object.keys(S().blocks).length;
    await processInput('Environment beats motivation', { llm: llm() });
    expect(Object.keys(S().blocks).length).toBeGreaterThan(before);
    S().undo();
    expect(Object.keys(S().blocks).length).toBe(before);
  });
});

describe('xAI client', () => {
  it('posts OpenAI-shaped requests to the proxy and parses tool calls', async () => {
    let body: Record<string, unknown> = {};
    let headers: Record<string, string> = {};
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      body = JSON.parse(init.body as string);
      headers = init.headers as Record<string, string>;
      return new Response(JSON.stringify({ choices: [{ message: { content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'auto_layout', arguments: '{}' } }] } }] }));
    }) as unknown as typeof fetch;
    const r = await createXaiLLM({ apiKey: 'xai-test', model: 'grok-4.7', fetchImpl })({ messages: [{ role: 'user', content: 'hi' }], tools: [] });
    expect(body.model).toBe('grok-4.7');
    expect(headers['X-API-Key']).toBe('xai-test');
    expect(r.tool_calls![0]!.function.name).toBe('auto_layout');
  });
  it('throws LLMError with status on HTTP errors', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ error: { message: 'nope' } }), { status: 401 })) as unknown as typeof fetch;
    await expect(createXaiLLM({ fetchImpl })({ messages: [], tools: [] })).rejects.toMatchObject({ status: 401 });
  });
});
