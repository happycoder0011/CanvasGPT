import { z } from 'zod';
import { DEFAULT_BLOCK_SIZES, useCanvasStore } from '@/stores/canvas.store';
import { KIND_META, NOTE_KINDS, RELATIONS, isNoteKind, isRelation } from '@/lib/notes/kinds';
import { deriveTitle, parseChapterMarker } from '@/lib/notes/heuristics';
import { findDuplicate, lexicalMatches, similarity } from '@/lib/notes/merge';
import { getTemplate, kindLabelFor, rootLabelFor, sectionLabelFor, type TemplateDef } from '@/lib/templates';
import { mergeSource } from './distill';
import { placeChild } from '@/lib/layout';
import { staggerPosition, viewportCenter } from '@/lib/geometry';
import { nodeTitle, serializeCanvas, shortId, SHORT_ID_LEN } from './serialize';
import type { Block, BlockType, NoteKind, Relation } from '@/types';
import type { ToolDef, ToolEffects, ToolResult } from './types';

type Store = typeof useCanvasStore;

const BLOCK_TYPES = ['text', 'code', 'note', 'diagram', 'table', 'drawing'] as const;

// ─────────────────────────────────────────────────────────────
// Schemas. Lenient where models are sloppy (ids as numbers, kind casing),
// strict where it matters (required content, enum values after coercion).
// ─────────────────────────────────────────────────────────────

const ref = z.union([z.string(), z.number()]).transform((v) => String(v).trim()).pipe(z.string().min(1));
const kindField = z.string().transform((v) => normaliseKind(v)).pipe(z.enum(NOTE_KINDS as [NoteKind, ...NoteKind[]]));
const relationField = z.string().transform((v) => normaliseRelation(v));
const text = z.string().transform((s) => s.trim());

const SCHEMAS = {
  get_canvas_state: z.object({}).passthrough(),
  find_nodes: z.object({ query: text.pipe(z.string().min(1)), limit: z.number().int().min(1).max(20).optional() }),
  create_block: z.object({
    kind: kindField.optional(),
    type: z.enum(BLOCK_TYPES).optional(),
    content: text.pipe(z.string().min(1, 'content must not be empty')),
    title: text.optional(),
    parentId: ref.optional(),
    relation: relationField.optional(),
    allowDuplicate: z.boolean().optional(),
    source: z.string().optional(),
  }),
  connect: z.object({ fromId: ref, toId: ref, relation: relationField.optional(), label: text.optional() }),
  update_block: z.object({
    id: ref,
    content: z.string().optional(),
    append: text.optional(),
    title: text.optional(),
    kind: kindField.optional(),
    source: z.string().optional(),
  }).refine((a) => a.content !== undefined || a.append || a.title || a.kind || a.source, 'provide at least one of content, append, title, kind, source'),
  delete_block: z.object({ id: ref }),
  move_block: z.object({ id: ref, x: z.coerce.number().finite(), y: z.coerce.number().finite() }),
  auto_layout: z.object({ rootId: ref.optional(), direction: z.enum(['LR', 'TB']).optional() }),
  set_current_chapter: z.object({ chapter: ref, title: text.optional() }),
  upsert_summary: z.object({
    scope: z.enum(['chapter', 'book']),
    chapterId: ref.optional(),
    content: text.pipe(z.string().min(1)),
    title: text.optional(),
  }),
  focus_block: z.object({ id: ref }),
  reply: z.object({ text: text.pipe(z.string().min(1)), aboutId: ref.optional(), asNode: z.boolean().optional() }),
} as const;

export type ToolName = keyof typeof SCHEMAS;
export const TOOL_NAMES = Object.keys(SCHEMAS) as ToolName[];

const KIND_ALIASES: Record<string, NoteKind> = {
  concept: 'idea', keyidea: 'idea', 'key-idea': 'idea', key_idea: 'idea', insight: 'idea', claim: 'idea', argument: 'idea',
  character: 'person', people: 'person', author: 'person', figure: 'person',
  plot: 'event', plotpoint: 'event', 'plot-point': 'event', scene: 'event',
  term: 'definition', def: 'definition', glossary: 'definition',
  opinion: 'reflection', thought: 'reflection', comment: 'reflection',
  action: 'takeaway', actionitem: 'takeaway', 'action-item': 'takeaway', lesson: 'takeaway', todo: 'takeaway',
  part: 'chapter', marker: 'chapter',
  citation: 'quote', highlight: 'quote', excerpt: 'quote',
  'chapter-summary': 'summary', takeaways: 'summary', recap: 'summary',
  paper: 'source', study: 'source', article: 'source', reference: 'source',
  result: 'finding', outcome: 'finding', results: 'finding',
  methodology: 'method', approach: 'method', protocol: 'method',
  'future-work': 'future', nextsteps: 'future', 'next-steps': 'future',
  theme: 'topic', area: 'topic',
  group: 'section',
};

