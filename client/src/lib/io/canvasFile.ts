import { z } from 'zod';
import type { Block, BookState, CanvasViewport, Connection } from '@/types';
import { generateId } from '@/lib/utils';

/**
 * `.canvasgpt.json` — portable, versioned canvas file (see docs/CANVAS_FILE_FORMAT.md).
 * Everything needed to resume: blocks (incl. drawings as data URLs in content),
 * block order, typed connections, viewport and agent/book state. Never secrets.
 */
export const CANVAS_FORMAT = 'canvasgpt';
export const WORKSPACE_FORMAT = 'canvasgpt-workspace';
export const CURRENT_SCHEMA_VERSION = 1;
export const FILE_EXTENSION = '.canvasgpt.json';
/** Refuse files larger than this before parsing (drawings are inline, so allow a lot). */
export const MAX_IMPORT_BYTES = 50 * 1024 * 1024;

export const APP_VERSION: string = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';

export interface CanvasPayload {
  blocks: Record<string, Block>;
  blockOrder: string[];
  connections: Connection[];
  viewport: CanvasViewport;
}

export interface AgentPayload {
  book: BookState;
}

export interface CanvasFileV1 {
  format: typeof CANVAS_FORMAT;
  schemaVersion: 1;
  exportedAt: string;
  appVersion: string;
  name?: string;
  /** True when only a selection was exported. */
  partial?: boolean;
  canvas: CanvasPayload;
  agent: AgentPayload;
}
export type CanvasFile = CanvasFileV1;

// ─────────────────────────── validation ───────────────────────────

const finite = z.number().finite();
const blockSchema = z.object({
  id: z.string().min(1),
  type: z.enum(['text', 'code', 'note', 'diagram', 'table', 'drawing']),
  position: z.object({ x: finite, y: finite }),
  size: z.object({ width: finite.positive(), height: finite.positive() }),
  content: z.string(),
  meta: z.record(z.unknown()),
  collapsed: z.boolean().optional(),
  source: z.string().optional(),
  createdAt: finite,
  updatedAt: finite,
}).passthrough();

const connectionSchema = z.object({
  id: z.string().min(1),
  sourceId: z.string().min(1),
  targetId: z.string().min(1),
  relation: z.string().optional(),
  label: z.string().optional(),
}).passthrough();

const bookSchema = z.object({
  rootId: z.string().nullable(),
  currentChapterId: z.string().nullable(),
  notesSinceSynthesis: z.number().int().nonnegative(),
  title: z.string().optional(),
  author: z.string().optional(),
  lastSynthesisAt: z.number().optional(),
  templateId: z.enum(['book', 'research', 'notes']).optional(),
  canvasTitle: z.string().optional(),
  labels: z.record(z.string()).optional(),
});

export const canvasPayloadSchema = z.object({
  blocks: z.record(blockSchema),
  blockOrder: z.array(z.string()),
  connections: z.array(connectionSchema),
  viewport: z.object({ x: finite, y: finite, zoom: finite.positive() }),
});

const agentSchema = z.object({ book: bookSchema });

const canvasFileV1Schema = z.object({
  format: z.literal(CANVAS_FORMAT),
  schemaVersion: z.literal(1),
  exportedAt: z.string(),
  appVersion: z.string(),
  name: z.string().optional(),
  partial: z.boolean().optional(),
  canvas: canvasPayloadSchema,
  agent: agentSchema,
});

export const EMPTY_BOOK_STATE: BookState = {
  rootId: null,
  currentChapterId: null,
  notesSinceSynthesis: 0,
  templateId: 'book',
};

/** Semantic checks zod can't express. Returns an error string or null; may repair benign issues in place. */
export function checkCanvasIntegrity(c: CanvasPayload, agent?: AgentPayload): string | null {
  for (const [key, b] of Object.entries(c.blocks)) {
    if (b.id !== key) return `block key "${key}" does not match its id "${b.id}"`;
  }
  const seenConn = new Set<string>();
  for (const conn of c.connections) {
    if (seenConn.has(conn.id)) return `duplicate connection id "${conn.id}"`;
    seenConn.add(conn.id);
    if (!c.blocks[conn.sourceId] || !c.blocks[conn.targetId]) return `connection "${conn.id}" points to a missing block`;
  }
  // blockOrder is a z-order hint: drop unknown ids, append missing ones.
  const order = c.blockOrder.filter((id, i, a) => c.blocks[id] && a.indexOf(id) === i);
  for (const id of Object.keys(c.blocks)) if (!order.includes(id)) order.push(id);
  c.blockOrder = order;
  if (agent) {
    if (agent.book.rootId && !c.blocks[agent.book.rootId]) agent.book.rootId = null;
    if (agent.book.currentChapterId && !c.blocks[agent.book.currentChapterId]) agent.book.currentChapterId = null;
  }
  return null;
}

