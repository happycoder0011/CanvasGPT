import { describe, expect, it } from 'vitest';
import type { Block, Connection, Relation } from '@/types';
import { buildOutline, orderNotes } from './outline';
import { DDIA_ORDER, ddia } from './fixtures/ddia';

let seq = 0;
function blk(id: string, x: number, y: number, meta: Record<string, unknown> = {}, content = `text of ${id}`): Block {
  seq++;
  return { id, type: 'text', position: { x, y }, size: { width: 200, height: 100 }, content, meta, createdAt: 0, updatedAt: 0 };
}
const edge = (s: string, t: string, relation?: Relation): Connection => ({ id: `${s}>${t}:${relation}`, sourceId: s, targetId: t, relation });
const map = (...bs: Block[]) => Object.fromEntries(bs.map((b) => [b.id, b]));

describe('orderNotes', () => {
  it('uses canvas position (top-to-bottom, then left-to-right) when there are no links', () => {
    const b = map(blk('c', 0, 200), blk('a', 300, 0), blk('b', 0, 0));
    expect(orderNotes(['a', 'b', 'c'], b, [])).toEqual(['b', 'a', 'c']);
  });

  it('puts the claim before what supports it, even when the supporter is higher on the canvas', () => {
    const b = map(blk('support', 0, 0), blk('claim', 0, 300));
    expect(orderNotes(['support', 'claim'], b, [edge('support', 'claim', 'supports')])).toEqual(['claim', 'support']);
  });

  it('puts a definition after the note that defines it (source first)', () => {
    const b = map(blk('def', 0, 0), blk('idea', 0, 300));
    expect(orderNotes(['def', 'idea'], b, [edge('idea', 'def', 'defines')])).toEqual(['idea', 'def']);
  });

  it('keeps a note right after the one it is linked to, instead of strictly by position', () => {
    const b = map(blk('a', 0, 0), blk('mid', 0, 100), blk('child', 0, 900), blk('z', 0, 200));
    // child leads from a, so it follows a even though mid and z are higher up
    expect(orderNotes(['a', 'mid', 'child', 'z'], b, [edge('a', 'child', 'leads-to')])).toEqual(['a', 'child', 'mid', 'z']);
  });

  it('pulls a relates-to neighbour next to its partner, without forcing an order', () => {
    const b = map(blk('a', 0, 0), blk('b', 0, 100), blk('c', 0, 200));
    expect(orderNotes(['a', 'b', 'c'], b, [edge('a', 'c', 'relates-to')])).toEqual(['a', 'c', 'b']);
  });

  it('drops a constraint that would make a cycle instead of looping or losing notes', () => {
    const b = map(blk('a', 0, 0), blk('b', 0, 100));
    const out = orderNotes(['a', 'b'], b, [edge('a', 'b', 'defines'), edge('b', 'a', 'defines')]);
    expect(out).toHaveLength(2);
    expect(new Set(out)).toEqual(new Set(['a', 'b']));
    expect(out).toEqual(['a', 'b']);
  });
});

describe('buildOutline on the DDIA canvas', () => {
  const d = ddia();
  const o = buildOutline({ blocks: d.blocks, connections: d.connections, scopeIds: d.ids, rootId: d.rootId, canvasName: d.name });

  it('titles the document with the book, and has one chapter section', () => {
    expect(o.title).toBe('Introduction to Data: Building Data-Intensive Applications');
    expect(o.sections.map((s) => [s.kind, s.title])).toEqual([['chapter', 'Ch 1: Reliable, Scalable, and Maintainable Applications']]);
  });

  it('keeps summaries out of the notes: book summary up front, chapter summary with its chapter', () => {
    expect(o.glanceIds).toEqual(['sumbook']);
    expect(o.sections[0]!.summaryIds).toEqual(['sumch1']);
    expect(o.order).not.toContain('sumbook');
    expect(o.order).not.toContain('sumch1');
  });

  it('orders the chapter notes: dependencies first, related notes together, canvas position as tie-break', () => {
    expect(o.sections[0]!.noteIds).toEqual(DDIA_ORDER);
    expect(o.order).toEqual(DDIA_ORDER);
  });

  it('does not make the empty book or chapter blocks into notes', () => {
    expect(o.order).not.toContain('book');
    expect(o.order).not.toContain('ch1');
    expect(o.sections.some((s) => s.kind === 'intro')).toBe(false);
  });

  it('adds "See also" only for related notes that are not already next to each other', () => {
    expect(o.seeAlso.n_reliable).toEqual(['n_dataparts']);
    expect(o.seeAlso.n_expect).toEqual(['n_important', 'n_scal']);
    expect(o.seeAlso.n_faults).toBeUndefined(); // next to Expectations
    expect(o.seeAlso.n_jobs).toBeUndefined(); // next to Data parts
  });
});

describe('buildOutline structure', () => {
  it('puts orphans in "Other notes" after the chapters', () => {
    const d = ddia();
    d.blocks.stray = blk('stray', 900, 900, { kind: 'idea', title: 'Stray thought' }, 'No links at all.');
    const o = buildOutline({ blocks: d.blocks, connections: d.connections, scopeIds: [...d.ids, 'stray'], rootId: d.rootId });
    expect(o.sections.map((s) => s.title)).toEqual(['Ch 1: Reliable, Scalable, and Maintainable Applications', 'Other notes']);
    expect(o.sections[1]!.noteIds).toEqual(['stray']);
  });

  it('orders chapters by meta.order, then canvas position', () => {
    const b = map(
      blk('book', 0, 0, { kind: 'book', title: 'B' }, '. Reading notes start here.'),
      blk('c2', 0, 100, { kind: 'chapter', title: 'Second', order: 2 }),
      blk('c1', 0, 500, { kind: 'chapter', title: 'First', order: 1 }),
      blk('n1', 0, 600, { kind: 'idea', title: 'N1' }),
      blk('n2', 0, 200, { kind: 'idea', title: 'N2' }),
    );
    const o = buildOutline({
      blocks: b, scopeIds: Object.keys(b), rootId: 'book',
      connections: [edge('book', 'c1', 'contains'), edge('book', 'c2', 'contains'), edge('c1', 'n1', 'contains'), edge('c2', 'n2', 'contains')],
    });
    expect(o.sections.map((s) => [s.title, s.noteIds])).toEqual([['First', ['n1']], ['Second', ['n2']]]);
  });

  it('calls the only section "Notes" when there is no book structure', () => {
    const b = map(blk('a', 0, 0, {}, 'alpha'), blk('b', 0, 100, {}, 'beta'));
    const o = buildOutline({ blocks: b, connections: [], scopeIds: ['a', 'b'], canvasName: 'My Canvas' });
    expect(o.title).toBe('My Canvas');
    expect(o.sections.map((s) => s.title)).toEqual(['Notes']);
  });

  it('skips empty blocks', () => {
    const b = map(blk('a', 0, 0, {}, 'alpha'), blk('e', 0, 100, {}, '  '));
    const o = buildOutline({ blocks: b, connections: [], scopeIds: ['a', 'e'] });
    expect(o.order).toEqual(['a']);
  });
});
