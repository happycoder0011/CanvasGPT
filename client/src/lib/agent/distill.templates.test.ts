import { beforeEach, describe, expect, it } from 'vitest';
import { useCanvasStore } from '@/stores/canvas.store';
import { createOfflineLLM } from './llm';
import { processInput } from './pipeline';
import {
  BODY_MAX_WORDS, TITLE_MAX_WORDS, bodyWordCount, distillInput, extractResearchParts,
  splitDictation, wordCount,
} from './distill';

const S = () => useCanvasStore.getState();
const llm = () => createOfflineLLM();

function byKind(kind: string) {
  return Object.values(S().blocks).filter((b) => b.meta.kind === kind && b.id !== S().book.rootId);
}

beforeEach(() => S().resetCanvas());

describe('splitDictation — one idea vs many', () => {
  it('keeps a short coherent thought as a single segment', () => {
    const text = 'Habits compound when the environment makes the cue obvious.';
    expect(splitDictation(text)).toEqual([text]);
    expect(distillInput(text)).toHaveLength(1);
  });

  it('does not fragment a long single-topic ramble without split cues', () => {
    const ramble = `
      The main idea is that identity drives behaviour over time because every
      small action is a vote for the type of person you want to become and that
      is why systems matter more than goals when motivation fades and the day
      gets hard which is something most people underestimate until they try it.
    `.replace(/\s+/g, ' ').trim();
    expect(wordCount(ramble)).toBeGreaterThan(40);
    expect(splitDictation(ramble)).toHaveLength(1);
  });

  it('splits on explicit multi-idea cues into 2–4 segments', () => {
    const multi = `
      First, make the habit obvious by redesigning the environment.
      Also, another thing is to make it attractive with a motivation ritual.
      And then there's the part about making it easy and satisfying so it sticks.
    `.replace(/\s+/g, ' ').trim();
    const segs = splitDictation(multi);
    expect(segs.length).toBeGreaterThanOrEqual(2);
    expect(segs.length).toBeLessThanOrEqual(4);
  });

  it('splits numbered list items into separate segments', () => {
    const list = `
      Key points from the lecture:
      1. Sleep debt accumulates faster than people notice
      2. Caffeine only masks fatigue temporarily
      3. Consistent wake times beat weekend catch-up sleep
    `.replace(/\s+/g, ' ').trim();
    const segs = splitDictation(list);
    expect(segs.length).toBeGreaterThanOrEqual(2);
  });
});

describe('Book template — offline block creation', () => {
  beforeEach(() => {
    S().setTemplate('book');
  });

  it('creates chapter sections and idea leaves under the current chapter', async () => {
    await processInput('Book: Atomic Habits by James Clear', { llm: llm() });
    await processInput('Chapter 1: Fundamentals', { llm: llm() });
    await processInput('Habits are the compound interest of self-improvement', { llm: llm() });

    expect(S().book.templateId).toBe('book');
    const root = S().blocks[S().book.rootId!]!;
    expect(root.meta.kind).toBe('book');
    const chapters = byKind('chapter');
    expect(chapters.length).toBe(1);
    const ideas = byKind('idea');
    expect(ideas.length).toBeGreaterThanOrEqual(1);
    expect(wordCount(String(ideas[0]!.meta.title ?? ''))).toBeLessThanOrEqual(TITLE_MAX_WORDS);
    expect(bodyWordCount(ideas[0]!.content)).toBeLessThanOrEqual(BODY_MAX_WORDS);
  });

  it('keeps a quote verbatim as kind=quote', async () => {
    await processInput('Book: Atomic Habits', { llm: llm() });
    await processInput('Chapter 1', { llm: llm() });
    await processInput('Quote: "You fall to the level of your systems."', { llm: llm() });
    const quotes = byKind('quote');
    expect(quotes.length).toBe(1);
    expect(quotes[0]!.content).toMatch(/fall to the level of your systems/i);
  });

  it('appends a restatement instead of creating a duplicate idea', async () => {
    await processInput('Book: Atomic Habits', { llm: llm() });
    await processInput('Chapter 1', { llm: llm() });
    const original = 'Habits are the compound interest of self-improvement';
    await processInput(original, { llm: llm() });
    const before = byKind('idea').length;
    const id = byKind('idea')[0]!.id;
    const restatement = `
      Yeah so basically going back to that compound interest idea, um, I think what
      he means is that small habits, you know, they add up the same way compound
      interest does, a little bit every day until the result is remarkable, I mean
      that's the self-improvement angle he was talking about.
    `.replace(/\s+/g, ' ').trim();
    await processInput(restatement, { llm: llm() });
    expect(byKind('idea').length).toBe(before);
    expect(S().blocks[id]!.source).toMatch(/compound interest/i);
  });
});

