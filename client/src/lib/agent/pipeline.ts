import { useCanvasStore } from '@/stores/canvas.store';
import { classifyNote, parseChapterMarker } from '@/lib/notes/heuristics';
import { findDuplicate, lexicalMatches } from '@/lib/notes/merge';
import { KIND_META, isNoteKind } from '@/lib/notes/kinds';
import { SYSTEM_PROMPT, SYNTHESIS_PROMPT } from './prompt';
import { runAgent, type AgentStepEvent } from './loop';
import { createOfflineLLM, LLMError } from './llm';
import { isProviderAuthError } from './provider';
import { executeTool } from './tools';
import { nodeTitle, serializeCanvas, shortId } from './serialize';
import { SYNTHESIS_EVERY } from './synthesis';
import { emptyEffects, type LLMClient, type ToolEffects } from './types';
import { scheduleFitAndPush } from '@/lib/push';

type Store = typeof useCanvasStore;

export type InputMode = 'note' | 'command' | 'chapter' | 'book' | 'empty';

export interface ProcessDeps {
  llm: LLMClient;
  store?: Store;
  screen?: { width: number; height: number };
  /** Use the offline rules engine when the LLM call fails (network, 429…). Auth errors (401/403) are never swallowed. */
  fallbackOnError?: boolean;
  /** Errors that must reach the caller even with fallbackOnError (the note queue waits out 429/503 instead of degrading to offline rules). */
  rethrowOn?: (e: unknown) => boolean;
  synthesisEvery?: number;
  onStep?: (e: AgentStepEvent) => void;
}

export interface ProcessResult {
  mode: InputMode;
  effects: ToolEffects;
  /** One-line status for the toast, e.g. "Added Quote “…” → Ch 3". */
  status: string;
  error?: string;
  usedFallback?: boolean;
  synthesized?: boolean;
}

const COMMAND_VERBS = /^(summari[sz]e|reorgani[sz]e|organi[sz]e|tidy|layout|lay out|arrange|clean ?up|connect|link|merge|delete|remove|move|rename|group|cluster|explain|answer|list|find|show|focus|go to|undo|split|recap|compare)\b/i;
const BOOK_RE = /^\s*(?:book|reading|now reading|title)\s*[:\-–—]\s*(.+?)(?:\s+(?:by|—|–|-)\s+(.+?))?\s*$/i;

