import type { Block, Connection } from '@/types';
import { displayTitle, nodeTitleOf } from './text';
import { parseBody } from './body';

/**
 * Turns the canvas graph into a reading outline: which notes go where, and in
 * what order. Pure and deterministic; no layout, no fonts.
 *
 *  1. At a glance  – book-level summary nodes.
 *  2. Overview     – notes hanging directly off the book (and the book's own body, if any).
 *  3. Chapters     – in `meta.order`, then canvas order. Each starts with its chapter summary.
 *  4. Other notes  – anything not reachable from a chapter or the book.
 *
 * Inside a section the order is a topological order with canvas position as the
 * tie-break: see `orderNotes`.
 */
export interface OutlineSection {
  key: string;
  kind: 'intro' | 'chapter' | 'other';
  id: string | null;
  title: string;
  summaryIds: string[];
  noteIds: string[];
}

export interface Outline {
  title: string;
  author?: string;
  rootId: string | null;
  glanceIds: string[];
  sections: OutlineSection[];
  /** All notes in document order. */
  order: string[];
  /** Per note: ids of related notes that are not next to it in the document (max 3). */
  seeAlso: Record<string, string[]>;
}

/** Edge relations where the source note should be read before the target. */
const FORWARD = new Set(['contains', 'defines', 'causes', 'leads-to', 'answers', 'about', 'quotes']);
/** Edge relations where the target should be read first (the source supports/illustrates/disputes it). */
const BACKWARD = new Set(['supports', 'example-of', 'contradicts']);

export function canvasOrder(a: Block, b: Block): number {
  return a.position.y - b.position.y || a.position.x - b.position.x || (a.id < b.id ? -1 : 1);
}

export function isEmptyBlock(b: Block): boolean {
  if (b.type === 'drawing') return !b.content.startsWith('data:image/');
  if (b.type === 'table') return !parseBody(b, { title: '' }).length;
  return !b.content.trim() && !(typeof b.meta.title === 'string' && b.meta.title.trim());
}

/**
 * Reading order for a set of notes.
 *  - Constraints (a before b): `defines/causes/leads-to/answers/about/quotes/contains` put the
 *    source first; `supports/example-of/contradicts` put the target (the claim) first.
 *    `relates-to` never forces an order. A constraint that would form a cycle is dropped.
 *  - Next note: a ready note linked to the one just placed (any non-summary link, including
 *    relates-to), lowest canvas position first, so related notes stay together; otherwise the
 *    ready note with the lowest canvas position (top-to-bottom, then left-to-right).
 */
export function orderNotes(ids: string[], blocks: Record<string, Block>, edges: Connection[]): string[] {
  const set = new Set(ids);
  const sorted = [...ids].sort((a, b) => canvasOrder(blocks[a]!, blocks[b]!));
  const rank = new Map(sorted.map((id, i) => [id, i]));
  const preds = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));
  const succs = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));
  const adj = new Map<string, Set<string>>(ids.map((id) => [id, new Set<string>()]));

  const reaches = (from: string, to: string) => {
    const seen = new Set<string>();
    const stack = [from];
    while (stack.length) {
      const x = stack.pop()!;
      if (x === to) return true;
      if (seen.has(x)) continue;
      seen.add(x);
      succs.get(x)?.forEach((y) => stack.push(y));
    }
    return false;
  };

  const rel = (c: Connection) => c.relation ?? 'relates-to';
  const usable = edges
    .filter((c) => set.has(c.sourceId) && set.has(c.targetId) && c.sourceId !== c.targetId && rel(c) !== 'summarizes')
    .sort((x, y) => rank.get(x.sourceId)! - rank.get(y.sourceId)! || rank.get(x.targetId)! - rank.get(y.targetId)!);
  for (const c of usable) {
    adj.get(c.sourceId)!.add(c.targetId);
    adj.get(c.targetId)!.add(c.sourceId);
    const r = rel(c);
    const [a, b] = FORWARD.has(r) ? [c.sourceId, c.targetId] : BACKWARD.has(r) ? [c.targetId, c.sourceId] : [null, null];
    if (a && b && !reaches(b, a)) { preds.get(b)!.add(a); succs.get(a)!.add(b); }
  }

  const placed: string[] = [];
  const done = new Set<string>();
  const ready = (id: string) => !done.has(id) && [...preds.get(id)!].every((p) => done.has(p));
  let last: string | null = null;
  while (placed.length < ids.length) {
    let next: string | undefined;
    if (last) next = [...adj.get(last)!].filter(ready).sort((x, y) => rank.get(x)! - rank.get(y)!)[0];
    if (!next) next = sorted.find(ready);
    if (!next) next = sorted.find((id) => !done.has(id))!; // unreachable: constraints are acyclic
    done.add(next);
    placed.push(next);
    last = next;
  }
  return placed;
}

export interface OutlineInput {
  blocks: Record<string, Block>;
  connections: Connection[];
  scopeIds: string[];
  rootId?: string | null;
  bookTitle?: string;
  author?: string;
  canvasName?: string;
}