describe('Research template — scope, future, and hierarchy', () => {
  beforeEach(() => {
    S().setTemplate('research');
  });

  it('extractResearchParts peels scope and future work from findings', () => {
    const text = `
      We found a modest effect size across the cohort.
      The research scope focuses on longitudinal studies from 2018 to 2024.
      Future work should replicate this in a clinical sample.
    `.replace(/\s+/g, ' ').trim();
    const parts = extractResearchParts(text);
    expect(parts.remainder.toLowerCase()).toMatch(/modest effect/);
    expect(parts.scope).toBeTruthy();
    expect(parts.scope!.toLowerCase()).toMatch(/scope|longitudinal|2018/);
    expect(parts.future).toBeTruthy();
    expect(parts.future!.toLowerCase()).toMatch(/future|replicate|clinical/);
  });

  it('splitDictation yields separate scope and future segments', () => {
    const text = `
      Finding: adherence improved after the nudge.
      Scope: we only look at adults aged 18–45 in urban clinics.
      Future work: still need to test rural populations and longer follow-up.
    `.replace(/\s+/g, ' ').trim();
    const segs = splitDictation(text, { templateId: 'research' });
    expect(segs.length).toBeGreaterThanOrEqual(2);
    const joined = segs.join('\n').toLowerCase();
    expect(joined).toMatch(/scope/);
    expect(joined).toMatch(/future/);
  });

  it('distillInput maps research parts to scope / finding / future kinds', () => {
    const text = `
      Finding: the intervention raised retention by twelve percent.
      Scope: focus on first-year undergraduates in STEM.
      Future: open questions remain about transfer to workplace learning.
    `.replace(/\s+/g, ' ').trim();
    const notes = distillInput(text, { templateId: 'research' });
    const kinds = notes.map((n) => n.kind);
    expect(kinds).toContain('scope');
    expect(kinds).toContain('future');
    expect(kinds.some((k) => k === 'finding' || k === 'idea')).toBe(true);
  });

  it('offline pipeline creates topic sections and scope/future nodes', async () => {
    await processInput('Topic: Habit formation in clinics', { llm: llm() });
    expect(S().book.currentChapterId).toBeTruthy();
    const section = S().blocks[S().book.currentChapterId!]!;
    expect(section.meta.kind).toBe('topic');
    expect(S().book.rootId).toBeTruthy();
    expect(S().book.rootId).not.toBe(section.id);

    await processInput(
      'Finding: SMS reminders improved adherence. Scope: we only look at adult outpatients. Future work: replicate in adolescents.',
      { llm: llm() },
    );
    expect(byKind('scope').length).toBeGreaterThanOrEqual(1);
    expect(byKind('future').length).toBeGreaterThanOrEqual(1);
    const findings = byKind('finding');
    expect(findings.length + byKind('source').length).toBeGreaterThanOrEqual(1);
  });

  it('classifies labeled Source / Method / Finding notes', async () => {
    await processInput('Topic: Sleep and memory', { llm: llm() });
    await processInput('Source: Walker et al. 2017 — sample size 200', { llm: llm() });
    await processInput('Method: randomized crossover with polysomnography', { llm: llm() });
    await processInput('Finding: slow-wave sleep predicted next-day recall', { llm: llm() });
    expect(byKind('source').length).toBe(1);
    expect(byKind('method').length).toBe(1);
    expect(byKind('finding').length).toBe(1);
  });
});