/** "The Boy Who Lived", "How to Build Better Habits in 4 Simple Steps": short, or Title Case, not a sentence. */
export function looksLikeTitle(s: string): boolean {
  const t = s.trim();
  if (!t || /[.!"”]$/.test(t)) return false;
  const words = t.split(/\s+/);
  if (words.length <= 6 && !/\?$/.test(t)) return true;
  if (words.length > 14) return false;
  const significant = words.filter((w) => w.replace(/[^\p{L}]/gu, '').length > 3);
  const capped = significant.filter((w) => /^\p{Lu}/u.test(w));
  return significant.length > 0 && capped.length / significant.length >= 0.6;
}

/**
 * Notes are the default. Commands are explicit: a leading "/" or "@", a leading
 * "?" (a question for the agent, answered on the canvas), or an imperative verb
 * from COMMAND_VERBS. A plain "Why does X…?" stays a question *note*.
 */
export function detectMode(raw: string): { mode: InputMode; text: string } {
  const text = raw.trim();
  if (!text) return { mode: 'empty', text };
  if (/^[/@]/.test(text)) return { mode: 'command', text: text.replace(/^[/@](agent\b)?\s*/i, '') };
  if (/^\?\s*\S/.test(text)) return { mode: 'command', text: `Answer this question about the book: ${text.slice(1).trim()}` };
  if (BOOK_RE.test(text)) return { mode: 'book', text };
  const marker = parseChapterMarker(text);
  // "Chapter 1" or "Chapter 1: The Boy Who Lived" (a short title, not a sentence) is a chapter marker.
  if (marker && (!marker.rest || looksLikeTitle(marker.rest))) return { mode: 'chapter', text };
  if (COMMAND_VERBS.test(text)) return { mode: 'command', text };
  return { mode: 'note', text };
}

function hintsFor(text: string, store: Store) {
  const s = store.getState();
  const cls = classifyNote(text);
  const cur = s.book.currentChapterId ? s.blocks[s.book.currentChapterId] : undefined;
  const matches = lexicalMatches(cls.body || text, s.blocks, 5).map((m) => ({
    id: shortId(m.id), kind: m.kind, title: m.title, score: m.score,
    chapter: m.chapterId ? shortId(m.chapterId) : undefined,
  }));
  const dup = cls.kind === 'chapter' ? null : findDuplicate(cls.body || text, cls.kind, s.blocks);
  return {
    guess: cls.kind,
    confidence: cls.confidence,
    currentChapter: cur ? { id: shortId(cur.id), title: nodeTitle(cur) } : null,
    matches,
    likelyDuplicate: dup ? { id: shortId(dup.id), title: dup.title, score: dup.score } : null,
    book: s.book.title ? { title: s.book.title, author: s.book.author } : undefined,
  };
}

export function buildUserMessage(mode: 'note' | 'command' | 'synthesis', text: string, store: Store): string {
  const s = store.getState();
  const canvas = JSON.stringify(serializeCanvas(s));
  if (mode === 'synthesis') return `mode=synthesis\n${SYNTHESIS_PROMPT}\n<canvas>${canvas}</canvas>`;
  const hints = mode === 'note' ? `\n<hints>${JSON.stringify(hintsFor(text, store))}</hints>` : '';
  return `mode=${mode}\n<note>${text}</note>${hints}\n<canvas>${canvas}</canvas>`;
}

function mergeEffects(into: ToolEffects, from: ToolEffects) {
  into.created.push(...from.created);
  into.updated.push(...from.updated);
  into.deleted.push(...from.deleted);
  into.links.push(...from.links);
  into.log.push(...from.log);
  into.toasts.push(...from.toasts);
  if (from.focus) into.focus = from.focus;
  if (from.laidOut) into.laidOut = true;
}

async function runWithFallback(deps: ProcessDeps, system: string, user: string, store: Store, rawInput?: string) {
  try {
    return { run: await runAgent({ llm: deps.llm, system, user, store, screen: deps.screen, rawInput, onStep: deps.onStep }) };
  } catch (e) {
    if (isProviderAuthError(e) || deps.rethrowOn?.(e) || !deps.fallbackOnError) throw e;
    const run = await runAgent({ llm: createOfflineLLM(store), system, user, store, screen: deps.screen, rawInput, onStep: deps.onStep });
    const msg = e instanceof LLMError ? e.message : e instanceof Error ? e.message : String(e);
    return { run, usedFallback: true, error: msg };
  }
}

/** Process one line from the input bar: note, chapter marker, book title or command. */
export async function processInput(raw: string, deps: ProcessDeps): Promise<ProcessResult> {
  const store = deps.store ?? useCanvasStore;
  const { mode, text } = detectMode(raw);
  const effects = emptyEffects();
  if (mode === 'empty') return { mode, effects, status: '' };

  const ctx = { store, effects, screen: deps.screen, rawInput: text };
  store.getState().pushSnapshot(`Input: ${text.slice(0, 40)}`);

  // Cheap, deterministic paths: no LLM round trip needed.
  if (mode === 'book') {
    const m = BOOK_RE.exec(text)!;
    const title = m[1]!.trim();
    const author = m[2]?.trim();
    const r = executeTool('create_block', { kind: 'book', content: author ? `${title}\n\nby ${author}` : title, title }, ctx);
    store.getState().setBook({ title, author });
    return { mode, effects, status: r.ok ? effects.log[0] ?? `Book "${title}"` : r.error };
  }
  if (mode === 'chapter') {
    const r = executeTool('create_block', { kind: 'chapter', content: text }, ctx);
    return { mode, effects, status: r.ok ? effects.log[effects.log.length - 1]! : r.error };
  }

  let body = text;
  if (mode === 'note') {
    // "Ch 4: Habits stack" → move the cursor first, then place the rest as a note.
    const marker = parseChapterMarker(text);
    if (marker?.rest) {
      executeTool('set_current_chapter', { chapter: text.slice(0, text.length - marker.rest.length).replace(/[:\-–—\s]+$/, '') }, ctx);
      body = marker.rest;
    }
  }

  ctx.rawInput = body;
  const { run, usedFallback, error } = await runWithFallback(deps, SYSTEM_PROMPT, buildUserMessage(mode, body, store), store, body);
  mergeEffects(effects, run.effects);

  let synthesized = false;
  if (mode === 'note') {
    const placed = run.effects.created.filter((id) => {
      const k = store.getState().blocks[id]?.meta.kind;
      return isNoteKind(k) && k !== 'book' && k !== 'chapter' && k !== 'summary';
    }).length;
    const n = store.getState().book.notesSinceSynthesis + placed;
    const every = deps.synthesisEvery ?? SYNTHESIS_EVERY;
    if (placed && n >= every) {
      const syn = await runWithFallback(deps, SYSTEM_PROMPT, buildUserMessage('synthesis', '', store), store);
      mergeEffects(effects, syn.run.effects);
      store.getState().setBook({ notesSinceSynthesis: 0, lastSynthesisAt: Date.now() });
      synthesized = true;
    } else {
      store.getState().setBook({ notesSinceSynthesis: n });
    }
  }

  // Keep the map tidy: a new chapter or a reorganising command re-lays out the book tree.
  const s = store.getState();
  const newChapter = effects.created.some((id) => s.blocks[id]?.meta.kind === 'chapter');
  if (s.book.rootId && (newChapter || synthesized) && !effects.laidOut) {
    s.autoLayout(s.book.rootId);
    effects.laidOut = true;
  }

  const grown = [...new Set([...effects.created, ...effects.updated])];
  if (grown.length && !effects.laidOut) scheduleFitAndPush(grown);

  const status = effects.toasts[effects.toasts.length - 1]
    ?? summarise(effects)
    ?? (run.stoppedReason === 'repeated_errors' ? `Agent couldn't apply that: ${run.errors[run.errors.length - 1] ?? 'tool errors'}` : 'Nothing changed');
  return { mode, effects, status: usedFallback ? `${status} (offline: ${error})` : status, error, usedFallback, synthesized };
}

function summarise(e: ToolEffects): string | null {
  const meaningful = e.log.filter((l) => !/^Now in /.test(l) || e.log.length === 1);
  if (meaningful.length === 0) return null;
  if (meaningful.length <= 2) return meaningful.join(' · ');
  return `${meaningful[0]} · +${meaningful.length - 1} more`;
}

export { KIND_META };