// ─────────────────────────── migrations ───────────────────────────

type AnyObj = Record<string, unknown>;

/**
 * Upgrade steps keyed by the version they upgrade *from* (n → n+1). v1 is the
 * current schema, so migrating a v1 file is the identity. Version 0 is the pre-export IndexedDB snapshot shape
 * (`{version:1,lastActive,blocks,blockOrder,connections,viewport,book?}` with no
 * `format`), so an old raw save can be imported too.
 */
export const CANVAS_MIGRATIONS: Record<number, (f: AnyObj) => AnyObj> = {
  0: (f) => ({
    format: CANVAS_FORMAT,
    schemaVersion: 1,
    exportedAt: new Date(typeof f.lastActive === 'number' ? f.lastActive : Date.now()).toISOString(),
    appVersion: 'legacy',
    canvas: { blocks: f.blocks, blockOrder: f.blockOrder, connections: f.connections ?? [], viewport: f.viewport ?? { x: 0, y: 0, zoom: 1 } },
    agent: { book: { ...EMPTY_BOOK_STATE, ...(f.book as AnyObj | undefined) } },
  }),
};

/** v1 is current: identity. Kept explicit so future steps slot in as 1 → 2. */
export const IDENTITY_V1 = (f: AnyObj) => f;

export function detectVersion(raw: AnyObj): number {
  if (raw.format === undefined && raw.blocks && Array.isArray(raw.blockOrder)) return 0;
  return typeof raw.schemaVersion === 'number' ? raw.schemaVersion : NaN;
}

export function migrate(
  raw: AnyObj,
  migrations: Record<number, (f: AnyObj) => AnyObj> = CANVAS_MIGRATIONS,
  current = CURRENT_SCHEMA_VERSION,
): { ok: true; value: AnyObj; from: number } | { ok: false; error: string } {
  let v = detectVersion(raw);
  const from = v;
  if (!Number.isInteger(v) || v < 0) return { ok: false, error: 'missing or invalid schemaVersion' };
  if (v > current) return { ok: false, error: `file is from a newer version (schema ${v}); update CanvasGPT to open it` };
  let f = raw;
  while (v < current) {
    const step = migrations[v];
    if (!step) return { ok: false, error: `no migration from schema ${v}` };
    f = step(f);
    v = typeof f.schemaVersion === 'number' ? f.schemaVersion : v + 1;
  }
  return { ok: true, value: v === 1 ? IDENTITY_V1(f) : f, from };
}

// ─────────────────────────── build / parse ───────────────────────────

export interface CanvasSource {
  blocks: Record<string, Block>;
  blockOrder: string[];
  connections: Connection[];
  viewport: CanvasViewport;
  book: BookState;
}

/** Whole canvas, or only `selection` (connections kept only if both ends are selected). */
export function buildCanvasFile(src: CanvasSource, opts: { selection?: string[]; name?: string; now?: Date } = {}): CanvasFile {
  const sel = opts.selection?.length ? new Set(opts.selection.filter((id) => src.blocks[id])) : null;
  const ids = sel ? src.blockOrder.filter((id) => sel.has(id)) : src.blockOrder.filter((id) => src.blocks[id]);
  const keep = new Set(ids);
  // Include blocks that are missing from blockOrder (defensive).
  if (!sel) Object.keys(src.blocks).forEach((id) => { if (!keep.has(id)) { keep.add(id); ids.push(id); } });
  const blocks: Record<string, Block> = {};
  ids.forEach((id) => { blocks[id] = structuredClone(src.blocks[id]!); });
  const connections = src.connections.filter((c) => keep.has(c.sourceId) && keep.has(c.targetId)).map((c) => ({ ...c }));
  const book: BookState = { ...EMPTY_BOOK_STATE, ...structuredClone(src.book) };
  if (book.rootId && !keep.has(book.rootId)) book.rootId = null;
  if (book.currentChapterId && !keep.has(book.currentChapterId)) book.currentChapterId = null;
  const file: CanvasFile = {
    format: CANVAS_FORMAT,
    schemaVersion: 1,
    exportedAt: (opts.now ?? new Date()).toISOString(),
    appVersion: APP_VERSION,
    canvas: { blocks, blockOrder: ids, connections, viewport: { ...src.viewport } },
    agent: { book },
  };
  if (opts.name) file.name = opts.name;
  if (sel) file.partial = true;
  return file;
}

