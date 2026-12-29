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
  book:       { label: 'Book',       blockType: 'text', color: '#9a3412', glyph: '📖', size: { width: 300, height: 140 } },
  chapter:    { label: 'Chapter',    blockType: 'text', color: '#6D28D9', glyph: '§',  size: { width: 260, height: 110 } },
  quote:      { label: 'Quote',      blockType: 'note', color: '#BE185D', glyph: '❝',  size: { width: 260, height: 140 } },
  idea:       { label: 'Key idea',   blockType: 'text', color: '#1D4ED8', glyph: '💡', size: { width: 260, height: 130 } },
  person:     { label: 'Person',     blockType: 'text', color: '#047857', glyph: '👤', size: { width: 230, height: 110 } },
  event:      { label: 'Event',      blockType: 'text', color: '#C2410C', glyph: '⚡', size: { width: 250, height: 120 } },
  definition: { label: 'Definition', blockType: 'text', color: '#0E7490', glyph: '≡',  size: { width: 260, height: 120 } },
  example:    { label: 'Example',    blockType: 'text', color: '#4D7C0F', glyph: 'e.g.', size: { width: 250, height: 120 } },
  question:   { label: 'Question',   blockType: 'note', color: '#A16207', glyph: '?',  size: { width: 240, height: 110 } },
  reflection: { label: 'Reflection', blockType: 'note', color: '#7E22CE', glyph: '✎',  size: { width: 250, height: 130 } },
  takeaway:   { label: 'Takeaway',   blockType: 'text', color: '#15803D', glyph: '✓',  size: { width: 250, height: 120 } },
  summary:    { label: 'Summary',    blockType: 'text', color: '#B45309', glyph: 'Σ',  size: { width: 320, height: 200 } },
  answer:     { label: 'Answer',     blockType: 'text', color: '#0369A1', glyph: '↳',  size: { width: 300, height: 160 } },
  topic:      { label: 'Topic',      blockType: 'text', color: '#5B21B6', glyph: '◈',  size: { width: 280, height: 120 } },
  source:     { label: 'Source',     blockType: 'text', color: '#0F766E', glyph: '📄', size: { width: 280, height: 130 } },
  finding:    { label: 'Finding',    blockType: 'text', color: '#1D4ED8', glyph: '◇',  size: { width: 260, height: 130 } },
  method:     { label: 'Method',     blockType: 'text', color: '#0369A1', glyph: '⚙',  size: { width: 260, height: 120 } },
  scope:      { label: 'Scope',      blockType: 'note', color: '#B45309', glyph: '◎',  size: { width: 280, height: 140 } },
  future:     { label: 'Future work', blockType: 'note', color: '#7C3AED', glyph: '→',  size: { width: 280, height: 130 } },
  section:    { label: 'Section',    blockType: 'text', color: '#4F46E5', glyph: '§',  size: { width: 260, height: 110 } },
  note:       { label: 'Note',       blockType: 'note', color: '#475569', glyph: '•',  size: { width: 250, height: 120 } },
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
  supports: '#15803D',
  contradicts: '#B91C1C',
  'example-of': '#4D7C0F',
  causes: '#C2410C',
  'leads-to': '#A16207',
  about: '#1D4ED8',
  quotes: '#BE185D',
  defines: '#0E7490',
  answers: '#0369A1',
  summarizes: '#B45309',
  'relates-to': '#6D28D9',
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