describe('Notes template — flexible sections', () => {
  beforeEach(() => {
    S().setTemplate('notes');
  });

  it('creates Section markers and leaf notes without promoting every note to root', async () => {
    await processInput('Section: Inbox', { llm: llm() });
    const section = S().blocks[S().book.currentChapterId!]!;
    expect(section.meta.kind).toBe('section');
    expect(S().book.rootId).toBeTruthy();
    expect(S().book.rootId).not.toBe(section.id);

    await processInput('A short note about the weekly planning ritual', { llm: llm() });
    const notes = byKind('note');
    expect(notes.length).toBeGreaterThanOrEqual(1);
    // Root stays distinct from leaf notes
    expect(notes.every((n) => n.id !== S().book.rootId)).toBe(true);
  });

  it('keeps a single coherent note unsplit', async () => {
    await processInput('Section: Ideas', { llm: llm() });
    const text = 'Ship the smaller version first and learn from real usage before expanding scope.';
    expect(distillInput(text, { templateId: 'notes' })).toHaveLength(1);
    await processInput(text, { llm: llm() });
    expect(byKind('note').length).toBe(1);
  });

  it('splits multi-idea notes under the current section', async () => {
    await processInput('Section: Planning', { llm: llm() });
    const multi = `
      First, block two hours for deep work every morning.
      Also, another thing is to batch messages after lunch so focus stays intact.
    `.replace(/\s+/g, ' ').trim();
    const segs = splitDictation(multi, { templateId: 'notes' });
    expect(segs.length).toBeGreaterThanOrEqual(2);
    await processInput(multi, { llm: llm() });
    expect(byKind('note').length).toBeGreaterThanOrEqual(2);
  });
});

describe('Hierarchy consistency across templates', () => {
  it('Book: root → chapter → leaf', async () => {
    S().setTemplate('book');
    await processInput('Book: Demo', { llm: llm() });
    await processInput('Ch 2', { llm: llm() });
    await processInput('An idea about pacing', { llm: llm() });
    const root = S().book.rootId!;
    const ch = S().book.currentChapterId!;
    const leaf = byKind('idea')[0]!;
    const edges = S().connections;
    expect(edges.some((c) => c.sourceId === root && c.targetId === ch && c.relation === 'contains')).toBe(true);
    expect(edges.some((c) => c.sourceId === ch && c.targetId === leaf.id)).toBe(true);
  });

  it('Research: root → topic → leaf', async () => {
    S().setTemplate('research');
    await processInput('Topic: Attention', { llm: llm() });
    await processInput('Finding: dual-task cost rose under noise', { llm: llm() });
    const root = S().book.rootId!;
    const topic = S().book.currentChapterId!;
    expect(root).not.toBe(topic);
    const leaf = byKind('finding')[0]!;
    expect(S().connections.some((c) => c.sourceId === root && c.targetId === topic)).toBe(true);
    expect(S().connections.some((c) => c.sourceId === topic && c.targetId === leaf.id)).toBe(true);
  });

  it('Notes: root → section → leaf', async () => {
    S().setTemplate('notes');
    await processInput('Section: Today', { llm: llm() });
    await processInput('Call Alex about the draft', { llm: llm() });
    const root = S().book.rootId!;
    const sec = S().book.currentChapterId!;
    const leaf = byKind('note')[0]!;
    expect(S().connections.some((c) => c.sourceId === root && c.targetId === sec)).toBe(true);
    expect(S().connections.some((c) => c.sourceId === sec && c.targetId === leaf.id)).toBe(true);
  });
});
