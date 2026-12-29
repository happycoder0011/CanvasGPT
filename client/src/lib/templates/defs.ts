import type { NoteKind } from '@/types';
import type { TemplateDef, TemplateId, TemplateLabelMap } from './types';
import { resolveTemplateId } from './types';
import { KIND_META } from '@/lib/notes/kinds';
import type { BookState } from '@/types';

export const TEMPLATES: Record<TemplateId, TemplateDef> = {
  book: {
    id: 'book',
    name: 'Book',
    blurb: 'Chapters, key ideas, quotes, and takeaways while you read.',
    rootKind: 'book',
    sectionKind: 'chapter',
    defaultLeafKind: 'idea',
    taxonomy: [
      'quote', 'idea', 'person', 'event', 'definition', 'example',
      'question', 'reflection', 'takeaway', 'chapter',
    ],
    labels: { root: 'Book', section: 'Chapter' },
    sectionUnits: ['chapter', 'ch', 'part', 'section', 'book'],
    placeholders: [
      'Ch 1: The setup',
      'Quote: “Systems beat goals.”',
      'Takeaway: make the habit obvious',
      '/summarise the book',
    ],
    commandHints: 'Enter adds a note · Try “Ch 1: …” or a quote · /summarise · ? asks the map',
  },
  research: {
    id: 'research',
    name: 'Research',
    blurb: 'Topics, sources, methods, findings, and open questions for papers and studies.',
    rootKind: 'topic',
    sectionKind: 'topic',
    defaultLeafKind: 'finding',
    taxonomy: [
      'topic', 'source', 'finding', 'method', 'scope', 'future',
      'question', 'definition', 'example', 'summary',
    ],
    labels: {
      root: 'Research',
      section: 'Topic',
      topic: 'Topic',
      source: 'Source',
      finding: 'Finding',
      method: 'Method',
      scope: 'Scope',
      future: 'Future work',
      question: 'Open question',
    },
    sectionUnits: ['topic', 'section', 'area', 'theme'],
    placeholders: [
      'Scope: focus on longitudinal studies 2018–2024',
      'Source: Smith et al. 2021 — sample size 400',
      'Finding: effect size was modest but reliable',
      'Future: replicate in a clinical cohort',
    ],
    commandHints: 'Enter adds a note · Try Topic:, Source:, Scope:, or Future: · ? asks the map',
  },
  notes: {
    id: 'notes',
    name: 'Notes',
    blurb: 'A flexible hierarchy with neutral labels — sections and notes you rename.',
    rootKind: 'note',
    sectionKind: 'section',
    defaultLeafKind: 'note',
    taxonomy: [
      'section', 'note', 'idea', 'question', 'reflection', 'example',
      'definition', 'takeaway', 'summary',
    ],
    labels: {
      root: 'Notes',
      section: 'Section',
      note: 'Note',
      idea: 'Idea',
      question: 'Question',
      reflection: 'Thought',
    },
    sectionUnits: ['section', 'sec', 'part', 'group', 'area'],
    placeholders: [
      'Section: Inbox',
      'A short note about something I’m thinking through',
      '? What should I revisit next week?',
      '/summarise this canvas',
    ],
    commandHints: 'Enter adds a note · Try “Section: …” · /summarise · ? asks the map',
  },
};

export function getTemplate(id?: string | null): TemplateDef {
  return TEMPLATES[resolveTemplateId(id)];
}

/** Effective kind label for this canvas (user override → template → KIND_META). */
export function kindLabelFor(book: Pick<BookState, 'templateId' | 'labels'> | null | undefined, kind: NoteKind): string {
  const t = getTemplate(book?.templateId);
  const fromUser = book?.labels?.[kind];
  if (fromUser?.trim()) return fromUser.trim();
  const fromTemplate = t.labels[kind];
  if (fromTemplate?.trim()) return fromTemplate.trim();
  return KIND_META[kind]?.label ?? kind;
}

export function sectionLabelFor(book: Pick<BookState, 'templateId' | 'labels'> | null | undefined): string {
  const fromUser = book?.labels?.section;
  if (fromUser?.trim()) return fromUser.trim();
  return getTemplate(book?.templateId).labels.section;
}

export function rootLabelFor(book: Pick<BookState, 'templateId' | 'labels'> | null | undefined): string {
  const fromUser = book?.labels?.root;
  if (fromUser?.trim()) return fromUser.trim();
  return getTemplate(book?.templateId).labels.root;
}

export function mergeLabels(
  templateId: TemplateId,
  overrides?: TemplateLabelMap | null,
): TemplateLabelMap {
  const base = { ...TEMPLATES[templateId].labels };
  if (!overrides) return base;
  const out: TemplateLabelMap = { ...base };
  for (const [k, v] of Object.entries(overrides)) {
    if (typeof v === 'string' && v.trim()) out[k as keyof TemplateLabelMap] = v.trim();
  }
  return out;
}

/** Ensure book state has a concrete templateId (migration for older canvases). */
export function withDefaultTemplate(book: BookState): BookState {
  if (book.templateId) return book;
  return { ...book, templateId: 'book' };
}
