import { beforeEach, describe, expect, it } from 'vitest';
import { useCanvasStore } from '@/stores/canvas.store';
import { createOfflineLLM } from './llm';
import { processInput } from './pipeline';
import {
  BODY_MAX_WORDS, TITLE_MAX_WORDS, bodyWordCount, distillInput, formatNoteContent,
  splitDictation, stripFillers, validateDistilledNote, wordCount,
} from './distill';
import type { LLMClient, ToolCall } from './types';

const S = () => useCanvasStore.getState();
const notes = () => Object.values(S().blocks).filter((b) => {
  const k = b.meta.kind;
  return k && k !== 'book' && k !== 'chapter' && k !== 'summary';
});

beforeEach(() => S().resetCanvas());

const RAMBLE = `
  So basically, umm, I was thinking about this idea from the book, you know, and I mean
  it really stuck with me, like, the way he talks about habits compounding over time?
  So basically if you get just one percent better every single day, um, that adds up
  in a huge way by the end of the year, you know, and people don't really notice it
  at first because it's so small and I guess that's why they give up, but actually
  the point is that consistency beats these big dramatic gestures that you can't
  sustain, and, uh, you fall to the level of your systems rather than rising to
  the level of your goals, which I thought was such a good way of putting it, anyway.
`.replace(/\s+/g, ' ').trim();

const MULTI = `
  Okay so the first thing is identity-based habits, right, you start with who you
  want to become not just what you want to achieve, um, every action is a vote
  for that person. Also, another thing he talks about is the habit loop, you know,
  cue, craving, response, and reward, and I mean that's the four stages you have
  to work with. And then there's the environment piece, basically you want to make
  the good habit obvious and the bad one invisible, like leave the guitar in the
  middle of the room and hide the remote, so you're not relying on motivation.
`.replace(/\s+/g, ' ').trim();

const QUOTE_RAMBLE = `
  So umm he has this really famous line, I quote: "You do not rise to the level of
  your goals. You fall to the level of your systems." and I was like yes, that's
  exactly it, you know.
`.replace(/\s+/g, ' ').trim();

const ORIGINAL = 'Habits are the compound interest of self-improvement';
const RESTATEMENT = `
  Yeah so basically going back to that compound interest idea, um, I think what
  he means is that small habits, you know, they add up the same way compound
  interest does, a little bit every day until the result is remarkable, I mean
  that's the self-improvement angle he was talking about.
`.replace(/\s+/g, ' ').trim();

describe('stripFillers and validateDistilledNote', () => {
  it('drops spoken fillers and hedges', () => {
    const out = stripFillers('So basically, umm, habits compound, you know, over time, I mean.');
    expect(out.toLowerCase()).not.toMatch(/\b(umm|you know|i mean|so basically)\b/);
    expect(out.toLowerCase()).toMatch(/habits compound/);
  });

  it('accepts a short title and tight bullets, and rejects a ramble', () => {
    expect(validateDistilledNote({
      title: 'Habits compound daily',
      content: '- One percent better adds up\n- Consistency beats intensity',
    })).toEqual({ ok: true });
    const bad = validateDistilledNote({ title: 'This title has more than six whole words in it', content: RAMBLE });
    expect(bad.ok).toBe(false);
  });

  it('lets a verbatim quote exceed the body word cap', () => {
    const q = '"You do not rise to the level of your goals. You fall to the level of your systems."';
    expect(validateDistilledNote({ title: 'Systems beat goals', content: q, kind: 'quote' })).toEqual({ ok: true });
  });
});

