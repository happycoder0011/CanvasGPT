import { classifyNote } from '@/lib/notes/heuristics';
import type { NoteKind } from '@/types';

/** Short claim used as the node title. */
export const TITLE_MAX_WORDS = 6;
/** Total words across the 1–3 body bullets (quotes are exempt and kept verbatim). */
export const BODY_MAX_WORDS = 25;
export const MAX_BULLETS = 3;
export const MAX_SPLIT = 4;

export interface DistilledNote {
  title: string;
  bullets: string[];
  kind: NoteKind;
  /** True when the body is a verbatim quotation. */
  quote: boolean;
  /** The raw slice of dictation this node came from. */
  source: string;
}

const FILLER_RE = /\b(um+|uh+|uhm+|erm+|er+|ah+|ahh+|hmm+|huh+|you know|y'?know|i mean|so basically|basically|sort of|kind of|kinda|yeah+|yep|right\?|anyway|literally|actually|i guess|i suppose|to be honest|honestly|like\,)\b/gi;
const HEDGE_RE = /\b(a little bit|a bit|kind of like|sort of like|you see|if (?:that|you) makes sense|or something|and stuff|and so on|etc\.?)\b/gi;
const INTRO_RE = /^\s*(so |well |okay |ok |alright |right |listen |look |i was (?:just )?thinking(?: about)? |i think (?:that )?|what i(?:'m| am) trying to say is |the (?:point|idea) is (?:that )?)+/i;
const SPLIT_RE = /(?:^|[.!?]\s+)(?:(?:and )?(?:also|another (?:thing|idea|point)|second(?:ly)?|third(?:ly)?|plus|meanwhile|on the other hand|separately|next(?:ly)?|and then (?:there'?s|there is|we|I))\b)/gi;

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
    const q = cue[1]!.trim().replace(/^[""']|[""']$/g, '');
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
    .replace(/\s*[-–—]\s*[\w .]+$/, ''); // drop " — speaker" from titles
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

/** Split a long multi-idea dictation into 2–4 raw segments; otherwise a single segment. */
export function splitDictation(text: string): string[] {
  const quotes = extractQuotedSpans(text);
  const cleaned = stripFillers(text);
  const ss = sentences(cleaned);

  // A quote plus surrounding commentary → quote segment and the rest.
  if (quotes.length === 1 && wordCount(cleaned) - wordCount(quotes[0]!.quote) >= 8) {
    const q = quotes[0]!;
    const before = text.slice(0, q.index).trim();
    const after = text.slice(q.index + q.length).trim();
    const rest = [before, after].filter((s) => wordCount(stripFillers(s)) >= 4);
    return [`${text.slice(q.index, q.index + q.length)}`, ...rest].slice(0, MAX_SPLIT);
  }

  const marked: string[] = [];
  let last = 0;
  const re = new RegExp(SPLIT_RE.source, 'gi');
  let m: RegExpExecArray | null;
  const src = cleaned;
  while ((m = re.exec(src))) {
    if (m.index > last) marked.push(src.slice(last, m.index).trim());
    last = m.index;
  }
  if (last > 0) marked.push(src.slice(last).trim());
  const parts = marked.map((s) => s.trim()).filter((s) => wordCount(s) >= 4);
  // Only split when the speaker marked a new idea ("also", "another thing", …).
  // A long single-topic ramble stays one node.
  if (parts.length >= 2) return packSentences(parts, MAX_SPLIT);
  return [text.trim()];
}

function distillOne(raw: string): DistilledNote {
  const cls = classifyNote(raw);
  const quotes = extractQuotedSpans(raw);
  const isQuote = cls.kind === 'quote' || (quotes.length > 0 && wordCount(raw) - wordCount(quotes[0]!.quote) < 12);
  if (isQuote && quotes[0]) {
    const q = quotes[0].quote;
    return {
      title: titleFrom(q),
      bullets: [q],
      kind: 'quote',
      quote: true,
      source: raw,
    };
  }
  const cleaned = stripFillers(cls.body || raw);
  return {
    title: titleFrom(cleaned),
    bullets: toBullets(cleaned),
    kind: cls.kind === 'chapter' || cls.kind === 'book' ? 'idea' : cls.kind,
    quote: false,
    source: raw,
  };
}

/** Distill one dictation into 1–4 short notes (title + 1–3 bullets). */
export function distillInput(raw: string): DistilledNote[] {
  const text = raw.trim();
  if (!text) return [];
  return splitDictation(text).map((seg) => {
    const d = distillOne(seg);
    d.source = text; // retain the full raw dictation on every resulting node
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
