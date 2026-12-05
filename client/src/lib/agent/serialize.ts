import type { Block, BookState, Connection, NoteKind } from '@/types';
import { isNoteKind } from '@/lib/notes/kinds';

export const SHORT_ID_LEN = 6;
export const shortId = (id: string) => id.slice(0, SHORT_ID_LEN);

export interface CompactNode {
  id: string;
  kind: NoteKind | string;
  title: string;
  text?: string;
  ch?: string;
}

export interface CompactCanvas {
  book: { root: string | null; currentChapter: string | null };
  nodes: CompactNode[];
  edges: [string, string, string][];
  truncated?: boolean;
}

export interface SerializeOptions {
  /** Max characters of body text per node. */
  textLimit?: number;
  /** Hard cap on nodes; structural nodes and the current chapter are always kept. */
  maxNodes?: number;
}

function firstLine(s: string) {
  return s.split('\n').find((l) => l.trim())?.replace(/^#+\s*/, '').trim() ?? '';
}

export function nodeTitle(b: Block): string {
  return (typeof b.meta.title === 'string' && b.meta.title) || firstLine(b.content).slice(0, 60) || `(${b.type})`;
}

/**
 * Compact, token-cheap view of the canvas for the LLM: short ids, kind, title,
 * a clipped body, chapter, and edges as [from, to, relation] triples.
 */
export function serializeCanvas(
  state: { blocks: Record<string, Block>; blockOrder: string[]; connections: Connection[]; book: BookState },
  opts: SerializeOptions = {},
): CompactCanvas {
  const textLimit = opts.textLimit ?? 140;
  const maxNodes = opts.maxNodes ?? 250;
  let ids = state.blockOrder.filter((id) => state.blocks[id]);
  let truncated = false;
  if (ids.length > maxNodes) {
    const keep = new Set<string>();
    ids.forEach((id) => {
      const k = state.blocks[id]!.meta.kind;
      if (k === 'book' || k === 'chapter' || k === 'summary') keep.add(id);
    });
    const cur = state.book.currentChapterId;
    // Most recent nodes first, then pad with the rest in order.
    for (const id of [...ids].reverse()) {
      if (keep.size >= maxNodes) break;
      if (cur && state.blocks[id]!.meta.chapterId === cur) keep.add(id);
    }
    for (const id of [...ids].reverse()) {
      if (keep.size >= maxNodes) break;
      keep.add(id);
    }
    ids = ids.filter((id) => keep.has(id));
    truncated = true;
  }
  const visible = new Set(ids);
  const nodes: CompactNode[] = ids.map((id) => {
    const b = state.blocks[id]!;
    const kind = isNoteKind(b.meta.kind) ? b.meta.kind : b.type;
    const title = nodeTitle(b);
    const body = b.content.replace(/\s+/g, ' ').trim();
    const node: CompactNode = { id: shortId(id), kind, title };
    if (body && body !== title) node.text = body.length > textLimit ? `${body.slice(0, textLimit - 1)}…` : body;
    if (typeof b.meta.chapterId === 'string') node.ch = shortId(b.meta.chapterId);
    return node;
  });
  const edges = state.connections
    .filter((c) => visible.has(c.sourceId) && visible.has(c.targetId))
    .map((c) => [shortId(c.sourceId), shortId(c.targetId), c.relation ?? 'link'] as [string, string, string]);
  const out: CompactCanvas = {
    book: {
      root: state.book.rootId ? shortId(state.book.rootId) : null,
      currentChapter: state.book.currentChapterId ? shortId(state.book.currentChapterId) : null,
    },
    nodes,
    edges,
  };
  if (truncated) out.truncated = true;
  return out;
}
