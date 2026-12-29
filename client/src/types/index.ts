// ============================================
// BLOCK TYPES
// ============================================

export type BlockType = 'text' | 'code' | 'diagram' | 'table' | 'drawing' | 'note' | 'ai-generated';

export interface Position {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface SelectionRange {
  start: number;
  end: number;
}

export interface Block {
  id: string;
  type: BlockType;
  position: Position;
  size: Size;
  content: string;
  meta: Record<string, unknown>;
  /** When true, the block draws as a title-bar strip; size.height is the expanded height. */
  collapsed?: boolean;
  /** Raw dictation or typed input this note was distilled from. Omitted from the PDF. */
  source?: string;
  createdAt: number;
  updatedAt: number;
}

export interface Connection {
  id: string;
  sourceId: string;
  targetId: string;
  /** Typed relation (see RELATIONS in lib/notes/kinds.ts). Missing means a plain link. */
  relation?: Relation;
  /** Optional free-text label drawn on the edge. Defaults to the relation name. */
  label?: string;
}

/**
 * Knowledge-map node kinds. Stored in block.meta.kind; each maps onto an
 * existing BlockType for rendering (see KIND_META).
 */
export type NoteKind =
  | 'book'
  | 'chapter'
  | 'quote'
  | 'idea'
  | 'person'
  | 'event'
  | 'definition'
  | 'example'
  | 'question'
  | 'reflection'
  | 'takeaway'
  | 'summary'
  | 'answer'
  /** Research template */
  | 'topic'
  | 'source'
  | 'finding'
  | 'method'
  | 'scope'
  | 'future'
  /** Notes template neutral section / root aliases (stored as their own kinds) */
  | 'section'
  | 'note';

/** `contains` is the structural parent edge (book → chapter → note). The rest are semantic. */
export type Relation =
  | 'contains'
  | 'supports'
  | 'contradicts'
  | 'example-of'
  | 'causes'
  | 'leads-to'
  | 'about'
  | 'quotes'
  | 'defines'
  | 'answers'
  | 'summarizes'
  | 'relates-to';

export interface BookState {
  rootId: string | null;
  currentChapterId: string | null;
  notesSinceSynthesis: number;
  /** Book metadata, set from a "Book: Title by Author" note or the agent. */
  title?: string;
  author?: string;
  /** Epoch ms of the last summary refresh. */
  lastSynthesisAt?: number;
  /**
   * Canvas vertical. Missing on older saves → treat as 'book'.
   * Structural fields (rootId / currentChapterId) still mean root + current section.
   */
  templateId?: 'book' | 'research' | 'notes';
  /** Optional display title for the canvas (independent of workspace node name). */
  canvasTitle?: string;
  /** User-renamed hierarchy / kind labels for this canvas. */
  labels?: Partial<Record<NoteKind | 'root' | 'section' | 'canvasTitle', string>>;
}

// ============================================
// INLINE CHAT
// ============================================

export type InlineChatStatus = 'idle' | 'prompting' | 'streaming' | 'done' | 'error';

export interface InlineChatMessage {
  role: 'user' | 'assistant';
  content: string;
  timestamp: number;
}

export interface InlineChat {
  id: string;
  blockId: string;
  selectionRange: SelectionRange | null;
  selectedContent: string;
  messages: InlineChatMessage[];
  status: InlineChatStatus;
  position: Position;
}

// ============================================
// AI ACTIONS
// ============================================

export type AIActionType = 'replace' | 'append' | 'insert' | 'new_block' | 'annotate';

export interface AIAction {
  action: AIActionType;
  blockId: string;
  range?: SelectionRange;
  blockType?: BlockType;
  content: string;
  meta?: Record<string, unknown>;
}

// ============================================
// CANVAS
// ============================================

export interface CanvasViewport {
  x: number;
  y: number;
  zoom: number;
}

export type ToolMode = 'select' | 'pan' | 'text' | 'code' | 'note' | 'diagram' | 'table' | 'drawing' | 'connect';

// ============================================
// AI REQUEST/RESPONSE
// ============================================

export interface AIRequest {
  prompt: string;
  blockId: string;
  selectedContent: string;
  selectionRange: SelectionRange | null;
  blockContent: string;
  blockType: BlockType;
  context?: string;
}

export interface AIStreamChunk {
  type: 'text_delta' | 'action' | 'done' | 'error';
  content?: string;
  action?: AIAction;
  error?: string;
}
