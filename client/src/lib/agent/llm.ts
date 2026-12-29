import type { ChatMessage, LLMClient, LLMResponse, ToolCall } from './types';
import { useCanvasStore } from '@/stores/canvas.store';
import { getTemplate, resolveTemplateId } from '@/lib/templates';
import { parseChapterMarker } from '@/lib/notes/heuristics';
import { localBookSummary, localChapterSummary } from './synthesis';
import { distillInput, formatNoteContent } from './distill';

export const AGENT_BASE = '/api/agent';

/** A model call that failed. `status` is normalised: 401 = bad key, 429 = back off, 422 = unusable output. */
export class LLMError extends Error {
  constructor(message: string, public status?: number, public code?: string, public retryAfter?: number) { super(message); }
}

// ─────────────────────────────────────────────────────────────
// Offline rules "LLM": no network, deterministic. Same tool path as the real model.
// ─────────────────────────────────────────────────────────────

interface Hints {
  guess?: string;
  templateId?: string;
  currentChapter?: { id: string; title: string } | null;
  matches?: { id: string; kind?: string; title: string; score: number }[];
  likelyDuplicate?: { id: string; kind?: string; title: string; score: number } | null;
}

export function extractTag(text: string, tag: string): string | null {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`).exec(text);
  return m ? m[1]!.trim() : null;
}

let seq = 0;
const call = (name: string, args: Record<string, unknown>): ToolCall => ({
  id: `off_${++seq}`, type: 'function', function: { name, arguments: JSON.stringify(args) },
});

const EDGE_FOR: Record<string, string> = { example: 'example-of', quote: 'supports', reflection: 'about', question: 'about', definition: 'defines', takeaway: 'leads-to' };

export function createOfflineLLM(store = useCanvasStore): LLMClient {
  return async ({ messages }) => {
    const user = messages.find((m) => m.role === 'user')?.content ?? '';
    const last = messages[messages.length - 1]!;
    const mode = /^mode=(\w+)/.exec(user)?.[1] ?? 'note';

    if (mode === 'synthesis') {
      if (last.role === 'tool') return { content: 'done' };
      const s = store.getState();
      const tmpl = getTemplate(s.book.templateId);
      const sectionKinds = new Set([tmpl.sectionKind, 'chapter', 'section', 'topic']);
      const calls: ToolCall[] = [];
      for (const b of Object.values(s.blocks)) {
        if (!sectionKinds.has(b.meta.kind as string)) continue;
        // Skip the canvas root when it shares the section kind (research).
        if (b.id === s.book.rootId) continue;
        const content = localChapterSummary(b.id, s.blocks, s.connections);
        if (content) calls.push(call('upsert_summary', { scope: 'chapter', chapterId: b.id, content }));
      }
      const book = s.book.rootId ? localBookSummary(s.book.rootId, s.blocks, s.connections) : null;
      if (book) calls.push(call('upsert_summary', { scope: 'book', content: book }));
      return calls.length ? { content: null, tool_calls: calls } : { content: 'nothing to summarise' };
    }

    const note = extractTag(user, 'note') ?? '';
    if (mode === 'command') {
      if (last.role === 'tool') return { content: 'done' };
      if (/\b(layout|tidy|organi[sz]e|reorgani[sz]e|arrange|clean ?up)\b/i.test(note)) return { content: null, tool_calls: [call('auto_layout', {})] };
      return { content: null, tool_calls: [call('reply', { text: 'Offline mode only places notes, tidies and summarises. Add an AI key in Settings for commands.' })] };
    }

    let hints: Hints = {};
    try { hints = JSON.parse(extractTag(user, 'hints') ?? '{}'); } catch { /* ignore */ }

    if (last.role === 'tool') {
      // After creates: link split nodes in order, and optionally to the best existing match.
      const prev = [...messages].reverse().find((m) => m.role === 'assistant') as ChatMessage | undefined;
      const created = prev?.tool_calls?.filter((c) => c.function.name === 'create_block') ?? [];
      const already = messages.some((m) => m.role === 'assistant' && m.tool_calls?.some((c) => c.function.name === 'connect'));
      if (created.length && !already) {
        const asstIdx = messages.lastIndexOf(prev!);
        const results = messages.slice(asstIdx + 1).filter((m) => m.role === 'tool');
        const ids: string[] = [];
        for (const m of results) {
          try {
            const parsed = JSON.parse(m.content ?? '{}') as { id?: string };
            if (parsed.id) ids.push(parsed.id);
          } catch { /* ignore */ }
        }
        const calls: ToolCall[] = [];
        for (let i = 0; i < ids.length - 1; i++) {
          calls.push(call('connect', { fromId: ids[i], toId: ids[i + 1], relation: 'leads-to' }));
        }
        const best = hints.matches?.find((m) => m.score >= 0.3 && m.id !== hints.currentChapter?.id && !ids.includes(m.id));
        if (ids[0] && best) {
          calls.push(call('connect', { fromId: ids[0], toId: best.id, relation: EDGE_FOR[hints.guess ?? ''] ?? 'relates-to' }));
        }
        if (calls.length) return { content: null, tool_calls: calls };
      }
      return { content: 'done' };
    }

    const templateId = resolveTemplateId((() => {
      try {
        const fromUser = messages.find((m) => m.role === 'user')?.content ?? '';
        const m = /<template>(\w+)<\/template>/.exec(fromUser);
        return m?.[1] ?? hints.templateId ?? store.getState().book.templateId ?? 'book';
      } catch { return store.getState().book.templateId ?? 'book'; }
    })());
    const tmpl = getTemplate(templateId);

    // Bare section markers ("Topic: Climate", "Section: Inbox") → create/switch section.
    const sectionOnly = parseChapterMarker(note, templateId);
    if (sectionOnly && !sectionOnly.rest.trim()) {
      return {
        content: null,
        tool_calls: [call('create_block', {
          kind: tmpl.sectionKind,
          content: note,
          title: sectionOnly.marker.label,
        })],
      };
    }

    const distilled = distillInput(note, { templateId });

    // Append when the note restates one existing node (single idea, strong match).
    const appendTarget = hints.likelyDuplicate
      ?? hints.matches?.find((m) => m.score >= 0.55 && m.kind && m.kind !== tmpl.sectionKind && m.kind !== tmpl.rootKind);
    if (appendTarget && distilled.length <= 1) {
      const d = distilled[0];
      // Prefer updating an existing scope/future of the same kind rather than duplicating.
      const sameKindAppend = !d?.kind || !appendTarget.kind || d.kind === appendTarget.kind
        || (appendTarget.score >= 0.7);
      if (sameKindAppend) {
        const args: Record<string, unknown> = { id: appendTarget.id, source: note };
        if (d) {
          args.append = formatNoteContent(d);
          if (d.title) args.title = d.title;
          if (d.kind) args.kind = d.kind;
        } else {
          args.append = note;
        }
        return { content: null, tool_calls: [call('update_block', args)] };
      }
    }

    const calls: ToolCall[] = distilled.map((d) => {
      const kind = d.kind ?? hints.guess ?? tmpl.defaultLeafKind;
      // Structural section kinds from distillation (rare) go through create_block section path.
      const content = d.bullets.length ? formatNoteContent(d) : (d.title || note);
      const args: Record<string, unknown> = {
        kind,
        content: content || d.title || note,
        title: d.title,
        source: d.source || note,
      };
      if (hints.currentChapter && kind !== tmpl.sectionKind && kind !== tmpl.rootKind) {
        args.parentId = hints.currentChapter.id;
      }
      return call('create_block', args);
    });
    return calls.length ? { content: null, tool_calls: calls } : { content: 'empty note' };
  };
}
