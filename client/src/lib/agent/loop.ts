import { executeTool, TOOL_DEFS } from './tools';
import { emptyEffects, type ChatMessage, type LLMClient, type ToolEffects } from './types';
import { useCanvasStore } from '@/stores/canvas.store';

export interface AgentStepEvent {
  step: number;
  tool: string;
  ok: boolean;
  summary: string;
}

export interface RunAgentOptions {
  llm: LLMClient;
  system: string;
  user: string;
  maxSteps?: number;
  store?: typeof useCanvasStore;
  screen?: { width: number; height: number };
  rawInput?: string;
  onStep?: (e: AgentStepEvent) => void;
}

export interface AgentRunResult {
  effects: ToolEffects;
  finalText: string | null;
  steps: number;
  errors: string[];
  stoppedReason: 'done' | 'max_steps' | 'repeated_errors';
}

/**
 * Multi-step tool loop: call the model, execute every tool call it returns
 * against the store, feed results back, repeat until it stops calling tools.
 * Bad calls never throw: they return {ok:false, error, hint} to the model so it
 * can correct itself. Three consecutive all-failing rounds end the turn.
 */
export async function runAgent(opts: RunAgentOptions): Promise<AgentRunResult> {
  const store = opts.store ?? useCanvasStore;
  const maxSteps = opts.maxSteps ?? 8;
  const effects = emptyEffects();
  const errors: string[] = [];
  const messages: ChatMessage[] = [
    { role: 'system', content: opts.system },
    { role: 'user', content: opts.user },
  ];
  let failingRounds = 0;
  let step = 0;

  while (step < maxSteps) {
    step++;
    const res = await opts.llm({ messages, tools: TOOL_DEFS });
    const calls = res.tool_calls ?? [];
    if (calls.length === 0) {
      return { effects, finalText: res.content, steps: step, errors, stoppedReason: 'done' };
    }
    messages.push({ role: 'assistant', content: res.content ?? null, tool_calls: calls });
    let anyOk = false;
    for (const call of calls) {
      const result = executeTool(call.function.name, call.function.arguments, { store, effects, screen: opts.screen, rawInput: opts.rawInput });
      if (result.ok) anyOk = true;
      else errors.push(`${call.function.name}: ${result.error}`);
      opts.onStep?.({
        step,
        tool: call.function.name,
        ok: result.ok,
        summary: result.ok ? (effects.log[effects.log.length - 1] ?? call.function.name) : result.error,
      });
      messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
    }
    failingRounds = anyOk ? 0 : failingRounds + 1;
    if (failingRounds >= 3) {
      return { effects, finalText: null, steps: step, errors, stoppedReason: 'repeated_errors' };
    }
  }
  return { effects, finalText: null, steps: step, errors, stoppedReason: 'max_steps' };
}
