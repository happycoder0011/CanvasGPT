import type { NoteKind } from '@/types';

export interface ChapterMarker {
  /** Normalised key, e.g. "3", "part-ii", "prologue". Used to find an existing chapter. */
  key: string;
  label: string;
  title?: string;
}

export interface Classification {
  kind: NoteKind;
  confidence: number;
  chapter?: ChapterMarker;
  /** Note text with the chapter marker stripped. */
  body: string;
}

const ROMAN = /^(?=[mdclxvi])m*(c[md]|d?c{0,3})(x[cl]|l?x{0,3})(i[xv]|v?i{0,3})$/i;

/**
 * Matches "ch 3", "ch. 3:", "chapter 3 - Title", "Chapter Three", "part II", "prologue".
 * Only at the start of a note, so "in chapter 3 he says…" is not a marker.
 */
const MARKER_RE = /^\s*(?:(ch(?:apter)?|part|section|book)\.?\s*([0-9]+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b|(prologue|epilogue|introduction|intro|conclusion|preface|afterword))\s*[:.\-–—]?\s*/i;

const WORD_NUM: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

function romanToInt(s: string): number {
  const map: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  let total = 0;
  const lower = s.toLowerCase();
  for (let i = 0; i < lower.length; i++) {
    const cur = map[lower[i]!]!;
    const next = map[lower[i + 1] ?? ''] ?? 0;
    total += cur < next ? -cur : cur;
  }
  return total;
}

export function parseChapterMarker(text: string): { marker: ChapterMarker; rest: string } | null {
  const m = MARKER_RE.exec(text);
  if (!m) return null;
  const rest = text.slice(m[0].length).trim();
  if (m[3]) {
    const key = m[3].toLowerCase() === 'intro' ? 'introduction' : m[3].toLowerCase();
    return { marker: { key, label: key[0]!.toUpperCase() + key.slice(1) }, rest };
  }
  const unit = m[1]!.toLowerCase();
  const raw = m[2]!.toLowerCase();
  let n: number | null = null;
  if (/^\d+$/.test(raw)) n = parseInt(raw, 10);
  else if (WORD_NUM[raw]) n = WORD_NUM[raw]!;
  else if (ROMAN.test(raw)) n = romanToInt(raw);
  if (n === null) return null;
  const isPart = unit === 'part' || unit === 'book';
  const key = isPart ? `part-${n}` : String(n);
  const label = isPart ? `Part ${n}` : `Ch ${n}`;
  return { marker: { key, label }, rest };
}

const RULES: { kind: NoteKind; test: RegExp; confidence: number }[] = [
  { kind: 'quote', test: /^\s*["“'‘«]|["”’»]\s*(?:[-–—]\s*[\w .]+)?\s*$|^\s*quote\s*[:\-]/i, confidence: 0.9 },
  { kind: 'takeaway', test: /^\s*(takeaway|lesson|action( item)?|todo|to-do|apply|remember to|next step)s?\b\s*[:\-]?/i, confidence: 0.85 },
  { kind: 'question', test: /\?\s*$|^\s*(q:|question\s*[:\-]|why |how |what if |what |does |is it )/i, confidence: 0.75 },
  { kind: 'reflection', test: /^\s*(i think|i feel|i believe|i wonder|i disagree|i agree|in my (view|opinion|experience)|for me|personally|my (take|thought|reflection|opinion)|reminds me)\b/i, confidence: 0.8 },
  { kind: 'definition', test: /^\s*(def(inition)?\s*[:\-])|^[\w' -]{2,40}\s*(:|=|—|–| is defined as | means | refers to )\s*\S/i, confidence: 0.6 },
  { kind: 'example', test: /^\s*(e\.g\.|eg\b|example\s*[:\-]|for example|for instance|like when|case study|story\s*[:\-])/i, confidence: 0.8 },
  { kind: 'event', test: /^\s*(event|plot|scene|then |after |when |in \d{3,4}\b|on \w+day\b)|\b(dies|died|meets|met|marries|married|fights|escapes|arrives|leaves|discovers|betrays|happened)\b/i, confidence: 0.55 },
  { kind: 'person', test: /^\s*(character|person|who\s*[:\-])|^[A-Z][a-z]+(?: [A-Z][a-z]+){0,2}\s*(?:[:\-–—]|is|was)\s+(?:a|an|the|my)\b/, confidence: 0.6 },
];

/** Cheap first-pass classifier. The LLM sees this as a hint and may override it. */
export function classifyNote(text: string): Classification {
  const marker = parseChapterMarker(text);
  const body = marker ? marker.rest : text.trim();
  if (marker && !body) return { kind: 'chapter', confidence: 0.95, chapter: marker.marker, body: '' };
  for (const rule of RULES) {
    if (rule.test.test(body)) {
      return { kind: rule.kind, confidence: rule.confidence, chapter: marker?.marker, body };
    }
  }
  return { kind: 'idea', confidence: 0.4, chapter: marker?.marker, body };
}

/** Title for an atomic node: first sentence/clause, trimmed to ~60 chars. */
export function deriveTitle(text: string, max = 60): string {
  const clean = text.replace(/^\s*(takeaway|lesson|action|todo|q|question|def(inition)?|example|e\.g\.|quote)\s*[:\-]\s*/i, '')
    .replace(/^\s*(e\.g\.|eg|i\.e\.|for example|for instance),?\s+/i, '')
    .replace(/^["“'‘«]+|["”’»]+$/g, '').trim();
  const first = clean.split(/(?<=[.!?])\s|\n|[:;—–]\s/)[0] ?? clean;
  const t = first.trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}