export function normaliseKind(v: string): string {
  const k = v.toLowerCase().trim().replace(/\s+/g, '-');
  if (isNoteKind(k)) return k;
  return KIND_ALIASES[k] ?? KIND_ALIASES[k.replace(/-/g, '')] ?? k;
}

export function normaliseRelation(v: string): Relation {
  const r = v.toLowerCase().trim().replace(/[\s_]+/g, '-');
  if (isRelation(r)) return r;
  const alias: Record<string, Relation> = {
    'example': 'example-of', 'is-example-of': 'example-of', 'illustrates': 'example-of',
    'support': 'supports', 'evidence-for': 'supports', 'contradict': 'contradicts', 'opposes': 'contradicts',
    'cause': 'causes', 'leads': 'leads-to', 'results-in': 'leads-to', 'then': 'leads-to',
    'quote': 'quotes', 'quoted-by': 'quotes', 'define': 'defines', 'answer': 'answers',
    'summary': 'summarizes', 'summarises': 'summarizes', 'child': 'contains', 'parent': 'contains', 'has': 'contains',
    'related': 'relates-to', 'related-to': 'relates-to', 'relates': 'relates-to', 'see-also': 'relates-to', 'mentions': 'about',
    'part-of': 'contains', 'partof': 'contains', 'is-part-of': 'contains', 'belongs-to': 'contains', 'contrast': 'contradicts', 'contrasts': 'contradicts',
  };
  return alias[r] ?? 'relates-to';
}

// ─────────────────────────────────────────────────────────────
// Tool definitions sent to the model (OpenAI / xAI function format).
// ─────────────────────────────────────────────────────────────

const idDesc = 'Node id from the canvas state (the 6-char short id is fine). A node title also works.';

export const TOOL_DEFS: ToolDef[] = [
  fn('get_canvas_state', 'Return the current canvas as compact JSON (nodes with id/kind/title/text/chapter, edges as [from,to,relation]). Call when you need ids you do not have.', {}),
  fn('find_nodes', 'Lexical search over existing content nodes. Use before creating a node to avoid duplicates.', {
    query: { type: 'string' }, limit: { type: 'integer', minimum: 1, maximum: 20 },
  }, ['query']),
  fn('create_block', 'Create one atomic node and link it from its parent. Edges point parent → child; `relation` describes the child\'s role (contains for book/chapter parents). Near-duplicates of an existing node of the same kind are merged into it automatically.', {
    kind: { type: 'string', enum: NOTE_KINDS, description: 'Knowledge kind. Prefer this for reading notes.' },
    type: { type: 'string', enum: [...BLOCK_TYPES], description: 'Raw block type for non-note content (code, diagram, table, drawing).' },
    content: { type: 'string', description: 'Distilled body: 1–3 markdown bullets, 25 words or fewer in total. For quotes: the exact quote verbatim, then " — speaker" if known (the cap does not apply to quoted words).' },
    title: { type: 'string', description: 'Short claim, 6 words or fewer.' },
    parentId: { type: 'string', description: `${idDesc} Defaults to the current chapter, then the book root.` },
    relation: { type: 'string', enum: RELATIONS },
    allowDuplicate: { type: 'boolean', description: 'Only true if the user explicitly wants a second copy.' },
    source: { type: 'string', description: 'Raw dictation or typed input this note was distilled from. Always pass the original words.' },
  }, ['content']),
  fn('connect', 'Add a typed, directed edge between two existing nodes (e.g. example → idea "example-of", quote → idea "supports"). Re-connecting an existing pair just updates its relation.', {
    fromId: { type: 'string', description: idDesc }, toId: { type: 'string', description: idDesc },
    relation: { type: 'string', enum: RELATIONS }, label: { type: 'string', description: 'Optional short label shown on the edge.' },
  }, ['fromId', 'toId']),
  fn('update_block', 'Edit a node. Use `append` to merge a new note into an existing node instead of creating a duplicate.', {
    id: { type: 'string', description: idDesc }, content: { type: 'string', description: 'Replace the whole body.' },
    append: { type: 'string', description: 'A distilled bullet (not the ramble) to add to the body.' }, title: { type: 'string' },
    kind: { type: 'string', enum: NOTE_KINDS },
    source: { type: 'string', description: 'Raw dictation to retain on the node (appended to any existing source).' },
  }, ['id']),
  fn('delete_block', 'Delete a node and its edges. Only when the user asks or when removing your own mistake.', { id: { type: 'string', description: idDesc } }, ['id']),
  fn('move_block', 'Move a node to canvas coordinates. Prefer auto_layout.', { id: { type: 'string' }, x: { type: 'number' }, y: { type: 'number' } }, ['id', 'x', 'y']),
  fn('auto_layout', 'Tidy a connected graph as a layered tree (book → chapters → notes). Omit rootId to tidy everything.', {
    rootId: { type: 'string' }, direction: { type: 'string', enum: ['LR', 'TB'] },
  }),
  fn('set_current_chapter', 'Switch the reading cursor to a chapter, creating it under the book root if missing. Accepts "3", "Ch 3", "Part II", a chapter id or title.', {
    chapter: { type: 'string' }, title: { type: 'string', description: 'Chapter title, if known.' },
  }, ['chapter']),
  fn('upsert_summary', 'Create or refresh the single summary node for a chapter (scope=chapter) or the whole book (scope=book). Markdown bullets; cite node titles.', {
    scope: { type: 'string', enum: ['chapter', 'book'] }, chapterId: { type: 'string' },
    content: { type: 'string' }, title: { type: 'string' },
  }, ['scope', 'content']),
  fn('focus_block', 'Select a node and bring it into view.', { id: { type: 'string' } }, ['id']),
  fn('reply', 'Tell the user something. Short text (one line) shows as a brief status toast; longer answers become an "answer" node on the canvas, linked from aboutId if given. There is no chat window.', {
    text: { type: 'string' }, aboutId: { type: 'string' }, asNode: { type: 'boolean' },
  }, ['text']),
];

