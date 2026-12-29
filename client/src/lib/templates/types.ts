import type { NoteKind } from '@/types';

/** Canvas vertical / structure preset. Missing on old saves → treat as book. */
export type TemplateId = 'book' | 'research' | 'notes';

export const TEMPLATE_IDS: TemplateId[] = ['book', 'research', 'notes'];

export function isTemplateId(v: unknown): v is TemplateId {
  return typeof v === 'string' && (TEMPLATE_IDS as string[]).includes(v);
}

/** Resolve stored or missing template; existing canvases without one stay Book. */
export function resolveTemplateId(raw?: string | null): TemplateId {
  return isTemplateId(raw) ? raw : 'book';
}

/** User-overridable display labels for structural roles and kinds. */
export type TemplateLabelMap = Partial<Record<NoteKind | 'root' | 'section' | 'canvasTitle', string>>;

export interface CanvasTemplateState {
  templateId: TemplateId;
  /** Display title for the canvas (may differ from workspace node name). */
  title?: string;
  /** Overrides for kind/role labels (e.g. rename "Chapter" → "Module"). */
  labels?: TemplateLabelMap;
}

export interface TemplateDef {
  id: TemplateId;
  name: string;
  /** One-line landing / picker blurb. */
  blurb: string;
  /** Kind used for the structural root node. */
  rootKind: NoteKind;
  /** Kind used for mid-level sections (chapters / topics / sections). */
  sectionKind: NoteKind;
  /** Default leaf when classification is unsure. */
  defaultLeafKind: NoteKind;
  /** Kinds the agent may create under this template. */
  taxonomy: NoteKind[];
  /** Default UI labels (overridable via CanvasTemplateState.labels). */
  labels: Required<Pick<TemplateLabelMap, 'root' | 'section'>> & Partial<Record<NoteKind, string>>;
  /** Words that open a section marker at the start of a note. */
  sectionUnits: string[];
  /** Placeholder examples for the agent input. */
  placeholders: string[];
  /** Short command hints under the input. */
  commandHints: string;
}
