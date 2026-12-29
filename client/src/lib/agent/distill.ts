import { classifyNote } from '@/lib/notes/heuristics';
import type { NoteKind } from '@/types';
import type { TemplateId } from '@/lib/templates/types';
import { getTemplate, resolveTemplateId } from '@/lib/templates';

/** Short claim used as the node title. */
export const TITLE_MAX_WORDS = 6;
/** Total words across the 1–3 body bullets (quotes are exempt and kept verbatim). */
export const BODY_MAX_WORDS = 25;
export const MAX_BULLETS = 3;
export const MAX_SPLIT = 4;
/** Below this, never split a single dictation into multiple nodes. */
export const MIN_SPLIT_WORDS = 18;
/** A segment shorter than this after a split cue is merged back (avoids fragments). */
export const MIN_SEGMENT_WORDS = 5;

export interface DistilledNote {
  title: string;
  bullets: string[];
  kind: NoteKind;
  /** True when the body is a verbatim quotation. */
  quote: boolean;
  /** The raw slice of dictation this node came from. */
  source: string;
}

export interface DistillOptions {
  templateId?: TemplateId | string | null;
}

const FILLER_RE = /\b(um+|uh+|uhm+|erm+|er+|ah+|ahh+|hmm+|huh+|you know|y'?know|i mean|so basically|basically|sort of|kind of|kinda|yeah+|yep|right\?|anyway|literally|actually|i guess|i suppose|to be honest|honestly|like\,)\b/gi;
const HEDGE_RE = /\b(a little bit|a bit|kind of like|sort of like|you see|if (?:that|you) makes sense|or something|and stuff|and so on|etc\.?)\b/gi;
const INTRO_RE = /^\s*(so |well |okay |ok |alright |right |listen |look |i was (?:just )?thinking(?: about)? |i think (?:that )?|what i(?:'m| am) trying to say is |the (?:point|idea) is (?:that )?)+/i;

/** Explicit multi-idea cues (speaker marked a new thought). */
const SPLIT_RE = /(?:^|[.!?]\s+)(?:(?:and )?(?:also|another (?:thing|idea|point|finding)|second(?:ly)?|third(?:ly)?|plus|meanwhile|on the other hand|separately|next(?:ly)?|and then (?:there'?s|there is|we|I)|first(?:ly)?|finally)\b)/gi;

/** Numbered / bulleted list items that often mean separate notes (newlines or after : / .). */
const LIST_SPLIT_RE = /(?:^|\n|(?<=[.!?:;]\s))\s*(?:\d+[.)]\s+|[-*•]\s+)(?=\S)/g;

/** Research: pull scope / future work into dedicated segments when cued. */
const SCOPE_CUE_RE = /(?:^|[.!?]\s+)(?:(?:the |our |my )?(?:research )?scope(?:\s*[:\-–—]|\b)|focus(?:es|ed)? on\b|we (?:only )?look(?:ed|ing)? at\b|inclusion\b|exclusion\b|bounded by\b|this (?:paper|study|review) (?:covers|examines|focuses)\b)/i;
const FUTURE_CUE_RE = /(?:^|[.!?]\s+)(?:future(?:\s+work)?\s*[:\-–—]|future work\b|further research\b|next steps?\s*[:\-–—]?|still need(?:s|ed)? to\b|open questions?\b|remains? to be\b|we (?:should|plan to|will) (?:next|later|further)\b|to (?:be )?explored\b)/i;

export function wordCount(s: string): number {
  return s.trim().split(/\s+/).filter(Boolean).length;
}

export function limitWords(s: string, n: number): string {
  const words = s.trim().split(/\s+/).filter(Boolean);
  return words.slice(0, n).join(' ');
}

export function bodyWordCount(content: string): number {
  return wordCount(content.replace(/^[-*•]\s+/gm, '').replace(/^#+\s+/gm, ''));
}

/** Drop spoken fillers, hedges, and rambling lead-ins; collapse whitespace. */
export function stripFillers(text: string): string {
  let s = text.replace(FILLER_RE, ' ').replace(HEDGE_RE, ' ');
  s = s.replace(INTRO_RE, '');
  s = s.replace(/[ \t]+/g, ' ').replace(/ *\n+ */g, '\n').replace(/[ ]+,/g, ',').replace(/[ ]+\./g, '.');
  s = s.replace(/(?:^|\s),\s*/g, ' ').replace(/\(\s*\)/g, '');
  return s.replace(/\s+/g, ' ').trim().replace(/^[,:;.\-–—]+\s*/, '');
}

export interface QuotedSpan {
  quote: string;
  index: number;
  length: number;
}

/** Spans in quotation marks, or after an explicit "quote:" / "I quote" cue. */
export function extractQuotedSpans(text: string): QuotedSpan[] {
  const out: QuotedSpan[] = [];
  const marked = /[\u201C\u201D"«]([^\u201C\u201D"»]{3,})[\u201C\u201D"»]/g;
  for (const m of text.matchAll(marked)) {
    out.push({ quote: m[1]!.trim(), index: m.index ?? 0, length: m[0].length });
  }
  const cue = /(?:\b(?:quote|i quote|and i quote)\s*[:\-–—,]+\s*)(.+)/i.exec(text);
  if (cue && !out.some((q) => cue[1]!.includes(q.quote) || q.quote.includes(cue[1]!.trim()))) {
    const q = cue[1]!.trim().replace(/^["']|["']$/g, '');
    if (q.length >= 3) out.push({ quote: q, index: cue.index ?? 0, length: cue[0].length });
  }
  return out;
}

function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.trim())
    .filter((s) => s.length > 1);
}

function titleFrom(text: string): string {
  const cleaned = stripFillers(text)
    .replace(/^["“'‘]|["”'’]$/g, '')
    .replace(/^#+\s*/, '')
    .replace(/\s*[-–—]\s*[\w .]+$/, '');
  const first = sentences(cleaned)[0] ?? cleaned;
  const clipped = limitWords(first.replace(/[.:,;]+$/g, ''), TITLE_MAX_WORDS);
  return clipped || 'Note';
}

function toBullets(text: string, max = MAX_BULLETS): string[] {
  const parts = sentences(stripFillers(text)).filter(Boolean);
  const picked = (parts.length ? parts : [stripFillers(text)]).slice(0, max).map((s) => s.replace(/^[•\-*]\s*/, '').trim());
  return enforceBodyLimit(picked);
}

function enforceBodyLimit(bullets: string[]): string[] {
  const out: string[] = [];
  let used = 0;
  for (const b of bullets) {
    const left = BODY_MAX_WORDS - used;
    if (left <= 0) break;
    const clipped = limitWords(b, left);
    if (!clipped) continue;
    out.push(clipped);
    used += wordCount(clipped);
  }
  return out.length ? out : bullets.slice(0, 1).map((b) => limitWords(b, BODY_MAX_WORDS));
}

export function formatBullets(bullets: string[]): string {
  return bullets.map((b) => (b.startsWith('- ') ? b : `- ${b}`)).join('\n');
}

export function formatNoteContent(note: DistilledNote): string {
  if (note.quote && note.bullets.length === 1) {
    const q = note.bullets[0]!;
    return /^["“]/.test(q) ? q : `“${q.replace(/^["“]|["”]$/g, '')}”`;
  }
  return formatBullets(note.bullets);
}

/**
 * Validate a create_block-style payload against the distillation contract.
 * Quotes may exceed the 25-word body cap so the wording stays verbatim.
 */
export function validateDistilledNote(args: { title?: string; content: string; kind?: string }): { ok: true } | { ok: false; errors: string[] } {
  const errors: string[] = [];
  if (args.title && wordCount(args.title) > TITLE_MAX_WORDS) {
    errors.push(`title has ${wordCount(args.title)} words (max ${TITLE_MAX_WORDS})`);
  }
  const isQuote = args.kind === 'quote' || /["“]/.test(args.content) || /^\s*quote\s*:/i.test(args.content);
  const bullets = args.content.split('\n').map((l) => l.replace(/^[-*•]\s*/, '').trim()).filter(Boolean);
  if (!isQuote) {
    if (bullets.length > MAX_BULLETS) errors.push(`body has ${bullets.length} bullets (max ${MAX_BULLETS})`);
    const words = bodyWordCount(args.content);
    if (words > BODY_MAX_WORDS) errors.push(`body has ${words} words (max ${BODY_MAX_WORDS})`);
  }
  return errors.length ? { ok: false, errors } : { ok: true };
}

function packSentences(ss: string[], maxParts: number): string[] {
  if (ss.length <= maxParts) return ss.filter(Boolean);
  const target = Math.min(maxParts, Math.max(2, Math.ceil(ss.length / 2)));
  const size = Math.ceil(ss.length / target);
  const parts: string[] = [];
  for (let i = 0; i < ss.length; i += size) parts.push(ss.slice(i, i + size).join(' '));
  return parts.filter(Boolean).slice(0, MAX_SPLIT);
}

function splitByRegex(src: string, re: RegExp): string[] {
  const marked: string[] = [];
  let last = 0;
  const r = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  let m: RegExpExecArray | null;
  while ((m = r.exec(src))) {
    if (m.index > last) marked.push(src.slice(last, m.index).trim());
    last = m.index;
  }
  if (last > 0) marked.push(src.slice(last).trim());
  return marked.map((s) => s.trim()).filter((s) => wordCount(s) >= MIN_SEGMENT_WORDS);
}

/**
 * Peel research scope / future-work clauses into their own segments when cued,
 * keeping the remainder as the main finding/method text.
 */
export function extractResearchParts(text: string): { remainder: string; scope?: string; future?: string } {
  const cleaned = text.trim();
  if (!cleaned) return { remainder: '' };

  let remainder = cleaned;
  let scope: string | undefined;
  let future: string | undefined;

  const futureMatch = FUTURE_CUE_RE.exec(remainder);
  if (futureMatch && futureMatch.index !== undefined) {
    // Prefer the cue word itself (skip a leading ". " captured by the boundary).
    const cueAt = futureMatch.index + (futureMatch[0].match(/^[.!?]\s+/)?.[0].length ?? 0);
    future = remainder.slice(cueAt).trim();
    remainder = remainder.slice(0, futureMatch.index).trim();
  }
  const scopeMatch = SCOPE_CUE_RE.exec(remainder);
  if (scopeMatch && scopeMatch.index !== undefined) {
    const from = scopeMatch.index;
    const cueAt = from + (scopeMatch[0].match(/^[.!?]\s+/)?.[0].length ?? 0);
    const before = remainder.slice(0, from).trim();
    const scoped = remainder.slice(cueAt).trim();
    if (wordCount(before) >= MIN_SEGMENT_WORDS || (wordCount(scoped) >= MIN_SEGMENT_WORDS && from > 0)) {
      scope = scoped;
      remainder = before;
    }
  }

  // Leading "Scope:" / "Future:" labels
  const leadScope = /^\s*scope\s*[:\-–—]\s*(.+)$/i.exec(cleaned);
  if (leadScope && !scope) {
    scope = leadScope[1]!.trim();
    remainder = '';
  }
  const leadFuture = /^\s*(?:future(?:\s+work)?|next steps?)\s*[:\-–—]\s*(.+)$/i.exec(cleaned);
  if (leadFuture && !future) {
    future = leadFuture[1]!.trim();
    remainder = '';
  }

  return { remainder: remainder.trim(), scope, future };
}

function normalizeResearchSegment(label: 'Scope' | 'Future', raw: string): string {
  const trimmed = raw.replace(/^[.\s]+/, '').trim();
  if (label === 'Scope') {
    return /^\s*scope\b/i.test(trimmed) ? trimmed : `Scope: ${trimmed}`;
  }
  return /^(future|next)/i.test(trimmed) ? trimmed : `Future: ${trimmed}`;
}

/** Split a long multi-idea dictation into 2–4 raw segments; otherwise a single segment. */
export function splitDictation(text: string, opts: DistillOptions = {}): string[] {
  const templateId = resolveTemplateId(opts.templateId);
  const quotes = extractQuotedSpans(text);
  const cleaned = stripFillers(text);
  const totalWords = wordCount(cleaned);

  // Research: peel scope / future even on short notes — those cues are structural, not length-based.
  if (templateId === 'research') {
    const parts = extractResearchParts(text);
    if (parts.scope || parts.future) {
      const segs: string[] = [];
      if (parts.remainder.trim()) {
        const rem = parts.remainder.trim();
        if (wordCount(stripFillers(rem)) >= MIN_SPLIT_WORDS) {
          segs.push(...splitDictation(rem, { templateId: 'notes' }));
        } else {
          segs.push(rem);
        }
      }
      if (parts.scope) segs.push(normalizeResearchSegment('Scope', parts.scope));
      if (parts.future) segs.push(normalizeResearchSegment('Future', parts.future));
      if (segs.length >= 2) return segs.slice(0, MAX_SPLIT);
      if (segs.length === 1) return segs;
    }
  }

  // Short single thoughts stay one node — never fragment.
  if (totalWords < MIN_SPLIT_WORDS) return [text.trim()];

  // A quote plus surrounding commentary → quote segment and the rest.
  if (quotes.length === 1 && totalWords - wordCount(quotes[0]!.quote) >= 8) {
    const q = quotes[0]!;
    const before = text.slice(0, q.index).trim();
    const after = text.slice(q.index + q.length).trim();
    const rest = [before, after].filter((s) => wordCount(stripFillers(s)) >= MIN_SEGMENT_WORDS);
    return [`${text.slice(q.index, q.index + q.length)}`, ...rest].slice(0, MAX_SPLIT);
  }

  // Explicit list items (1. … 2. …) → one segment each when long enough overall.
  const listParts = splitByRegex(cleaned, LIST_SPLIT_RE);
  if (listParts.length >= 2) return packSentences(listParts, MAX_SPLIT);

  // Flat inline numbering without a preceding sentence boundary ("… 1. a 2. b 3. c").
  const nums = [...cleaned.matchAll(/\d+[.)]\s+\S/g)];
  if (nums.length >= 2 && totalWords >= MIN_SPLIT_WORDS) {
    const inline: string[] = [];
    let last = 0;
    const re = /\d+[.)]\s+/g;
    let m: RegExpExecArray | null;
    const starts: number[] = [];
    while ((m = re.exec(cleaned))) starts.push(m.index);
    if (starts.length >= 2) {
      // Drop a short preamble before the first number if present.
      for (let i = 0; i < starts.length; i++) {
        const from = starts[i]!;
        const to = starts[i + 1] ?? cleaned.length;
        const chunk = cleaned.slice(from, to).trim();
        if (wordCount(chunk) >= MIN_SEGMENT_WORDS) inline.push(chunk);
        last = to;
      }
      void last;
      if (inline.length >= 2) return packSentences(inline, MAX_SPLIT);
    }
  }

  // Speaker-marked new ideas ("also", "another thing", …).
  const cueParts = splitByRegex(cleaned, SPLIT_RE);
  if (cueParts.length >= 2) return packSentences(cueParts, MAX_SPLIT);

  // Semicolon-separated long clauses (only when clearly multi-idea).
  if (cleaned.includes(';') && totalWords >= 40) {
    const semi = cleaned.split(/\s*;\s*/).map((s) => s.trim()).filter((s) => wordCount(s) >= MIN_SEGMENT_WORDS);
    if (semi.length >= 2) return packSentences(semi, MAX_SPLIT);
  }

  // A long single-topic ramble stays one node.
  return [text.trim()];
}

function mapKindForTemplate(kind: NoteKind, templateId: TemplateId): NoteKind {
  const t = getTemplate(templateId);
  if (templateId === 'research') {
    if (kind === 'idea') return 'finding';
    if (kind === 'chapter' || kind === 'section') return 'topic';
    if (kind === 'book') return 'topic';
    if (kind === 'quote') return 'source';
    if (kind === 'takeaway') return 'future';
  }
  if (templateId === 'notes') {
    if (kind === 'chapter') return 'section';
    if (kind === 'book') return 'note';
    if (kind === 'idea') return 'note';
  }
  if (kind === 'chapter' || kind === 'book') return t.defaultLeafKind;
  return kind;
}

function distillOne(raw: string, templateId: TemplateId): DistilledNote {
  const cls = classifyNote(raw, { templateId });
  const quotes = extractQuotedSpans(raw);
  const isQuote = cls.kind === 'quote' || (quotes.length > 0 && wordCount(raw) - wordCount(quotes[0]!.quote) < 12);

  // Explicit research labels
  if (/^\s*scope\s*[:\-]/i.test(raw)) {
    return { title: titleFrom(raw.replace(/^\s*scope\s*[:\-–—]\s*/i, '')), bullets: toBullets(raw.replace(/^\s*scope\s*[:\-–—]\s*/i, '')), kind: 'scope', quote: false, source: raw };
  }
  if (/^\s*(?:future(?:\s+work)?|next steps?)\s*[:\-]/i.test(raw)) {
    return { title: titleFrom(raw.replace(/^\s*(?:future(?:\s+work)?|next steps?)\s*[:\-–—]\s*/i, '')), bullets: toBullets(raw.replace(/^\s*(?:future(?:\s+work)?|next steps?)\s*[:\-–—]\s*/i, '')), kind: 'future', quote: false, source: raw };
  }
  if (/^\s*source\s*[:\-]/i.test(raw) || /^\s*(?:paper|study)\s*[:\-]/i.test(raw)) {
    return { title: titleFrom(raw), bullets: toBullets(raw), kind: 'source', quote: false, source: raw };
  }
  if (/^\s*method\s*[:\-]/i.test(raw)) {
    return { title: titleFrom(raw), bullets: toBullets(raw), kind: 'method', quote: false, source: raw };
  }
  if (/^\s*finding\s*[:\-]/i.test(raw)) {
    return { title: titleFrom(raw), bullets: toBullets(raw), kind: 'finding', quote: false, source: raw };
  }

  if (isQuote && quotes[0]) {
    const q = quotes[0].quote;
    return {
      title: titleFrom(q),
      bullets: [q],
      kind: templateId === 'research' ? 'source' : 'quote',
      quote: true,
      source: raw,
    };
  }
  const cleaned = stripFillers(cls.body || raw);
  const kind = mapKindForTemplate(
    cls.kind === 'chapter' || cls.kind === 'book' || cls.kind === 'section' || cls.kind === 'topic'
      ? (cls.kind === 'chapter' || cls.kind === 'section' || cls.kind === 'topic' ? cls.kind : getTemplate(templateId).defaultLeafKind)
      : cls.kind,
    templateId,
  );
  // Section markers with empty body stay as section kinds
  if ((cls.kind === 'chapter' || cls.kind === 'section' || cls.kind === 'topic') && !cls.body) {
    return {
      title: titleFrom(raw),
      bullets: [],
      kind: mapKindForTemplate(cls.kind, templateId),
      quote: false,
      source: raw,
    };
  }
  return {
    title: titleFrom(cleaned),
    bullets: toBullets(cleaned),
    kind: kind === 'chapter' || kind === 'book' ? getTemplate(templateId).defaultLeafKind : kind,
    quote: false,
    source: raw,
  };
}

/** Distill one dictation into 1–4 short notes (title + 1–3 bullets). */
export function distillInput(raw: string, opts: DistillOptions = {}): DistilledNote[] {
  const text = raw.trim();
  if (!text) return [];
  const templateId = resolveTemplateId(opts.templateId);
  return splitDictation(text, { templateId }).map((seg) => {
    const d = distillOne(seg, templateId);
    d.source = text;
    return d;
  });
}

/** Append a new raw dictation onto a node's existing `source` field. */
export function mergeSource(existing: string | undefined, incoming: string | undefined): string | undefined {
  const a = existing?.trim();
  const b = incoming?.trim();
  if (!b) return a;
  if (!a) return b;
  if (a.includes(b)) return a;
  return `${a}\n\n——\n\n${b}`;
}
