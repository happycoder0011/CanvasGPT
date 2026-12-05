import type { Block, Connection, NoteKind } from '@/types';
import { nodeTitle } from './serialize';

/** How many placed notes between automatic summary refreshes. */
export const SYNTHESIS_EVERY = 5;

function kids(parent: string, blocks: Record<string, Block>, conns: Connection[]): Block[] {
  const out: Block[] = [];
  const seen = new Set<string>();
  const walk = (id: string, depth: number) => {
    for (const c of conns) {
      if (c.sourceId !== id || seen.has(c.targetId)) continue;
      const b = blocks[c.targetId];
      if (!b || b.meta.kind === 'summary' || b.meta.kind === 'chapter') continue;
      seen.add(b.id);
      out.push(b);
      if (depth < 3) walk(b.id, depth + 1);
    }
  };
  walk(parent, 0);
  return out;
}

const byKind = (list: Block[], k: NoteKind) => list.filter((b) => b.meta.kind === k).map(nodeTitle);
const bullets = (label: string, items: string[], max = 5) =>
  items.length ? `- **${label}:** ${items.slice(0, max).join('; ')}${items.length > max ? '; …' : ''}` : '';

/** Rule-based chapter summary used offline (no LLM). */
export function localChapterSummary(chapterId: string, blocks: Record<string, Block>, conns: Connection[]): string | null {
  const list = kids(chapterId, blocks, conns);
  if (list.length < 2) return null;
  const lines = [
    bullets('Key ideas', [...byKind(list, 'idea'), ...byKind(list, 'definition')]),
    bullets('People', byKind(list, 'person')),
    bullets('Events', byKind(list, 'event')),
    bullets('Quotes', byKind(list, 'quote').map((q) => `“${q}”`), 3),
    bullets('Examples', byKind(list, 'example'), 3),
    bullets('Takeaways', byKind(list, 'takeaway')),
    bullets('Open questions', byKind(list, 'question'), 3),
    bullets('My reflections', byKind(list, 'reflection'), 3),
  ].filter(Boolean);
  return lines.join('\n');
}

export function localBookSummary(rootId: string, blocks: Record<string, Block>, conns: Connection[]): string | null {
  const chapters = conns.filter((c) => c.sourceId === rootId).map((c) => blocks[c.targetId])
    .filter((b): b is Block => !!b && b.meta.kind === 'chapter')
    .sort((a, b) => ((a.meta.order as number) ?? 0) - ((b.meta.order as number) ?? 0));
  if (chapters.length === 0) return null;
  const lines = chapters.map((ch) => {
    const ideas = byKind(kids(ch.id, blocks, conns), 'idea');
    return `- **${nodeTitle(ch)}:** ${ideas.slice(0, 3).join('; ') || '—'}`;
  });
  const takeaways = chapters.flatMap((ch) => byKind(kids(ch.id, blocks, conns), 'takeaway'));
  if (takeaways.length) lines.push('', '**Takeaways**', ...takeaways.map((t) => `- ${t}`));
  return lines.join('\n');
}
