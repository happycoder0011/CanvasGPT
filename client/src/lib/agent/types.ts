export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export interface ToolDef {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface LLMResponse {
  content: string | null;
  tool_calls?: ToolCall[];
}

/** One chat-completions round trip. Real (xAI proxy), offline rules, or a test mock. */
export type LLMClient = (req: { messages: ChatMessage[]; tools: ToolDef[] }) => Promise<LLMResponse>;

export interface ToolEffects {
  created: string[];
  updated: string[];
  deleted: string[];
  links: { from: string; to: string; relation?: string }[];
  /** Human-readable one-liners for the status toast. */
  log: string[];
  /** Short answers to surface as a toast instead of a node. */
  toasts: string[];
  focus?: string;
  laidOut?: boolean;
}

export const emptyEffects = (): ToolEffects => ({ created: [], updated: [], deleted: [], links: [], log: [], toasts: [] });

export type ToolResult = { ok: true; [k: string]: unknown } | { ok: false; error: string; hint?: string };
