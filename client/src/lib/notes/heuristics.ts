import type { NoteKind } from '@/types';
import { getTemplate, resolveTemplateId, type TemplateId } from '@/lib/templates';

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

export interface ClassifyOptions {
  templateId?: TemplateId | string | null;
}

const ROMAN = /^(?=[mdclxvi])m*(c[md]|d?c{0,3})(x[cl]|l?x{0,3})(i[xv]|v?i{0,3})$/i;

/**
 * Matches "ch 3", "topic: Foo", "section 2 - Title", "prologue", etc.
 * Only at the start of a note.
 */
const MARKER_RE = /^\s*(?:(ch(?:apter)?|part|section|sec|book|topic|theme|area|group)\.?\s*([0-9]+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b|(prologue|epilogue|introduction|intro|conclusion|preface|afterword))\s*[:.\-–—]?\s*/i;

/** Label-style section openers: "Topic: …", "Section: …" */
const LABEL_SECTION_RE = /^\s*(topic|section|theme|area|chapter|part)\s*[:\-–—]\s*(.+)$/i;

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

export function parseChapterMarker(text: string, templateId?: TemplateId | string | null): { marker: ChapterMarker; rest: string } | null {
  const t = getTemplate(templateId);
  const labelSec = LABEL_SECTION_RE.exec(text);
  if (labelSec) {
    const unit = labelSec[1]!.toLowerCase();
    if (t.sectionUnits.some((u) => unit.startsWith(u) || u.startsWith(unit))) {
      const title = labelSec[2]!.trim();
      const key = title.toLowerCase().replace(/\s+/g, '-').slice(0, 40) || unit;
      return { marker: { key, label: title || t.labels.section, title }, rest: '' };
    }
  }

  const m = MARKER_RE.exec(text);
  if (!m) return null;
  const rest = text.slice(m[0].length).trim();
  if (m[3]) {
    const key = m[3].toLowerCase() === 'intro' ? 'introduction' : m[3].toLowerCase();
    return { marker: { key, label: key[0]!.toUpperCase() + key.slice(1) }, rest };
  }
  const unit = m[1]!.toLowerCase();
  if (!t.sectionUnits.some((u) => unit.startsWith(u) || u.startsWith(unit))) {
    // Still allow classic chapter markers on any template for grandfathered habits.
    if (!/^(ch|chapter|part|section|sec|book)$/.test(unit)) return null;
  }
  const raw = m[2]!.toLowerCase();
  let n: number | null = null;
  if (/^\d+$/.test(raw)) n = parseInt(raw, 10);
  else if (WORD_NUM[raw]) n = WORD_NUM[raw]!;
  else if (ROMAN.test(raw)) n = romanToInt(raw);
  if (n === null) return null;
  const isPart = unit === 'part' || unit === 'book';
  const key = isPart ? `part-${n}` : String(n);
  const label = isPart ? `Part ${n}` : `${t.labels.section} ${n}`;
  return { marker: { key, label }, rest };
}

const BOOK_RULES: { kind: NoteKind; test: RegExp; confidence: number }[] = [
  { kind: 'quote', test: /^\s*["“'‘«]|["”’»]\s*(?:[-–—]\s*[\w .]+)?\s*$|^\s*quote\s*[:\-]/i, confidence: 0.9 },
  { kind: 'takeaway', test: /^\s*(takeaway|lesson|action( item)?|todo|to-do|apply|remember to|next step)s?\b\s*[:\-]?/i, confidence: 0.85 },
  { kind: 'question', test: /\?\s*$|^\s*(q:|question\s*[:\-]|why |how |what if |what |does |is it )/i, confidence: 0.75 },
  { kind: 'reflection', test: /^\s*(i think|i feel|i believe|i wonder|i disagree|i agree|in my (view|opinion|experience)|for me|personally|my (take|thought|reflection|opinion)|reminds me)\b/i, confidence: 0.8 },
  { kind: 'definition', test: /^\s*(def(inition)?\s*[:\-])|^[\w' -]{2,40}\s*(:|=|—|–| is defined as | means | refers to )\s*\S/i, confidence: 0.6 },
  { kind: 'example', test: /^\s*(e\.g\.|eg\b|example\s*[:\-]|for example|for instance|like when|case study|story\s*[:\-])/i, confidence: 0.8 },
  { kind: 'event', test: /^\s*(event|plot|scene|then |after |when |in \d{3,4}\b|on \w+day\b)|\b(dies|died|meets|met|marries|married|fights|escapes|arrives|leaves|discovers|betrays|happened)\b/i, confidence: 0.55 },
  { kind: 'person', test: /^\s*(character|person|who\s*[:\-])|^[A-Z][a-z]+(?: [A-Z][a-z]+){0,2}\s*(?:[:\-–—]|is|was)\s+(?:a|an|the|my)\b/, confidence: 0.6 },
];

const RESEARCH_RULES: { kind: NoteKind; test: RegExp; confidence: number }[] = [
  { kind: 'scope', test: /^\s*scope\s*[:\-]|^\s*(?:the |our )?(?:research )?scope\b|^\s*focus(?:es|ed)? on\b/i, confidence: 0.92 },
  { kind: 'future', test: /^\s*(?:future(?:\s+work)?|next steps?|further research)\s*[:\-]/i, confidence: 0.92 },
  { kind: 'source', test: /^\s*(?:source|paper|study|article|citation)\s*[:\-]|et al\.|\(\d{4}\)/i, confidence: 0.85 },
  { kind: 'method', test: /^\s*(?:method|methodology|approach|protocol|sample)\s*[:\-]/i, confidence: 0.88 },
  { kind: 'finding', test: /^\s*(?:finding|result|outcome|we found|showed that)\s*[:\-]?/i, confidence: 0.85 },
  { kind: 'question', test: /\?\s*$|^\s*(q:|open question|research question)\s*[:\-]/i, confidence: 0.8 },
  { kind: 'definition', test: /^\s*(def(inition)?\s*[:\-])|^[\w' -]{2,40}\s*(:|=|—|–| is defined as | means )\s*\S/i, confidence: 0.6 },
  { kind: 'example', test: /^\s*(e\.g\.|eg\b|example\s*[:\-]|for example|for instance)/i, confidence: 0.8 },
];

const NOTES_RULES: { kind: NoteKind; test: RegExp; confidence: number }[] = [
  { kind: 'question', test: /\?\s*$|^\s*(q:|question\s*[:\-])/i, confidence: 0.8 },
  { kind: 'reflection', test: /^\s*(i think|i feel|i believe|i wonder|personally|my (take|thought))\b/i, confidence: 0.8 },
  { kind: 'takeaway', test: /^\s*(takeaway|todo|next step|action)\s*[:\-]?/i, confidence: 0.85 },
  { kind: 'definition', test: /^\s*(def(inition)?\s*[:\-])/i, confidence: 0.7 },
  { kind: 'example', test: /^\s*(e\.g\.|example\s*[:\-]|for example)/i, confidence: 0.8 },
  { kind: 'idea', test: /^\s*(idea|insight|note)\s*[:\-]/i, confidence: 0.7 },
];

function rulesFor(templateId: TemplateId) {
  if (templateId === 'research') return RESEARCH_RULES;
  if (templateId === 'notes') return NOTES_RULES;
  return BOOK_RULES;
}

function sectionKindFor(templateId: TemplateId): NoteKind {
  return getTemplate(templateId).sectionKind;
}

/** Cheap first-pass classifier. The LLM sees this as a hint and may override it. */
export function classifyNote(text: string, opts: ClassifyOptions = {}): Classification {
  const templateId = resolveTemplateId(opts.templateId);
  const marker = parseChapterMarker(text, templateId);
  const body = marker ? marker.rest : text.trim();
  const sectionKind = sectionKindFor(templateId);
  if (marker && !body) return { kind: sectionKind, confidence: 0.95, chapter: marker.marker, body: '' };
  for (const rule of rulesFor(templateId)) {
    if (rule.test.test(body)) {
      return { kind: rule.kind, confidence: rule.confidence, chapter: marker?.marker, body };
    }
  }
  const leaf = getTemplate(templateId).defaultLeafKind;
  return { kind: leaf, confidence: 0.4, chapter: marker?.marker, body };
}

/** Title for an atomic node: first sentence/clause, trimmed to ~60 chars. */
export function deriveTitle(text: string, max = 60): string {
  const clean = text.replace(/^\s*(takeaway|lesson|action|todo|q|question|def(inition)?|example|e\.g\.|quote|scope|future(?:\s+work)?|source|finding|method|note|idea)\s*[:\-]\s*/i, '')
    .replace(/^\s*(e\.g\.|eg|i\.e\.|for example|for instance),?\s+/i, '')
    .replace(/^["“'‘«]+|["”’»]+$/g, '').trim();
  const first = clean.split(/(?<=[.!?])\s|\n|[:;—–]\s/)[0] ?? clean;
  const t = first.trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}
