import type { Block, Connection, NoteKind } from '@/types';

/** Words that carry no topical signal for matching. */
const STOP = new Set(('a an and are as at be been but by can do does for from had has have he her his how i if in into is it its ' +
  'just me more most my no not of on or our she so than that the their them then there these they this to up us was we were what ' +
  'when which who why will with you your about over very also only own same too out all any each few such both through because ' +
  'while like get gets got one ch chapter part says said').split(' '));

export function stem(w: string): string {
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

export function tokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().normalize('NFKD').split(/[^a-z0-9%]+/)) {
    if (raw.length < 2 || STOP.has(raw)) continue;
    out.add(stem(raw));
  }
  return out;
}

/**
 * Lexical similarity in [0, 1]: the larger of Jaccard and a damped containment
 * score, so a short restatement of a longer note still matches. Containment only
 * counts when the smaller side has ≥3 informative tokens (avoids "habits" ≈ everything).
 */
export function similarity(a: string, b: string): number {
  const A = tokens(a);
  const B = tokens(b);
  if (A.size === 0 || B.size === 0) return 0;
  let inter = 0;
  A.forEach((t) => { if (B.has(t)) inter++; });
  const jaccard = inter / (A.size + B.size - inter);
  const minSize = Math.min(A.size, B.size);
  const containment = minSize >= 3 ? (inter / minSize) * 0.9 : 0;
  return Math.max(jaccard, containment);
}

export function nodeText(b: Block): string {
  const title = typeof b.meta.title === 'string' ? b.meta.title : '';
  return `${title} ${b.content}`.trim();
}

const STRUCTURAL: NoteKind[] = ['book', 'chapter', 'summary'];

export function isContentNode(b: Block): boolean {
  const k = b.meta.kind as NoteKind | undefined;
  return !k || !STRUCTURAL.includes(k);
}

export interface Match { id: string; score: number; kind?: NoteKind; title: string; chapterId?: string }

export function lexicalMatches(text: string, blocks: Record<string, Block>, limit = 5, min = 0.18): Match[] {
  const out: Match[] = [];
  for (const b of Object.values(blocks)) {
    if (!isContentNode(b)) continue;
    const score = similarity(text, nodeText(b));
    if (score >= min) {
      out.push({
        id: b.id,
        score: Math.round(score * 100) / 100,
        kind: b.meta.kind as NoteKind | undefined,
        title: (b.meta.title as string) || b.content.slice(0, 60),
        chapterId: b.meta.chapterId as string | undefined,
      });
    }
  }
  return out.sort((x, y) => y.score - x.score).slice(0, limit);
}

/** Score at/above which a new note is treated as the same thing as an existing node. */
export const DUPLICATE_THRESHOLD = 0.55;
/** Score band that earns an automatic cross-chapter `relates-to` link. */
export const CROSSLINK_MIN = 0.3;

/**
 * Same-kind node that the new text duplicates, if any. Quotes are compared on
 * their text only and need a higher bar, since two different quotes can share words.
 */
export function findDuplicate(text: string, kind: NoteKind | undefined, blocks: Record<string, Block>): Match | null {
  const bar = kind === 'quote' ? 0.8 : DUPLICATE_THRESHOLD;
  const best = lexicalMatches(text, blocks, 5, bar).find((m) => (m.kind ?? 'idea') === (kind ?? 'idea'));
  return best ?? null;
}

/**
 * Cross-links for a freshly created node: related content nodes in *other*
 * chapters that are not already connected to it. Capped to keep the map readable.
 */
export function crossLinkCandidates(
  newId: string,
  blocks: Record<string, Block>,
  connections: Connection[],
  max = 2,
): Match[] {
  const node = blocks[newId];
  if (!node || !isContentNode(node)) return [];
  const chapter = node.meta.chapterId as string | undefined;
  const linked = new Set<string>();
  connections.forEach((c) => {
    if (c.sourceId === newId) linked.add(c.targetId);
    if (c.targetId === newId) linked.add(c.sourceId);
  });
  return lexicalMatches(nodeText(node), blocks, 8, CROSSLINK_MIN)
    .filter((m) => m.id !== newId && !linked.has(m.id) && m.chapterId && chapter && m.chapterId !== chapter && m.score < 0.95)
    .slice(0, max);
}
