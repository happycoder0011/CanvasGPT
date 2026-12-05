import { describe, expect, it } from 'vitest';
import { classifyNote, deriveTitle, parseChapterMarker } from './heuristics';
import { similarity, findDuplicate, crossLinkCandidates } from './merge';
import type { Block } from '@/types';

const blk = (id: string, content: string, meta: Record<string, unknown>): Block => ({
  id, type: 'text', position: { x: 0, y: 0 }, size: { width: 200, height: 100 }, content, meta, createdAt: 0, updatedAt: 0,
});

describe('heuristics', () => {
  it('parses chapter markers in several forms', () => {
    expect(parseChapterMarker('Chapter 3')!.marker.key).toBe('3');
    expect(parseChapterMarker('ch. three: The lie')!.rest).toBe('The lie');
    expect(parseChapterMarker('Part II')!.marker.key).toBe('part-2');
    expect(parseChapterMarker('Prologue')!.marker.key).toBe('prologue');
    expect(parseChapterMarker('Changing habits is hard')).toBeNull();
  });
  it('classifies by explicit cues', () => {
    expect(classifyNote('"To be or not to be"').kind).toBe('quote');
    expect(classifyNote('Why do we procrastinate?').kind).toBe('question');
    expect(classifyNote('I think this is overstated').kind).toBe('reflection');
    expect(classifyNote('Takeaway: prepare the gym bag the night before').kind).toBe('takeaway');
    expect(classifyNote('e.g. the British cycling team').kind).toBe('example');
  });
  it('derives short titles', () => {
    expect(deriveTitle('Takeaway: do one thing. Then more.')).toBe('do one thing.');
    expect(deriveTitle('x'.repeat(100)).length).toBeLessThanOrEqual(60);
    expect(deriveTitle('e.g. British Cycling improved every tiny thing')).toBe('British Cycling improved every tiny thing');
  });
});

describe('merge', () => {
  it('scores similar texts high and unrelated low', () => {
    expect(similarity('habits compound over time', 'habits compounding over time')).toBeGreaterThan(0.6);
    expect(similarity('habits compound', 'the french revolution')).toBe(0);
  });
  it('finds same-kind duplicates only', () => {
    const blocks = { a: blk('a', 'Habits compound over time', { kind: 'idea' }) };
    expect(findDuplicate('habits compound over time', 'idea', blocks)?.id).toBe('a');
    expect(findDuplicate('habits compound over time', 'question', blocks)).toBeNull();
  });
  it('suggests cross-chapter links but not same-chapter ones', () => {
    const blocks = {
      a: blk('a', 'Environment design shapes habits', { kind: 'idea', chapterId: 'c1' }),
      b: blk('b', 'Design the environment so cues are obvious and habits form', { kind: 'idea', chapterId: 'c2' }),
      c: blk('c', 'Environment shapes habits strongly', { kind: 'idea', chapterId: 'c1' }),
    };
    const ids = crossLinkCandidates('a', blocks, []).map((m) => m.id);
    expect(ids).toContain('b');
    expect(ids).not.toContain('c');
  });
});