function fn(name: string, description: string, properties: Record<string, unknown>, required: string[] = []): ToolDef {
  return { type: 'function', function: { name, description, parameters: { type: 'object', properties, required, additionalProperties: false } } };
}

// ─────────────────────────────────────────────────────────────
// Argument parsing with light JSON repair.
// ─────────────────────────────────────────────────────────────

export function parseArgs(raw: unknown): { ok: true; value: unknown } | { ok: false; error: string } {
  if (raw && typeof raw === 'object') return { ok: true, value: raw };
  if (raw === undefined || raw === null || raw === '') return { ok: true, value: {} };
  if (typeof raw !== 'string') return { ok: false, error: 'arguments must be a JSON object' };
  const attempts = [
    raw,
    raw.replace(/^```(?:json)?\s*|\s*```$/g, ''),
    raw.replace(/^```(?:json)?\s*|\s*```$/g, '').replace(/,\s*([}\]])/g, '$1'),
  ];
  for (const a of attempts) {
    try {
      const v = JSON.parse(a);
      if (v && typeof v === 'object' && !Array.isArray(v)) return { ok: true, value: v };
    } catch { /* try next */ }
  }
  return { ok: false, error: `arguments are not valid JSON: ${raw.slice(0, 120)}` };
}

function zodMessage(err: z.ZodError): string {
  return err.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; ');
}

// ─────────────────────────────────────────────────────────────
// Id resolution: full id, short-id prefix, exact title, or chapter label.
// ─────────────────────────────────────────────────────────────