export const serializeFile = (f: unknown) => JSON.stringify(f, null, 2);

export type ParseResult<T> = { ok: true; file: T; migratedFrom: number } | { ok: false; error: string };

export function parseJson(text: string): { ok: true; value: AnyObj } | { ok: false; error: string } {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, error: 'not valid JSON' }; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'not a CanvasGPT file' };
  return { ok: true, value: raw as AnyObj };
}

function zodMsg(e: z.ZodError) {
  const i = e.issues[0]!;
  return `${i.path.join('.') || 'file'}: ${i.message}${e.issues.length > 1 ? ` (+${e.issues.length - 1} more)` : ''}`;
}

export function parseCanvasObject(raw: AnyObj): ParseResult<CanvasFile> {
  if (raw.format !== undefined && raw.format !== CANVAS_FORMAT) return { ok: false, error: `unexpected format "${String(raw.format)}"` };
  const m = migrate(raw);
  if (!m.ok) return m;
  const checked = canvasFileV1Schema.safeParse(m.value);
  if (!checked.success) return { ok: false, error: `invalid file: ${zodMsg(checked.error)}` };
  const file = checked.data as unknown as CanvasFile;
  const bad = checkCanvasIntegrity(file.canvas, file.agent);
  if (bad) return { ok: false, error: `invalid file: ${bad}` };
  return { ok: true, file, migratedFrom: m.from };
}

export function parseCanvasFile(text: string): ParseResult<CanvasFile> {
  const j = parseJson(text);
  return j.ok ? parseCanvasObject(j.value) : j;
}

// ─────────────────────────── merge remap ───────────────────────────

export interface Bounds { minX: number; minY: number; maxX: number; maxY: number }

export function boundsOf(blocks: Iterable<Block>): Bounds | null {
  let b: Bounds | null = null;
  for (const x of blocks) {
    const r = { minX: x.position.x, minY: x.position.y, maxX: x.position.x + x.size.width, maxY: x.position.y + x.size.height };
    b = b ? { minX: Math.min(b.minX, r.minX), minY: Math.min(b.minY, r.minY), maxX: Math.max(b.maxX, r.maxX), maxY: Math.max(b.maxY, r.maxY) } : r;
  }
  return b;
}

export const MERGE_GAP = 160;

/**
 * Fresh ids for every block and connection, with meta references (chapterId…)
 * rewritten, and content offset to the right of `existing` (top-aligned).
 */
export function remapForMerge(payload: CanvasPayload, book: BookState, existing: Iterable<Block>, idGen: () => string = generateId) {
  const map = new Map<string, string>();
  Object.keys(payload.blocks).forEach((id) => map.set(id, idGen()));
  const target = boundsOf(existing);
  const src = boundsOf(Object.values(payload.blocks));
  const dx = target && src ? target.maxX + MERGE_GAP - src.minX : 0;
  const dy = target && src ? target.minY - src.minY : 0;
  const blocks: Record<string, Block> = {};
  for (const [old, b] of Object.entries(payload.blocks)) {
    const id = map.get(old)!;
    const meta = structuredClone(b.meta);
    for (const [k, v] of Object.entries(meta)) if (typeof v === 'string' && map.has(v)) meta[k] = map.get(v)!;
    blocks[id] = { ...structuredClone(b), id, meta, position: { x: b.position.x + dx, y: b.position.y + dy } };
  }
  const connections = payload.connections.map((c) => ({ ...c, id: idGen(), sourceId: map.get(c.sourceId)!, targetId: map.get(c.targetId)! }));
  const blockOrder = payload.blockOrder.map((id) => map.get(id)!).filter(Boolean);
  const remappedBook: BookState = {
    ...book,
    rootId: book.rootId ? map.get(book.rootId) ?? null : null,
    currentChapterId: book.currentChapterId ? map.get(book.currentChapterId) ?? null : null,
  };
  return { blocks, connections, blockOrder, book: remappedBook, idMap: map, offset: { dx, dy } };
}

// ─────────────────────────── filenames / download ───────────────────────────

export function slugify(s: string) {
  return s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').replace(/-+/g, '-').slice(0, 60) || 'canvas';
}

export function defaultFilename(base: string | undefined, suffix = '', now = new Date(), ext = FILE_EXTENSION) {
  const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return `${slugify(base || 'canvas')}${suffix ? `-${suffix}` : ''}-${d}${ext}`;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadText(text: string, filename: string) {
  downloadBlob(new Blob([text], { type: 'application/json' }), filename);
}
