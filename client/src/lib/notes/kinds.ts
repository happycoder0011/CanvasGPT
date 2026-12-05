import type { BlockType, NoteKind, Relation, Size } from '@/types';

export interface KindMeta {
  label: string;
  /** Base block type used for rendering/editing. */
  blockType: BlockType;
  /** Accent colour (border, header chip). */
  color: string;
  /** Short glyph shown in the header; avoids a per-kind icon import. */
  glyph: string;
  size: Size;
}

export const KIND_META: Record<NoteKind, KindMeta> = {
  book:       { label: 'Book',       blockType: 'text', color: '#e94560', glyph: '📖', size: { width: 300, height: 140 } },
  chapter:    { label: 'Chapter',    blockType: 'text', color: '#a78bfa', glyph: '§',  size: { width: 260, height: 110 } },
  quote:      { label: 'Quote',      blockType: 'note', color: '#f472b6', glyph: '❝',  size: { width: 260, height: 140 } },
  idea:       { label: 'Key idea',   blockType: 'text', color: '#60a5fa', glyph: '💡', size: { width: 260, height: 130 } },
  person:     { label: 'Person',     blockType: 'text', color: '#34d399', glyph: '👤', size: { width: 230, height: 110 } },
  event:      { label: 'Event',      blockType: 'text', color: '#fb923c', glyph: '⚡', size: { width: 250, height: 120 } },
  definition: { label: 'Definition', blockType: 'text', color: '#22d3ee', glyph: '≡',  size: { width: 260, height: 120 } },
  example:    { label: 'Example',    blockType: 'text', color: '#a3e635', glyph: 'e.g.', size: { width: 250, height: 120 } },
  question:   { label: 'Question',   blockType: 'note', color: '#facc15', glyph: '?',  size: { width: 240, height: 110 } },
  reflection: { label: 'Reflection', blockType: 'note', color: '#c084fc', glyph: '✎',  size: { width: 250, height: 130 } },
  takeaway:   { label: 'Takeaway',   blockType: 'text', color: '#4ade80', glyph: '✓',  size: { width: 250, height: 120 } },
  summary:    { label: 'Summary',    blockType: 'text', color: '#f59e0b', glyph: 'Σ',  size: { width: 320, height: 200 } },
  answer:     { label: 'Answer',     blockType: 'text', color: '#38bdf8', glyph: '↳',  size: { width: 300, height: 160 } },
};

export const NOTE_KINDS = Object.keys(KIND_META) as NoteKind[];

/** Kinds a reader typically adds by hand (picker + taxonomy shown to the LLM). */
export const NOTE_TAXONOMY: NoteKind[] = [
  'quote', 'idea', 'person', 'event', 'definition', 'example',
  'question', 'reflection', 'takeaway', 'chapter',
];

export const RELATIONS: Relation[] = [
  'contains', 'supports', 'contradicts', 'example-of', 'causes', 'leads-to',
  'about', 'quotes', 'defines', 'answers', 'summarizes', 'relates-to',
];

export const RELATION_COLORS: Partial<Record<Relation, string>> = {
  contains: '#5b5f86',
  supports: '#4ade80',
  contradicts: '#f87171',
  'example-of': '#a3e635',
  causes: '#fb923c',
  'leads-to': '#fbbf24',
  about: '#60a5fa',
  quotes: '#f472b6',
  defines: '#22d3ee',
  answers: '#38bdf8',
  summarizes: '#f59e0b',
  'relates-to': '#a78bfa',
};

export function isNoteKind(v: unknown): v is NoteKind {
  return typeof v === 'string' && (NOTE_KINDS as string[]).includes(v);
}

export function isRelation(v: unknown): v is Relation {
  return typeof v === 'string' && (RELATIONS as string[]).includes(v);
}

/** Default relation from a structural parent to a child of this kind. */
export function defaultRelationFor(kind: NoteKind | undefined): Relation {
  return 'contains';
}