describe('offline distillation fixtures', () => {
  const llm = () => createOfflineLLM();

  it('condenses a ~150-word ramble to a short title and tight bullets, and keeps the source', async () => {
    expect(wordCount(RAMBLE)).toBeGreaterThan(120);
    await processInput('Book: Atomic Habits by James Clear', { llm: llm() });
    await processInput('Chapter 1', { llm: llm() });
    await processInput(RAMBLE, { llm: llm() });
    const n = notes();
    expect(n.length).toBeGreaterThanOrEqual(1);
    const b = n[0]!;
    expect(wordCount(String(b.meta.title ?? ''))).toBeLessThanOrEqual(TITLE_MAX_WORDS);
    expect(bodyWordCount(b.content)).toBeLessThanOrEqual(BODY_MAX_WORDS);
    expect(b.source).toBe(RAMBLE);
    expect(b.content.toLowerCase()).not.toMatch(/\b(umm|so basically|you know)\b/);
  });

  it('splits a multi-idea ramble into 2–4 linked nodes', async () => {
    await processInput('Book: Atomic Habits', { llm: llm() });
    await processInput('Chapter 2', { llm: llm() });
    const segs = splitDictation(MULTI);
    expect(segs.length).toBeGreaterThanOrEqual(2);
    expect(segs.length).toBeLessThanOrEqual(4);
    await processInput(MULTI, { llm: llm() });
    const n = notes();
    expect(n.length).toBeGreaterThanOrEqual(2);
    expect(n.length).toBeLessThanOrEqual(4);
    n.forEach((b) => {
      expect(wordCount(String(b.meta.title ?? ''))).toBeLessThanOrEqual(TITLE_MAX_WORDS);
      expect(bodyWordCount(b.content)).toBeLessThanOrEqual(BODY_MAX_WORDS);
      expect(b.source && b.source.length).toBeGreaterThan(10);
    });
    const noteIds = new Set(n.map((b) => b.id));
    const links = S().connections.filter((c) => noteIds.has(c.sourceId) && noteIds.has(c.targetId));
    expect(links.length).toBeGreaterThanOrEqual(n.length - 1);
  });

  it('keeps a quoted line verbatim even when the dictation is padded with filler', async () => {
    await processInput('Book: Atomic Habits', { llm: llm() });
    await processInput('Chapter 1', { llm: llm() });
    await processInput(QUOTE_RAMBLE, { llm: llm() });
    const q = notes().find((b) => b.meta.kind === 'quote') ?? notes()[0]!;
    expect(q.content).toMatch(/You do not rise to the level of your goals/);
    expect(q.content).toMatch(/You fall to the level of your systems/);
    expect(q.source).toBe(QUOTE_RAMBLE);
  });

  it('merges a restatement into the existing node instead of adding a new one', async () => {
    await processInput('Book: Atomic Habits', { llm: llm() });
    await processInput('Chapter 1', { llm: llm() });
    await processInput(ORIGINAL, { llm: llm() });
    const before = notes().length;
    const id = notes()[0]!.id;
    await processInput(RESTATEMENT, { llm: llm() });
    expect(notes().length).toBe(before);
    const b = S().blocks[id]!;
    expect(bodyWordCount(b.content)).toBeLessThanOrEqual(BODY_MAX_WORDS * 2); // original + one appended bullet
    expect(b.source).toMatch(/compound interest/);
    expect(b.source).toContain(RESTATEMENT);
  });
});

describe('Grok path (mocked tool calls)', () => {
  it('validates a distilled model payload and writes a short node with source retained', async () => {
    const title = 'Habits compound daily';
    const content = '- Tiny gains add up over a year\n- Consistency beats big unsustainable gestures';
    expect(validateDistilledNote({ title, content, kind: 'idea' })).toEqual({ ok: true });
    const tc = (name: string, args: object): ToolCall => ({
      id: 'g1', type: 'function', function: { name, arguments: JSON.stringify(args) },
    });
    let rounds = 0;
    const llm: LLMClient = async () => {
      rounds++;
      if (rounds === 1) {
        return {
          content: null,
          tool_calls: [tc('create_block', { kind: 'idea', title, content, source: RAMBLE })],
        };
      }
      return { content: 'done' };
    };
    await processInput('Book: Atomic Habits', { llm: createOfflineLLM() });
    await processInput('Chapter 1', { llm: createOfflineLLM() });
    await processInput(RAMBLE, { llm });
    const b = notes()[0]!;
    expect(b.meta.title).toBe(title);
    expect(b.content).toBe(content);
    expect(wordCount(String(b.meta.title))).toBeLessThanOrEqual(TITLE_MAX_WORDS);
    expect(bodyWordCount(b.content)).toBeLessThanOrEqual(BODY_MAX_WORDS);
    expect(b.source).toBe(RAMBLE);
    const parent = S().connections.find((c) => c.targetId === b.id);
    expect(parent).toBeTruthy();
    expect(S().blocks[parent!.sourceId]!.meta.kind).toMatch(/chapter|book/);
  });

  it('rejects a verbose mocked payload that violates the contract', () => {
    const verbose = validateDistilledNote({ title: RAMBLE.slice(0, 80), content: RAMBLE, kind: 'idea' });
    expect(verbose.ok).toBe(false);
  });
});

describe('distillInput helpers', () => {
  it('turns a short clean sentence into one note without inventing extra ideas', () => {
    const [n] = distillInput('Habits are the compound interest of self-improvement');
    expect(n).toBeTruthy();
    expect(wordCount(n!.title)).toBeLessThanOrEqual(TITLE_MAX_WORDS);
    expect(formatNoteContent(n!).toLowerCase()).toMatch(/compound interest/);
  });
});