export function resolveRef(refStr: string, blocks: Record<string, Block>): string | null {
  const r = refStr.trim().replace(/^#/, '');
  if (!r) return null;
  if (blocks[r]) return r;
  if (r.length >= 4) {
    const hits = Object.keys(blocks).filter((id) => id.startsWith(r));
    if (hits.length === 1) return hits[0]!;
  }
  const lower = r.toLowerCase();
  const all = Object.values(blocks);
  const byTitle = all.filter((b) => nodeTitle(b).toLowerCase() === lower);
  if (byTitle.length >= 1) return byTitle[0]!.id;
  const marker = parseChapterMarker(r);
  if (marker) {
    const ch = all.find((b) => {
      const k = b.meta.kind as NoteKind | undefined;
      return (k === 'chapter' || k === 'section' || k === 'topic') && b.meta.chapterKey === marker.marker.key;
    });
    if (ch) return ch.id;
  }
  return null;
}

// ─────────────────────────────────────────────────────────────
// Executor
// ─────────────────────────────────────────────────────────────

export interface ToolContext {
  store: Store;
  effects: ToolEffects;
  screen?: { width: number; height: number };
  /** Raw incoming note, used as `source` when the tool call omits it. */
  rawInput?: string;
}

export function executeTool(name: string, rawArgs: unknown, ctx: ToolContext): ToolResult {
  const schema = (SCHEMAS as Record<string, z.ZodTypeAny>)[name];
  if (!schema) {
    return { ok: false, error: `unknown tool "${name}"`, hint: `available tools: ${TOOL_NAMES.join(', ')}` };
  }
  const parsed = parseArgs(rawArgs);
  if (!parsed.ok) return { ok: false, error: parsed.error, hint: 'send arguments as a single JSON object' };
  const checked = schema.safeParse(parsed.value);
  if (!checked.success) {
    return { ok: false, error: `invalid arguments for ${name}: ${zodMessage(checked.error)}`, hint: 'fix the arguments and call the tool again' };
  }
  try {
    return HANDLERS[name as ToolName](checked.data as never, ctx);
  } catch (e) {
    return { ok: false, error: `${name} failed: ${e instanceof Error ? e.message : String(e)}` };
  }
}

type Handler<N extends ToolName> = (args: z.output<(typeof SCHEMAS)[N]>, ctx: ToolContext) => ToolResult;

const notFound = (what: string, refStr: string): ToolResult => ({
  ok: false, error: `${what} "${refStr}" not found`, hint: 'call get_canvas_state or find_nodes to get valid ids',
});

function tmplOf(ctx: ToolContext): TemplateDef {
  return getTemplate(ctx.store.getState().book.templateId);
}

function isStructuralSection(kind: NoteKind | undefined, tmpl: TemplateDef): boolean {
  if (!kind) return false;
  return kind === tmpl.sectionKind || kind === 'chapter' || kind === 'section'
    || (tmpl.id === 'research' && kind === 'topic');
}

function isStructuralRoot(kind: NoteKind | undefined, tmpl: TemplateDef): boolean {
  if (!kind) return false;
  // When root and section share a kind (research: topic), prefer section handling once a root exists.
  if (kind === tmpl.rootKind && tmpl.rootKind === tmpl.sectionKind) return true;
  return kind === tmpl.rootKind || kind === 'book';
}

function label(b: Block | undefined, book?: { templateId?: string; labels?: Record<string, string> }): string {
  if (!b) return '?';
  const k = b.meta.kind as NoteKind | undefined;
  const t = nodeTitle(b);
  const short = t.length > 28 ? `${t.slice(0, 27)}…` : t;
  if (k === 'chapter' || k === 'section' || k === 'topic') return short;
  if (k) {
    const name = book ? kindLabelFor(book as never, k) : (KIND_META[k]?.label ?? k);
    return `${name} "${short}"`;
  }
  return `${b.type} "${short}"`;
}

function ensureRoot(ctx: ToolContext, title?: string, placeholder = true): string {
  const s = ctx.store.getState();
  if (s.book.rootId && s.blocks[s.book.rootId]) return s.book.rootId;
  const tmpl = tmplOf(ctx);
  const rootTitle = title?.trim() || s.book.canvasTitle || s.book.title || rootLabelFor(s.book);
  const rootKind = tmpl.rootKind;
  const size = KIND_META[rootKind]?.size ?? KIND_META.book.size;
  const screen = ctx.screen ?? { width: 1280, height: 800 };
  const c = viewportCenter(s.viewport, screen, size);
  const pos = staggerPosition({ x: c.x - 360, y: c.y - 120 }, Object.values(s.blocks).map((b) => b.position));
  const id = s.addBlock('text', pos, `# ${rootTitle}`, {
    size: { ...size },
    meta: { kind: rootKind, title: rootTitle, placeholder },
  });
  ctx.store.getState().setBook({ rootId: id });
  ctx.effects.created.push(id);
  return id;
}

function childrenOf(ctx: ToolContext, parentId: string): Block[] {
  const s = ctx.store.getState();
  return s.connections.filter((c) => c.sourceId === parentId).map((c) => s.blocks[c.targetId]).filter((b): b is Block => !!b);
}

function placeUnder(ctx: ToolContext, parentId: string | null, size: { width: number; height: number }) {
  const s = ctx.store.getState();
  const parent = parentId ? s.blocks[parentId] : undefined;
  if (parent) {
    const sibs = childrenOf(ctx, parent.id);
    const sibIds = new Set(sibs.map((b) => b.id));
    const others = Object.values(s.blocks).filter((b) => b.id !== parent.id && !sibIds.has(b.id));
    return placeChild(parent, 'right', sibs, size, others);
  }
  const screen = ctx.screen ?? { width: 1280, height: 800 };
  return staggerPosition(viewportCenter(s.viewport, screen, size), Object.values(s.blocks).map((b) => b.position));
}

function sectionKinds(tmpl: TemplateDef): NoteKind[] {
  const kinds = new Set<NoteKind>([tmpl.sectionKind, 'chapter', 'section']);
  if (tmpl.id === 'research') kinds.add('topic');
  return [...kinds];
}

export function findOrCreateChapter(ctx: ToolContext, chapterRef: string, title?: string): { id: string; created: boolean } {
  const s = ctx.store.getState();
  const tmpl = tmplOf(ctx);
  const skinds = sectionKinds(tmpl);
  const existing = resolveRef(chapterRef, s.blocks);
  if (existing && skinds.includes(s.blocks[existing]?.meta.kind as NoteKind)) return { id: existing, created: false };
  const marker = parseChapterMarker(chapterRef, tmpl.id) ?? parseChapterMarker(`ch ${chapterRef}`, tmpl.id);
  const key = marker?.marker.key ?? chapterRef.toLowerCase().replace(/\s+/g, '-').slice(0, 40);
  const byKey = Object.values(s.blocks).find((b) => skinds.includes(b.meta.kind as NoteKind) && b.meta.chapterKey === key);
  if (byKey) {
    if (title && !byKey.meta.chapterTitle) {
      s.updateBlock(byKey.id, { meta: { ...byKey.meta, chapterTitle: title, title: `${byKey.meta.title} · ${title}` }, content: `## ${byKey.meta.title} · ${title}` });
    }
    return { id: byKey.id, created: false };
  }
  const root = ensureRoot(ctx);
  // Avoid treating the root itself as a section when rootKind === sectionKind.
  if (root && key === 'root') return { id: root, created: false };
  const base = marker?.marker.label ?? chapterRef;
  const t = title || marker?.rest || '';
  const fullTitle = t ? `${base} · ${t}` : base;
  const sectionKind = tmpl.sectionKind;
  const size = KIND_META[sectionKind]?.size ?? KIND_META.chapter.size;
  const pos = placeUnder(ctx, root, size);
  const id = ctx.store.getState().addBlock('text', pos, `## ${fullTitle}`, {
    size: { ...size },
    meta: {
      kind: sectionKind,
      title: fullTitle,
      chapterKey: key,
      chapterTitle: t || undefined,
      order: chapterOrder(key),
    },
  });
  ctx.store.getState().addConnection(root, id, { relation: 'contains', select: false });
  ctx.effects.created.push(id);
  return { id, created: true };
}

function chapterOrder(key: string): number {
  const m = /(\d+)$/.exec(key);
  const n = m ? parseInt(m[1]!, 10) : 0;
  if (key.startsWith('part-')) return n * 1000;
  if (key === 'prologue' || key === 'preface' || key === 'introduction') return -1;
  if (key === 'epilogue' || key === 'conclusion' || key === 'afterword') return 99999;
  return n;
}

const KIND_RELATION: Partial<Record<NoteKind, Relation>> = {
  example: 'example-of', quote: 'quotes', definition: 'defines', question: 'about', reflection: 'about',
  takeaway: 'leads-to', person: 'about', event: 'leads-to', idea: 'supports', answer: 'answers', summary: 'summarizes',
};

const HANDLERS: { [N in ToolName]: Handler<N> } = {
  get_canvas_state: (_a, ctx) => ({ ok: true, canvas: serializeCanvas(ctx.store.getState()) }),

  find_nodes: (a, ctx) => ({
    ok: true,
    matches: lexicalMatches(a.query, ctx.store.getState().blocks, a.limit ?? 6, 0.12)
      .map((m) => ({ id: shortId(m.id), kind: m.kind, title: m.title, score: m.score })),
  }),

  create_block: (a, ctx) => {
    const tmpl = tmplOf(ctx);
    const defaultLeaf = tmpl.defaultLeafKind;
    const kind: NoteKind | undefined = a.kind ?? (a.type ? undefined : defaultLeaf);
    const sharedRootSection = tmpl.rootKind === tmpl.sectionKind;
    // Notes uses rootKind === defaultLeafKind ('note'); research shares root/section ('topic').
    // Only treat dedicated structural roots (or explicit kind=book) as canvas-root creates.
    const distinctRoot = tmpl.rootKind !== tmpl.defaultLeafKind && !sharedRootSection;

    // Explicit book / unique root kinds rename or create the canvas root.
    const isRootCreate = kind === 'book' || (kind === tmpl.rootKind && distinctRoot);
    if (isRootCreate && kind) {
      const s = ctx.store.getState();
      const title = a.title || deriveTitle(a.content);
      const root = s.book.rootId ? s.blocks[s.book.rootId] : undefined;
      if (root) {
        s.updateBlock(root.id, {
          content: `# ${title}${a.content !== title ? `\n\n${a.content}` : ''}`,
          meta: { ...root.meta, kind: tmpl.rootKind, title, placeholder: false },
        });
        ctx.effects.updated.push(root.id);
        ctx.effects.log.push(`${rootLabelFor(s.book)} → "${title}"`);
        return { ok: true, id: shortId(root.id), merged: true, note: 'there is one root; it was renamed' };
      }
      const id = ensureRoot(ctx, title, false);
      const body = a.content.startsWith(title) ? a.content.slice(title.length).trim() : a.content.trim();
      if (body) ctx.store.getState().updateBlock(id, { content: `# ${title}\n\n${body}` });
      ctx.effects.log.push(`Started ${rootLabelFor(ctx.store.getState().book)} "${title}"`);
      return { ok: true, id: shortId(id) };
    }

    if (kind && isStructuralSection(kind, tmpl)) {
      const m = parseChapterMarker(a.content, tmpl.id) ?? (a.title ? parseChapterMarker(a.title, tmpl.id) : null);
      const { id, created } = m
        ? findOrCreateChapter(ctx, a.content, m.rest || undefined)
        : findOrCreateChapter(ctx, a.title || a.content);
      ctx.store.getState().setBook({ currentChapterId: id });
      const b = ctx.store.getState().blocks[id];
      ctx.effects.log.push(created
        ? `New ${sectionLabelFor(ctx.store.getState().book)} ${label(b, ctx.store.getState().book)}`
        : `Now in ${label(b, ctx.store.getState().book)}`);
      return { ok: true, id: shortId(id), merged: !created };
    }

    let s = ctx.store.getState();
    // Duplicate guard (backstop for the LLM's own matching).
    if (kind && !a.allowDuplicate && kind !== 'summary' && kind !== 'answer') {
      const dup = findDuplicate(`${a.title ?? ''} ${a.content}`, kind, s.blocks);
      if (dup) {
        const b = s.blocks[dup.id]!;
        const already = similarity(a.content, b.content) > 0.85 || b.content.includes(a.content);
        const source = mergeSource(b.source, a.source || ctx.rawInput);
        if (!already) s.updateBlock(b.id, { content: `${b.content}\n\n${a.content}`, source });
        else if (source && source !== b.source) s.updateBlock(b.id, { source });
        ctx.effects.updated.push(b.id);
        ctx.effects.log.push(`Merged into ${label(b, s.book)}`);
        return { ok: true, id: shortId(b.id), merged: true, note: `near-duplicate of existing ${kind} (score ${dup.score}); appended instead` };
      }
    }

    let parentId: string | null = null;
    const warnings: string[] = [];
    if (a.parentId) {
      parentId = resolveRef(a.parentId, s.blocks);
      if (!parentId) warnings.push(`parentId "${a.parentId}" not found; used the current ${sectionLabelFor(s.book).toLowerCase()}`);
    }
    if (!parentId && kind) {
      parentId = s.book.currentChapterId && s.blocks[s.book.currentChapterId] ? s.book.currentChapterId : ensureRoot(ctx);
      s = ctx.store.getState();
    }
    const parent = parentId ? s.blocks[parentId] : undefined;
    const type: BlockType = kind ? KIND_META[kind].blockType : (a.type ?? 'text');
    const size = kind ? KIND_META[kind].size : DEFAULT_BLOCK_SIZES[type];
    const pos = placeUnder(ctx, parentId, size);
    const parentKind = parent?.meta.kind as NoteKind | undefined;
    const chapterId = isStructuralSection(parentKind, tmpl)
      ? parent!.id
      : (parent?.meta.chapterId as string | undefined) ?? s.book.currentChapterId ?? undefined;
    const title = a.title || (kind ? deriveTitle(a.content) : undefined);
    const meta: Record<string, unknown> = { source: 'agent' };
    if (kind) meta.kind = kind;
    if (title) meta.title = title;
    if (chapterId) meta.chapterId = chapterId;
    const retainSource = kind && kind !== 'summary';
    const source = retainSource ? (a.source || ctx.rawInput) : a.source;
    const id = ctx.store.getState().addBlock(type, pos, a.content, { size: { ...size }, meta, source });
    ctx.effects.created.push(id);
    let relation: Relation | undefined;
    if (parent) {
      const structural = isStructuralRoot(parentKind, tmpl) || isStructuralSection(parentKind, tmpl)
        || parentKind === 'book' || parentKind === 'chapter';
      relation = a.relation ?? (structural ? 'contains' : (kind && KIND_RELATION[kind]) || 'relates-to');
      ctx.store.getState().addConnection(parent.id, id, { relation, select: false });
      ctx.effects.links.push({ from: parent.id, to: id, relation });
    }
    const where = parent ? ` → ${label(parent, s.book)}` : '';
    ctx.effects.log.push(`Added ${label(ctx.store.getState().blocks[id], s.book)}${where}`);
    const res: ToolResult = { ok: true, id: shortId(id), parentId: parent ? shortId(parent.id) : null, relation: relation ?? null };
    if (warnings.length) res.warnings = warnings;
    return res;
  },

  connect: (a, ctx) => {
    const s = ctx.store.getState();
    const from = resolveRef(a.fromId, s.blocks);
    const to = resolveRef(a.toId, s.blocks);
    if (!from) return notFound('fromId', a.fromId);
    if (!to) return notFound('toId', a.toId);
    if (from === to) return { ok: false, error: 'cannot connect a node to itself' };
    const existing = s.connections.find((c) => (c.sourceId === from && c.targetId === to) || (c.sourceId === to && c.targetId === from));
    if (existing) {
      if (a.relation && existing.relation !== 'contains' && existing.relation !== a.relation) {
        s.updateConnection(existing.id, { relation: a.relation, label: a.label });
        return { ok: true, updated: true, relation: a.relation };
      }
      return { ok: true, existing: true, relation: existing.relation ?? null };
    }
    const relation = a.relation ?? 'relates-to';
    s.addConnection(from, to, { relation, label: a.label, select: false });
    ctx.effects.links.push({ from, to, relation });
    ctx.effects.log.push(`Linked ${label(s.blocks[from])} —${relation}→ ${label(s.blocks[to])}`);
    return { ok: true, relation };
  },

  update_block: (a, ctx) => {
    const s = ctx.store.getState();
    const id = resolveRef(a.id, s.blocks);
    if (!id) return notFound('id', a.id);
    const b = s.blocks[id]!;
    let content = b.content;
    let skipped = false;
    if (a.content !== undefined) content = a.content;
    if (a.append) {
      if (b.content.includes(a.append) || similarity(a.append, b.content) > 0.9) skipped = true;
      else content = content ? `${content}\n\n${a.append}` : a.append;
    }
    const meta = { ...b.meta };
    if (a.title) meta.title = a.title;
    if (a.kind) meta.kind = a.kind;
    const incoming = a.source || (a.append || a.content !== undefined ? ctx.rawInput : undefined);
    const source = mergeSource(b.source, incoming);
    s.updateBlock(id, { content, meta, ...(source ? { source } : {}) });
    ctx.effects.updated.push(id);
    ctx.effects.log.push(a.append ? `Added to ${label(ctx.store.getState().blocks[id])}` : `Updated ${label(ctx.store.getState().blocks[id])}`);
    return skipped ? { ok: true, note: 'append skipped: text already present' } : { ok: true };
  },

  delete_block: (a, ctx) => {
    const s = ctx.store.getState();
    const id = resolveRef(a.id, s.blocks);
    if (!id) return notFound('id', a.id);
    const name = label(s.blocks[id]);
    // Agent turns snapshot once per turn, so no per-delete snapshot here.
    s.deleteBlock(id, { undoable: false });
    ctx.effects.deleted.push(id);
    ctx.effects.log.push(`Deleted ${name}`);
    return { ok: true };
  },

  move_block: (a, ctx) => {
    const s = ctx.store.getState();
    const id = resolveRef(a.id, s.blocks);
    if (!id) return notFound('id', a.id);
    s.moveBlock(id, { x: a.x, y: a.y });
    ctx.effects.updated.push(id);
    return { ok: true };
  },

  auto_layout: (a, ctx) => {
    const s = ctx.store.getState();
    let root: string | undefined;
    if (a.rootId) {
      const r = resolveRef(a.rootId, s.blocks);
      if (!r) return notFound('rootId', a.rootId);
      root = r;
    }
    const n = s.autoLayout(root, a.direction ?? 'LR');
    ctx.effects.laidOut = true;
    return { ok: true, moved: n };
  },

  set_current_chapter: (a, ctx) => {
    const { id, created } = findOrCreateChapter(ctx, a.chapter, a.title);
    ctx.store.getState().setBook({ currentChapterId: id });
    const b = ctx.store.getState().blocks[id];
    const book = ctx.store.getState().book;
    ctx.effects.log.push(created
      ? `New ${sectionLabelFor(book)} ${label(b, book)}`
      : `Now in ${label(b, book)}`);
    return { ok: true, id: shortId(id), created };
  },

  upsert_summary: (a, ctx) => {
    const s = ctx.store.getState();
    const tmpl = tmplOf(ctx);
    let target: string;
    if (a.scope === 'book') {
      target = ensureRoot(ctx);
    } else {
      const refStr = a.chapterId ?? s.book.currentChapterId ?? '';
      const ch = refStr ? resolveRef(refStr, s.blocks) : null;
      const kind = ch ? (s.blocks[ch]?.meta.kind as NoteKind | undefined) : undefined;
      if (!ch || !isStructuralSection(kind, tmpl)) return notFound('chapterId', refStr || '(none)');
      target = ch;
    }
    const summaryOf = a.scope === 'book' ? 'book' : target;
    const st = ctx.store.getState();
    const existing = Object.values(st.blocks).find((b) => b.meta.kind === 'summary' && b.meta.summaryOf === summaryOf);
    const title = a.title || (a.scope === 'book'
      ? `${rootLabelFor(st.book)} summary`
      : `${nodeTitle(st.blocks[target]!)} — summary`);
    if (existing) {
      st.updateBlock(existing.id, { content: a.content, meta: { ...existing.meta, title } });
      ctx.effects.updated.push(existing.id);
      ctx.effects.log.push(`Refreshed ${title}`);
      return { ok: true, id: shortId(existing.id), updated: true };
    }
    const size = KIND_META.summary.size;
    const pos = placeUnder(ctx, target, size);
    const meta: Record<string, unknown> = { kind: 'summary', title, summaryOf, source: 'agent' };
    if (a.scope === 'chapter') meta.chapterId = target;
    const id = st.addBlock('text', pos, a.content, { size: { ...size }, meta });
    ctx.store.getState().addConnection(target, id, { relation: 'summarizes', select: false });
    ctx.effects.created.push(id);
    ctx.effects.log.push(`Added ${title}`);
    return { ok: true, id: shortId(id), created: true };
  },

  focus_block: (a, ctx) => {
    const s = ctx.store.getState();
    const id = resolveRef(a.id, s.blocks);
    if (!id) return notFound('id', a.id);
    s.selectBlock(id);
    ctx.effects.focus = id;
    return { ok: true };
  },

  reply: (a, ctx) => {
    const short = a.text.length <= 140 && !a.text.includes('\n');
    if (short && !a.asNode) {
      ctx.effects.toasts.push(a.text);
      return { ok: true, shown: 'toast' };
    }
    const s = ctx.store.getState();
    const about = a.aboutId ? resolveRef(a.aboutId, s.blocks) : null;
    const size = KIND_META.answer.size;
    const pos = placeUnder(ctx, about, size);
    const title = deriveTitle(a.text, 50);
    const id = s.addBlock('text', pos, a.text, { size: { ...size }, meta: { kind: 'answer', title, source: 'agent' } });
    if (about) ctx.store.getState().addConnection(about, id, { relation: 'answers', select: false });
    ctx.effects.created.push(id);
    ctx.effects.log.push(`Answered${about ? ` on ${label(s.blocks[about])}` : ''}`);
    return { ok: true, shown: 'node', id: shortId(id) };
  },
};

export { SHORT_ID_LEN };
