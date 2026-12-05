/**
 * Paper layout for PDF export. Pure and deterministic: it takes the canvas
 * graph plus a text measurer and returns pages of positioned boxes (mm).
 * Rendering (jsPDF) lives in render.ts.
 *
 * 1. Group by graph structure: overview (book root + book-level nodes), then
 *    each chapter's subtree in chapter order, then other connected clusters,
 *    then loose notes. Inside a group, depth-first in spatial reading order.
 * 2. Flow top-to-bottom through N columns per A4 page (2 portrait, 3 landscape).
 *    A group that fits in one column never straddles a column break.
 * 3. Long nodes split by lines into continuation fragments; images scale to fit.
 * 4. Edges become arrows when both ends land on the same page; every semantic
 *    edge is also listed as a "→ relation: Title (p.N)" reference line.
 */
import type { Block, Connection } from '@/types';
import { KIND_META, isNoteKind } from '@/lib/notes/kinds';

export type Orientation = 'portrait' | 'landscape';
export type LineStyle = 'body' | 'bold' | 'code' | 'ref' | 'quote';

export interface Line { text: string; style: LineStyle; /** Last wrapped line of a reference: target node id (fill in its page). */ refTo?: string; /** Unsanitised text when Unicode was stripped from `text`. */ raw?: string }

export interface Measurer {
  /** Wrap text into lines that fit `widthMm` in the given style. */
  wrap(text: string, widthMm: number, style: LineStyle | 'title'): string[];
  lineHeight(style: LineStyle | 'title'): number;
}

export interface PdfLayoutOptions {
  orientation: Orientation;
  marginMm?: number;
  columns?: number;
  gapMm?: number;
  header?: boolean;
  pageNumbers?: boolean;
  cover?: boolean;
  /** Image aspect ratios (height / width) for drawing and diagram nodes, by block id. */
  imageAspect?: Record<string, number>;
}

export interface Box { x: number; y: number; w: number; h: number }

export interface PlacedFragment extends Box {
  kind: 'node';
  nodeId: string;
  groupId: string;
  part: number;
  parts: number;
  title: string;
  /** Unicode title when it differs from the Latin-1 `title`. */
  rawTitle?: string;
  kindLabel: string;
  color: string;
  depth: number;
  /** Line range [from, to) into the node's `lines`. */
  from: number;
  to: number;
  /** Wrapped lines of this fragment (refs carry a "(see p.000)" placeholder; see refLabel). */
  lines: Line[];
  image?: { aspect: number; box: Box };
}

export interface PlacedHeader extends Box { kind: 'group'; groupId: string; title: string }

export interface Arrow { from: string; to: string; relation: string; fromBox: Box; toBox: Box }

export interface PdfPage {
  number: number;
  cover: boolean;
  items: (PlacedFragment | PlacedHeader)[];
  arrows: Arrow[];
}

export interface NodeDoc { id: string; title: string; rawTitle?: string; kindLabel: string; color: string; lines: Line[]; refEdges: { to: string; relation: string }[]; isImage: boolean }

export interface PdfLayout {
  pageSize: { w: number; h: number };
  content: Box;
  columns: number;
  pages: PdfPage[];
  nodes: Record<string, NodeDoc>;
  groups: { id: string; title: string; nodeIds: string[] }[];
  /** First page each node appears on. */
  pageOf: Record<string, number>;
  cover?: { title: string; author?: string; summaryId?: string };
}

export const A4 = { w: 210, h: 297 };
const HEADER_H = 7;
const FOOTER_H = 7;
const CARD_PAD = 2.4;
export const CARD_HEAD = 9;
const CARD_GAP = 3.2;
const GROUP_HEAD = 9;
const INDENT = 4;
const MAX_INDENT_DEPTH = 3;
const MIN_SPLIT_LINES = 3;
const COVER_HEAD = 62;

// ───────────────────────── content → lines ─────────────────────────

export function needsRichText(s: string): boolean {
  return /[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/.test(s);
}

/** Typographic punctuation only; keeps Hindi, emoji and other Unicode. */
export function normalizeText(s: string): string {
  return s
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/\u2192/g, '->').replace(/\u2190/g, '<-')
    .replace(/[\u2022\u25CF]/g, '-')
    .replace(/[ \t]+$/g, '');
}