export function buildOutline(input: OutlineInput): Outline {
  const { blocks, connections } = input;
  const ids = input.scopeIds.filter((id) => blocks[id]);
  const scope = new Set(ids);
  const kindOf = (id: string) => blocks[id]?.meta.kind as string | undefined;
  const edges = connections.filter((c) => scope.has(c.sourceId) && scope.has(c.targetId) && c.sourceId !== c.targetId);

  const root = (input.rootId && scope.has(input.rootId) ? input.rootId : ids.find((id) => kindOf(id) === 'book')) ?? null;
  const chapters = ids.filter((id) => kindOf(id) === 'chapter').sort((a, b) =>
    ((blocks[a]!.meta.order as number | undefined) ?? 1e9) - ((blocks[b]!.meta.order as number | undefined) ?? 1e9) || canvasOrder(blocks[a]!, blocks[b]!));
  const chapterSet = new Set(chapters);

  // Summary nodes: attached to a chapter, or book-level ("At a glance").
  const summaryOfChapter = new Map<string, string[]>();
  const glanceIds: string[] = [];
  const summaries = new Set<string>();
  for (const id of ids.filter((x) => kindOf(x) === 'summary').sort((a, b) => canvasOrder(blocks[a]!, blocks[b]!))) {
    const b = blocks[id]!;
    const src = edges.find((c) => c.targetId === id && c.relation === 'summarizes')?.sourceId;
    if (src && !chapterSet.has(src) && src !== root && kindOf(src) !== 'book') continue; // summarises an ordinary note: treat as a note
    const metaCh = typeof b.meta.chapterId === 'string' && chapterSet.has(b.meta.chapterId) ? b.meta.chapterId : undefined;
    const ch = src && chapterSet.has(src) ? src : metaCh;
    summaries.add(id);
    if (ch) summaryOfChapter.set(ch, [...(summaryOfChapter.get(ch) ?? []), id]);
    else glanceIds.push(id);
  }

  // Which plain notes belong where.
  const plain = ids.filter((id) => id !== root && !chapterSet.has(id) && !summaries.has(id) && !isEmptyBlock(blocks[id]!));
  const plainSet = new Set(plain);
  const owner = new Map<string, string>(); // note id -> chapter id | 'intro'
  const claim = (id: string, o: string) => { if (plainSet.has(id) && !owner.has(id)) owner.set(id, o); };
  // 1. an explicit chapter tag from the agent.
  for (const id of plain) {
    const c = blocks[id]!.meta.chapterId;
    if (typeof c === 'string' && chapterSet.has(c)) claim(id, c);
  }
  // 2. containment, then any link: breadth-first from the chapters (and the book) through plain notes,
  //    so a note joins the nearest chapter. Containment wins over looser links.
  const ownerOf = (x: string) => (chapterSet.has(x) ? x : x === root ? 'intro' : owner.get(x));
  const spread = (undirected: boolean) => {
    const queue = [...chapters, ...(root ? [root] : []), ...plain.filter((id) => owner.has(id))];
    while (queue.length) {
      const x = queue.shift()!;
      const o = ownerOf(x);
      if (!o) continue;
      for (const c of edges) {
        const other = c.sourceId === x ? c.targetId : undirected && c.targetId === x ? c.sourceId : null;
        if (!other || !plainSet.has(other) || owner.has(other)) continue;
        if (!undirected && c.relation && c.relation !== 'contains') continue;
        owner.set(other, o);
        queue.push(other);
      }
    }
  };
  spread(false);
  spread(true);

  const bucket = (o: string) => plain.filter((id) => owner.get(id) === o);
  const orderIn = (list: string[]) => orderNotes(list, blocks, edges);

  const rootBody = root ? parseBody(blocks[root]!, { title: nodeTitleOf(blocks[root]!), kind: 'book' }).length > 0 : false;
  const sections: OutlineSection[] = [];
  const introNotes = [...(rootBody && root ? [root] : []), ...orderIn(bucket('intro'))];
  if (introNotes.length) sections.push({ key: 'intro', kind: 'intro', id: null, title: 'Overview', summaryIds: [], noteIds: introNotes });
  for (const c of chapters) {
    sections.push({
      key: `ch:${c}`, kind: 'chapter', id: c, title: displayTitle(blocks[c]!),
      summaryIds: summaryOfChapter.get(c) ?? [], noteIds: orderIn(bucket(c)),
    });
  }
  const orphans = plain.filter((id) => !owner.has(id));
  if (orphans.length) {
    sections.push({
      key: 'other', kind: 'other', id: null, title: sections.length ? 'Other notes' : 'Notes',
      summaryIds: [], noteIds: orderIn(orphans),
    });
  }
  // Unattached summaries of chapters that were out of scope: show them with the other notes.
  const order = sections.flatMap((s) => s.noteIds);
  const pos = new Map(order.map((id, i) => [id, i]));

  const seeAlso: Record<string, string[]> = {};
  for (const id of order) {
    const near = new Set<string>();
    for (const c of edges) {
      if ((c.relation ?? 'relates-to') !== 'relates-to') continue;
      const other = c.sourceId === id ? c.targetId : c.targetId === id ? c.sourceId : null;
      if (!other || !pos.has(other) || Math.abs(pos.get(other)! - pos.get(id)!) <= 1) continue;
      near.add(other);
    }
    if (near.size) seeAlso[id] = [...near].sort((a, b) => pos.get(a)! - pos.get(b)!).slice(0, 3);
  }

  const rootBlock = root ? blocks[root] : undefined;
  const title = input.bookTitle?.trim() || (rootBlock ? displayTitle(rootBlock) : '') || input.canvasName || 'Canvas';
  return { title, author: input.author, rootId: root, glanceIds, sections, order, seeAlso };
}