/** Latin-1 text safe for jsPDF's built-in Helvetica / Courier. */
export function sanitize(s: string): string {
  return normalizeText(s)
    // Keep Latin-1; drop emoji and other glyphs the standard PDF fonts cannot draw.
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
}

function styledLine(src: string, style: LineStyle): Line {
  const raw = normalizeText(src);
  const text = sanitize(src);
  if (needsRichText(raw) && raw.trim()) return { text: text || ' ', style, raw };
  return { text: text || (style === 'code' ? ' ' : ''), style };
}

function inlineMd(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_m, a, b) => a ?? b)
    .replace(/(^|[^*])\*([^*\n]+)\*/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    // KaTeX: keep the TeX source readable (documented limitation).
    .replace(/\$\$([^$]+)\$\$/g, '$1').replace(/\$([^$\n]+)\$/g, '$1');
}

/** Markdown-ish content → logical lines with a style (not yet wrapped). */
export function contentToLines(b: Block): Line[] {
  const out: Line[] = [];
  if (b.type === 'code') {
    b.content.split('\n').forEach((l) => out.push(styledLine(l.replace(/\t/g, '  '), 'code')));
    return out;
  }
  if (b.type === 'drawing' || b.type === 'diagram') return out;
  let inFence = false;
  for (const raw of b.content.split('\n')) {
    if (/^\s*```/.test(raw)) { inFence = !inFence; continue; }
    if (inFence) { out.push(styledLine(raw, 'code')); continue; }
    const l = raw.trimEnd();
    if (!l.trim()) { if (out.length && out[out.length - 1]!.text !== '') out.push({ text: '', style: 'body' }); continue; }
    if (/^\s*\|?\s*:?-{2,}/.test(l) && /\|/.test(l)) continue; // table separator
    if (/^\s*\|.*\|\s*$/.test(l)) {
      out.push(styledLine(l.trim().replace(/^\||\|$/g, '').split('|').map((c) => inlineMd(c.trim())).join('  |  '), 'code'));
      continue;
    }
    const h = /^\s*#{1,6}\s+(.*)$/.exec(l);
    if (h) { out.push(styledLine(inlineMd(h[1]!), 'bold')); continue; }
    const q = /^\s*>\s?(.*)$/.exec(l);
    if (q) { out.push(styledLine(inlineMd(q[1]!), 'quote')); continue; }
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l);
    if (li) {
      const bullet = /\d/.test(li[2]!) ? li[2]! : '-';
      out.push(styledLine(`${'  '.repeat(Math.min(3, Math.floor(li[1]!.length / 2)))}${bullet} ${inlineMd(li[3]!)}`, 'body'));
      continue;
    }
    out.push(styledLine(inlineMd(l.trim()), b.meta.kind === 'quote' ? 'quote' : 'body'));
  }
  while (out.length && out[out.length - 1]!.text === '') out.pop();
  return out;
}

/** Human title source: never a data-URL or raw mermaid header. */
export function nodeTitleSource(b: Block): string {
  if (typeof b.meta.title === 'string' && b.meta.title.trim()) return inlineMd(b.meta.title.trim());
  if (b.type === 'drawing' || b.content.startsWith('data:image/')) return 'Drawing';
  if (b.type === 'diagram') return 'Diagram';
  if (b.type === 'table' && !b.content.trim()) return 'Table';
  const t = (b.content.split('\n').find((l) => l.trim() && !l.trim().startsWith('data:image/')) ?? '').replace(/^#+\s*/, '');
  return inlineMd(t);
}

export function nodeTitleOf(b: Block): string {
  return sanitize(nodeTitleSource(b)).slice(0, 90) || `(${b.type})`;
}

export function nodeRawTitleOf(b: Block): string | undefined {
  const src = nodeTitleSource(b);
  return needsRichText(src) ? normalizeText(src).slice(0, 90) : undefined;
}

function kindInfo(b: Block) {
  const k = b.meta.kind;
  if (isNoteKind(k)) return { label: KIND_META[k].label, color: KIND_META[k].color };
  const fallback: Record<string, string> = { text: '#94a3b8', code: '#22d3ee', note: '#facc15', diagram: '#a78bfa', table: '#60a5fa', drawing: '#f472b6' };
  return { label: b.type[0]!.toUpperCase() + b.type.slice(1), color: fallback[b.type] ?? '#94a3b8' };
}

// ───────────────────────── grouping ─────────────────────────

interface Group { id: string; title: string; nodes: { id: string; depth: number }[] }

function readingOrder(a: Block, b: Block) {
  return a.position.y - b.position.y || a.position.x - b.position.x;
}

export function groupNodes(blocks: Record<string, Block>, connections: Connection[], ids: string[], rootId?: string | null): Group[] {
  const inScope = new Set(ids);
  const out = new Map<string, string[]>();
  const inc = new Map<string, string[]>();
  for (const c of connections) {
    if (!inScope.has(c.sourceId) || !inScope.has(c.targetId) || c.sourceId === c.targetId) continue;
    (out.get(c.sourceId) ?? out.set(c.sourceId, []).get(c.sourceId)!).push(c.targetId);
    (inc.get(c.targetId) ?? inc.set(c.targetId, []).get(c.targetId)!).push(c.sourceId);
  }
  const kids = (id: string) => (out.get(id) ?? []).map((x) => blocks[x]!).sort(readingOrder).map((b) => b.id);
  const assigned = new Set<string>();
  const groups: Group[] = [];
  const isChapter = (id: string) => blocks[id]?.meta.kind === 'chapter';

  const collect = (head: string, stopAtChapters: boolean) => {
    const nodes: { id: string; depth: number }[] = [];
    const walk = (id: string, depth: number) => {
      if (assigned.has(id)) return;
      assigned.add(id);
      nodes.push({ id, depth });
      for (const k of kids(id)) {
        if (stopAtChapters && isChapter(k)) continue;
        walk(k, depth + 1);
      }
    };
    walk(head, 0);
    return nodes;
  };

  // 1. Overview: book root and its non-chapter subtree (incl. book summary).
  const root = rootId && inScope.has(rootId) ? rootId : ids.find((id) => blocks[id]?.meta.kind === 'book');
  if (root) groups.push({ id: 'overview', title: nodeTitleOf(blocks[root]!), nodes: collect(root, true) });

  // 2. Chapters in order.
  const chapters = ids.filter(isChapter).map((id) => blocks[id]!).sort((a, b) =>
    ((a.meta.order as number | undefined) ?? 1e9) - ((b.meta.order as number | undefined) ?? 1e9) || readingOrder(a, b));
  for (const ch of chapters) {
    if (assigned.has(ch.id)) continue;
    groups.push({ id: `ch:${ch.id}`, title: nodeTitleOf(ch), nodes: collect(ch.id, true) });
  }

  // 3. Other connected clusters (undirected components), headed by a source node.
  const remaining = ids.filter((id) => !assigned.has(id)).map((id) => blocks[id]!).sort(readingOrder);
  const loose: { id: string; depth: number }[] = [];
  const seen = new Set<string>();
  for (const b of remaining) {
    if (seen.has(b.id)) continue;
    const comp: string[] = [];
    const stack = [b.id];
    while (stack.length) {
      const x = stack.pop()!;
      if (seen.has(x) || assigned.has(x)) continue;
      seen.add(x);
      comp.push(x);
      [...(out.get(x) ?? []), ...(inc.get(x) ?? [])].forEach((y) => { if (!seen.has(y) && !assigned.has(y)) stack.push(y); });
    }
    if (comp.length === 1) { loose.push({ id: comp[0]!, depth: 0 }); assigned.add(comp[0]!); continue; }
    const heads = comp.filter((x) => !(inc.get(x) ?? []).some((p) => comp.includes(p))).map((x) => blocks[x]!).sort(readingOrder);
    const order = heads.length ? heads.map((h) => h.id) : [comp.map((x) => blocks[x]!).sort(readingOrder)[0]!.id];
    const nodes: { id: string; depth: number }[] = [];
    for (const h of order) nodes.push(...collect(h, false));
    comp.filter((x) => !assigned.has(x)).forEach((x) => { assigned.add(x); nodes.push({ id: x, depth: 0 }); });
    groups.push({ id: `cl:${order[0]}`, title: nodeTitleOf(blocks[order[0]!]!), nodes });
  }
  if (loose.length) groups.push({ id: 'loose', title: 'Loose notes', nodes: loose });
  return groups;
}

// ───────────────────────── pagination ─────────────────────────

export function layoutPdf(
  blocks: Record<string, Block>,
  connections: Connection[],
  scopeIds: string[],
  measure: Measurer,
  opts: PdfLayoutOptions,
  meta: { rootId?: string | null; title?: string; author?: string } = {},
): PdfLayout {
  const page = opts.orientation === 'portrait' ? A4 : { w: A4.h, h: A4.w };
  const margin = opts.marginMm ?? 14;
  const top = margin + (opts.header ? HEADER_H : 0);
  const bottom = page.h - margin - (opts.pageNumbers ? FOOTER_H : 0);
  const content: Box = { x: margin, y: top, w: page.w - margin * 2, h: bottom - top };
  const columns = opts.columns ?? (opts.orientation === 'portrait' ? 2 : 3);
  const gap = opts.gapMm ?? 6;
  const colW = (content.w - gap * (columns - 1)) / columns;
  const ids = scopeIds.filter((id) => blocks[id]);
  const scope = new Set(ids);

  const groups = groupNodes(blocks, connections, ids, meta.rootId);
  const groupOf = new Map<string, string>();
  groups.forEach((g) => g.nodes.forEach((n) => groupOf.set(n.id, g.id)));

  // Node docs (lines before wrapping) and the edges we print as references.
  const nodes: Record<string, NodeDoc> = {};
  for (const id of ids) {
    const b = blocks[id]!;
    const k = kindInfo(b);
    const title = nodeTitleOf(b);
    const rawTitle = nodeRawTitleOf(b);
    const hasImage = !!opts.imageAspect?.[id];
    let lines = contentToLines(b);
    // If a mermaid diagram failed to rasterise, print the source instead of an empty box.
    if (b.type === 'diagram' && !hasImage && b.content.trim()) {
      lines = b.content.split('\n').map((l) => styledLine(l, 'code'));
    }
    // Don't repeat the title as the first body line (e.g. "# Atomic Habits").
    const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
    const titleKey = rawTitle || title;
    if (lines[0] && (norm(lines[0].text) === norm(title) || (lines[0].raw && norm(lines[0].raw) === norm(titleKey)))) {
      lines.shift();
      if (lines[0]?.text === '') lines.shift();
    }
    nodes[id] = { id, title, rawTitle, kindLabel: k.label, color: k.color, lines, refEdges: [], isImage: hasImage };
  }
  for (const c of connections) {
    if (!scope.has(c.sourceId) || !scope.has(c.targetId) || c.sourceId === c.targetId) continue;
    const structural = (c.relation ?? 'contains') === 'contains' && groupOf.get(c.sourceId) === groupOf.get(c.targetId);
    if (!structural) nodes[c.sourceId]!.refEdges.push({ to: c.targetId, relation: c.label || c.relation || 'link' });
  }

  // Cover: book summary node (if any) is placed on the cover, full width, once.
  const rootId = meta.rootId && scope.has(meta.rootId) ? meta.rootId : groups[0]?.id === 'overview' ? groups[0].nodes[0]!.id : null;
  const summaryId = ids.find((id) => blocks[id]!.meta.kind === 'summary' && (blocks[id]!.meta.scope === 'book' || !blocks[id]!.meta.chapterId));
  const cover = opts.cover
    ? { title: sanitize(meta.title || (rootId ? nodeTitleOf(blocks[rootId]!) : 'Canvas')), author: meta.author ? sanitize(meta.author) : undefined, summaryId }
    : undefined;

  // Wrapped lines per node for a given width (cached).
  const wrapCache = new Map<string, Line[]>();
  const refText = (r: { to: string; relation: string }) => `-> ${r.relation}: ${nodes[r.to]!.title} (see p.000)`;
  const wrapped = (id: string, w: number): Line[] => {
    const key = `${id}@${w.toFixed(2)}`;
    const hit = wrapCache.get(key);
    if (hit) return hit;
    const inner = w - CARD_PAD * 2;
    const res: Line[] = [];
    for (const l of nodes[id]!.lines) {
      if (l.text === '' && !l.raw) { res.push(l); continue; }
      const src = l.raw || l.text;
      measure.wrap(src, l.style === 'quote' ? inner - 3 : inner, l.style).forEach((t) => {
        const piece: Line = { text: sanitize(t) || (l.raw ? ' ' : t), style: l.style };
        if (l.raw && needsRichText(t)) piece.raw = t;
        res.push(piece);
      });
    }
    for (const r of nodes[id]!.refEdges) {
      const parts = measure.wrap(refText(r), inner, 'ref');
      parts.forEach((t, i) => res.push(i === parts.length - 1 ? { text: t, style: 'ref', refTo: r.to } : { text: t, style: 'ref' }));
    }
    wrapCache.set(key, res);
    return res;
  };
  const lh = (s: LineStyle) => (s === 'body' || s === 'quote' ? measure.lineHeight('body') : measure.lineHeight(s));
  const linesH = (ls: Line[], a: number, b: number) => { let h = 0; for (let i = a; i < b; i++) h += ls[i]!.text === '' ? measure.lineHeight('body') * 0.5 : lh(ls[i]!.style); return h; };
  const titleH = (id: string, w: number) => measure.wrap(nodes[id]!.rawTitle || nodes[id]!.title, w - CARD_PAD * 2, 'title').length * measure.lineHeight('title');
  const headH = (id: string, w: number) => CARD_HEAD + titleH(id, w);
  const imageH = (id: string, w: number, maxH: number) => Math.min((opts.imageAspect?.[id] ?? 0.6) * (w - CARD_PAD * 2), maxH);

  // Layout state.
  const pages: PdfPage[] = [];
  const pageOf: Record<string, number> = {};
  let pIdx = -1;
  let col = 0;
  let y = 0;
  let colTop = content.y;
  let colX = content.x;
  let colWidth = colW;
  let colBottom = content.y + content.h;

  /** While placing the cover summary, every page is one full-width column. */
  let fullWidth = false;
  const newPage = (isCover = false) => {
    pages.push({ number: pages.length + 1, cover: isCover, items: [], arrows: [] });
    pIdx = pages.length - 1;
    col = 0;
    colTop = isCover ? content.y + COVER_HEAD : content.y;
    colX = content.x;
    colWidth = isCover || fullWidth ? content.w : colW;
    colBottom = content.y + content.h;
    y = colTop;
  };
  const nextColumn = () => {
    if (pages[pIdx]!.cover || fullWidth || col + 1 >= columns) { newPage(); return; }
    col++;
    colX = content.x + col * (colW + gap);
    y = colTop;
  };
  const remaining = () => colBottom - y;
  const colH = () => colBottom - colTop;

  const nodeHeight = (id: string, depth: number) => {
    const w = colWidth - Math.min(depth, MAX_INDENT_DEPTH) * INDENT;
    const ls = wrapped(id, w);
    const img = nodes[id]!.isImage ? imageH(id, w, colH() * 0.7) + 2 : 0;
    return headH(id, w) + img + linesH(ls, 0, ls.length) + CARD_PAD * 2;
  };

  const placeNode = (id: string, depth: number, groupId: string) => {
    const indent = Math.min(depth, MAX_INDENT_DEPTH) * INDENT;
    const w = colWidth - indent;
    const ls = wrapped(id, w);
    const n = nodes[id]!;
    const frags: PlacedFragment[] = [];
    let from = 0;
    let part = 0;
    while (from < ls.length || part === 0) {
      const head = part === 0 ? headH(id, w) : CARD_HEAD;
      let img = 0;
      if (part === 0 && n.isImage) {
        img = imageH(id, w, colH() - head - CARD_PAD * 2 - 2);
        if (head + img + CARD_PAD * 2 + 2 > remaining() && y > colTop) { nextColumn(); continue; }
        img = Math.min(img, Math.max(10, remaining() - head - CARD_PAD * 2 - 2));
      }
      const avail = remaining() - head - (img ? img + 2 : 0) - CARD_PAD * 2;
      // How many lines fit?
      let to = from;
      let acc = 0;
      while (to < ls.length) {
        const h = linesH(ls, to, to + 1);
        if (acc + h > avail + 1e-6) break;
        acc += h;
        to++;
      }
      const restLines = ls.length - to;
      const tooFew = to - from < Math.min(MIN_SPLIT_LINES, ls.length - from) || (restLines > 0 && restLines < MIN_SPLIT_LINES && to - from < ls.length - from);
      if (to < ls.length && tooFew && y > colTop) { nextColumn(); continue; }
      if (to === from && from < ls.length) to = from + 1; // pathological: one line taller than a column
      let h = head + (img ? img + 2 : 0) + linesH(ls, from, to) + CARD_PAD * 2;
      if (h > remaining() + 1e-6 && y > colTop) { nextColumn(); continue; } // e.g. a header-only card at the very bottom
      if (h > remaining() + 1e-6 && img) { img = Math.max(5, img - (h - remaining())); h = head + img + 2 + linesH(ls, from, to) + CARD_PAD * 2; }
      const box: Box = { x: colX + indent, y, w, h };
      const frag: PlacedFragment = {
        kind: 'node', nodeId: id, groupId, part, parts: 0, title: n.title, rawTitle: n.rawTitle, kindLabel: n.kindLabel, color: n.color, depth,
        from, to, lines: ls.slice(from, to), ...box,
      };
      if (img) frag.image = { aspect: opts.imageAspect?.[id] ?? 0.6, box: { x: box.x + CARD_PAD, y: box.y + head, w: w - CARD_PAD * 2, h: img } };
      pages[pIdx]!.items.push(frag);
      if (part === 0) pageOf[id] = pages[pIdx]!.number;
      frags.push(frag);
      y += h + CARD_GAP;
      from = to;
      part++;
      if (from < ls.length) nextColumn();
      if (from >= ls.length) break;
    }
    frags.forEach((f) => { f.parts = frags.length; });
  };

  newPage(!!cover);
  if (cover?.summaryId) {
    fullWidth = true;
    placeNode(cover.summaryId, 0, 'cover');
    fullWidth = false;
    if (!pages[pIdx]!.cover) {
      // The summary spilled onto following pages full-width: columns on this page start below it.
      colTop = y;
      colWidth = colW;
      if (remaining() < 30) newPage();
    }
  }
  if (pages[pIdx]!.cover) newPage();

  for (const g of groups) {
    const members = g.nodes.filter((n) => n.id !== cover?.summaryId);
    if (members.length === 0) continue;
    const total = GROUP_HEAD + members.reduce((s, n) => s + nodeHeight(n.id, n.depth) + CARD_GAP, 0);
    const firstH = members[0] ? Math.min(nodeHeight(members[0].id, members[0].depth), headH(members[0].id, colWidth) + 3 * measure.lineHeight('body') + CARD_PAD * 2) : 0;
    // Keep the group in one column when it fits; otherwise at least keep header with its first node.
    if ((total <= colH() && total > remaining()) || GROUP_HEAD + firstH > remaining()) { if (y > colTop) nextColumn(); }
    pages[pIdx]!.items.push({ kind: 'group', groupId: g.id, title: g.title, x: colX, y, w: colWidth, h: GROUP_HEAD - 2 });
    y += GROUP_HEAD;
    for (const n of members) placeNode(n.id, n.depth, g.id);
  }

  // Arrows for edges whose endpoints start on the same page.
  const firstFrag = new Map<string, PlacedFragment>();
  pages.forEach((p) => p.items.forEach((it) => { if (it.kind === 'node' && it.part === 0) firstFrag.set(it.nodeId, it); }));
  for (const c of connections) {
    // Parent → child "contains" inside one group is already shown by grouping and indentation.
    if ((c.relation ?? 'contains') === 'contains' && groupOf.get(c.sourceId) === groupOf.get(c.targetId)) continue;
    const a = firstFrag.get(c.sourceId);
    const b = firstFrag.get(c.targetId);
    if (!a || !b || a === b || pageOf[c.sourceId] !== pageOf[c.targetId]) continue;
    pages[pageOf[c.sourceId]! - 1]!.arrows.push({ from: c.sourceId, to: c.targetId, relation: c.label || c.relation || 'link', fromBox: a, toBox: b });
  }

  return {
    pageSize: page, content, columns, pages, nodes,
    groups: groups.map((g) => ({ id: g.id, title: g.title, nodeIds: g.nodes.map((n) => n.id) })),
    pageOf, cover,
  };
}

/** Replace the "(see p.000)" placeholder on a reference line with the target's page. */
export function refLabel(layout: PdfLayout, line: Line, onPage: number): string {
  if (!line.refTo) return line.text;
  const p = layout.pageOf[line.refTo];
  return line.text.replace('(see p.000)', p === undefined ? '' : p === onPage ? '(this page)' : `(see p.${p})`);
}
