import type { Block, Connection } from '@/types';
import { KIND_META, isNoteKind } from '@/lib/notes/kinds';
import { FONTS, hexToRgb, type FontKey } from './fonts';
import { buildOutline, type Outline } from './outline';
import { atomKeys, parseBody, type Atom } from './body';
import { displayTitle, genericLabel, isGenericTitled, needsRichText, sanitize } from './text';

/**
 * Linear reading layout. A canvas becomes a flat list of rows (one text line,
 * image, table row, …), which are then poured onto A4 pages with keep-together
 * and widow/orphan rules. Pure: it only needs a text measurer, so it is
 * unit-tested in node. Drawing lives in render.ts.
 */
export interface Measurer {
  /** Wrap text to `widthMm` in the given font; always returns at least one line. */
  wrap(text: string, widthMm: number, font: FontKey): string[];
}

export interface FlowOptions {
  /** Title block (title, author, date, count) at the top of page 1. */
  cover: boolean;
  header: boolean;
  pageNumbers: boolean;
  /** "At a glance" and per-chapter summaries. */
  glance: boolean;
  /** Append one page with a scaled snapshot of the canvas. */
  mapOverview: boolean;
}

export const PAGE = { w: 210, h: 297 };
const MARGIN_X = 22;

export interface Row {
  k: 'line' | 'image' | 'toc' | 'seealso' | 'table' | 'map';
  font?: FontKey;
  text?: string;
  x: number;
  w: number;
  h: number;
  spaceBefore: number;
  /** Keep this row on the same page as the next one. */
  keepNext: boolean;
  pageBreakBefore?: boolean;
  /** Records the page this row lands on (for the table of contents and "See also"). */
  anchor?: string;
  marker?: { kind: 'bullet' | 'text'; text?: string; x: number };
  bar?: boolean;
  codeBg?: { padTop: number; padBottom: number };
  accent?: [number, number, number];
  underline?: boolean;
  spaced?: boolean;
  imageId?: string;
  toc?: { key: string; level: 1 | 2; title: string };
  seeAlso?: { ids: string[]; titles: string[] };
  table?: { cells: string[][]; head: boolean; colW: number };
}

export interface PlacedRow { row: Row; y: number }
export interface FlowPage { number: number; rows: PlacedRow[] }

export interface PdfFlow {
  pages: FlowPage[];
  /** Anchor key → 1-based page number. */
  anchors: Record<string, number>;
  outline: Outline;
  noteTitles: Record<string, string>;
  content: { x: number; y: number; w: number; h: number };
  options: FlowOptions;
  title: string;
  noteCount: number;
}

export interface FlowInput {
  blocks: Record<string, Block>;
  connections: Connection[];
  scopeIds: string[];
  rootId?: string | null;
  bookTitle?: string;
  author?: string;
  canvasName?: string;
  /** Already formatted, e.g. "5 December 2026". */
  dateLabel: string;
  options: FlowOptions;
  /** height / width of the rendered image for diagram and drawing blocks. */
  imageAspect: Record<string, number>;
  measure: Measurer;
}

const SEE_ALSO_PLACEHOLDER = '(p. 000)';

export function buildFlow(input: FlowInput): PdfFlow {
  const { blocks, measure, options, imageAspect } = input;
  const outline = buildOutline({
    blocks, connections: input.connections, scopeIds: input.scopeIds, rootId: input.rootId,
    bookTitle: input.bookTitle, author: input.author, canvasName: input.canvasName,
  });
  const top = options.header ? 26 : 20;
  const bottom = PAGE.h - (options.pageNumbers ? 24 : 18);
  const content = { x: MARGIN_X, y: top, w: PAGE.w - MARGIN_X * 2, h: bottom - top };
  const W = content.w;
  const L = content.x;
  const noteTitles: Record<string, string> = {};
  for (const id of outline.order) noteTitles[id] = displayTitle(blocks[id]!);

  const rows: Row[] = [];
  const textRows = (font: FontKey, text: string, x: number, w: number, extra: Partial<Row> = {}, firstSpace = 0): Row[] => {
    const src = needsRichText(text) ? text : sanitize(text);
    const lines = measure.wrap(src, w, font);
    const rs: Row[] = lines.map((t, i) => ({
      k: 'line', font, text: t, x, w, h: FONTS[font].lead, spaceBefore: i === 0 ? firstSpace : 0, keepNext: false, ...extra,
    }));
    return rs;
  };
  /** Orphan/widow control: never one line alone at the foot or the top of a page. */
  const guard = (rs: Row[]) => {
    if (rs.length >= 2) rs[0]!.keepNext = true;
    if (rs.length >= 3) rs[rs.length - 2]!.keepNext = true;
    return rs;
  };
  const heading = (font: 'h2' | 'h3', text: string, anchor: string | undefined, space: number, underline = false): Row[] => {
    const rs = textRows(font, text, L, W, { keepNext: true });
    rs[0]!.spaceBefore = space;
    if (anchor) rs[0]!.anchor = anchor;
    if (underline) { const last = rs[rs.length - 1]!; last.underline = true; last.h += 3; }
    return rs;
  };

  // ───────── atoms → rows ─────────
  const atomRows = (atoms: Atom[], firstGap: number): Row[] => {
    const out: Row[] = [];
    atoms.forEach((a, idx) => {
      const first = idx === 0;
      if (a.t === 'p') {
        const quote = a.style === 'quote';
        const font: FontKey = a.style === 'sub' ? 'sub' : quote ? 'quote' : 'body';
        const gap = first ? firstGap : a.style === 'sub' ? 3.6 : a.gapBefore ? 3.4 : 1.2;
        const rs = textRows(font, a.text, quote ? L + 5 : L, quote ? W - 5 : W, quote ? { bar: true } : {}, gap);
        if (a.style === 'sub') rs.forEach((r) => { r.keepNext = true; }); else guard(rs);
        out.push(...rs);
      } else if (a.t === 'li') {
        const indent = a.depth * 6;
        const tx = L + indent + 5.5;
        const rs = textRows('body', a.text, tx, W - indent - 5.5, {}, first ? firstGap : a.gapBefore ? 3 : 1.1);
        rs[0]!.marker = a.marker ? { kind: 'text', text: a.marker, x: L + indent } : { kind: 'bullet', x: L + indent + 1.2 };
        guard(rs);
        out.push(...rs);
      } else if (a.t === 'code') {
        const rs: Row[] = [];
        for (const line of a.lines) {
          const src = needsRichText(line) ? line : sanitize(line);
          for (const t of measure.wrap(src || ' ', W - 6, 'code')) {
            rs.push({ k: 'line', font: 'code', text: t, x: L + 3, w: W - 6, h: FONTS.code.lead, spaceBefore: 0, keepNext: false });
          }
        }
        if (rs.length) {
          const padT = 1.4; const padB = 1.4;
          rs.forEach((r) => { r.codeBg = { padTop: 0, padBottom: 0 }; });
          rs[0]!.spaceBefore = first ? firstGap : 3.2;
          rs[0]!.h += padT; rs[0]!.codeBg = { padTop: padT, padBottom: 0 };
          const last = rs[rs.length - 1]!;
          last.h += padB; last.codeBg = { padTop: last === rs[0] ? padT : 0, padBottom: padB };
          guard(rs);
          out.push(...rs);
        }
      } else if (a.t === 'table') {
        const cols = Math.max(1, ...a.rows.map((r) => r.length));
        const colW = W / cols;
        a.rows.forEach((r, ri) => {
          const head = ri === 0 && a.rows.length > 1;
          const font: FontKey = head ? 'cellHead' : 'cell';
          const cells = Array.from({ length: cols }, (_, ci) => {
            const t = r[ci] ?? '';
            return measure.wrap(needsRichText(t) ? t : sanitize(t), colW - 3.4, font);
          });
          const lines = Math.max(1, ...cells.map((c) => c.length));
          out.push({
            k: 'table', x: L, w: W, h: lines * FONTS[font].lead + 2.6, spaceBefore: ri === 0 ? (first ? firstGap : 3.2) : 0,
            keepNext: ri === 0 && a.rows.length > 1, table: { cells, head, colW },
          });
        });
      }
    });
    return out;
  };

  const blockAtoms = (b: Block, seen?: Set<string>): Atom[] => {
    const title = displayTitle(b);
    const isNote = isNoteKind(b.meta.kind);
    let atoms = parseBody(b, { title, kind: isNote ? (b.meta.kind as string) : undefined, seen });
    if (b.type === 'diagram' && !imageAspect[b.id] && b.content.trim()) {
      atoms = [{ t: 'code', lines: b.content.split('\n') }];
    }
    return atoms;
  };

  // ───────── notes ─────────
  const noteRows = (id: string, firstInSection: boolean): Row[] => {
    const b = blocks[id]!;
    const kind = b.meta.kind;
    const label = isNoteKind(kind) ? KIND_META[kind].label : genericLabel(b);
    const accent = hexToRgb(isNoteKind(kind) ? KIND_META[kind].color : undefined);
    const generic = isGenericTitled(b);
    const title = id === outline.rootId ? 'About this book' : displayTitle(b);
    const rs: Row[] = [];
    const gapTop = firstInSection ? 4 : 9;
    if (label) {
      rs.push({
        k: 'line', font: 'kicker', text: sanitize(label).toUpperCase(), x: L, w: W, h: FONTS.kicker.lead, spaceBefore: gapTop,
        keepNext: true, anchor: `note:${id}`, accent, spaced: true,
      });
    }
    if (!generic) {
      const t = heading('h3', title, label ? undefined : `note:${id}`, label ? 0.4 : gapTop);
      rs.push(...t);
    }
    const bodyStart = rs.length;
    const atoms = blockAtoms(b);
    rs.push(...atomRows(atoms, label || !generic ? 1.6 : 0));
    const ratio = imageAspect[id];
    if ((b.type === 'diagram' || b.type === 'drawing') && ratio) {
      const maxH = content.h * 0.55;
      let w = W; let h = w * ratio;
      if (h > maxH) { h = maxH; w = h / ratio; }
      rs.push({ k: 'image', x: L + (W - w) / 2, w, h, spaceBefore: rs.length > bodyStart ? 3 : 1.8, keepNext: false, imageId: id });
    }
    const see = outline.seeAlso[id];
    if (see?.length) {
      const titles = see.map((x) => (noteTitles[x]!.length > 56 ? `${noteTitles[x]!.slice(0, 53).trimEnd()}...` : noteTitles[x]!));
      const measureText = `See also: ${titles.map((t) => `${t} ${SEE_ALSO_PLACEHOLDER}`).join('  \u00B7  ')}`;
      const n = measure.wrap(needsRichText(measureText) ? measureText : sanitize(measureText), W, 'seealso').length;
      if (rs.length) rs[rs.length - 1]!.keepNext = true;
      rs.push({ k: 'seealso', x: L, w: W, h: n * FONTS.seealso.lead, spaceBefore: 2.6, keepNext: false, seeAlso: { ids: see, titles } });
    }
    if (rs.length === 0) return rs;
    // Short notes stay on one page; longer ones may split, but never leave the heading stranded.
    const height = rs.reduce((s, r, i) => s + r.h + (i ? r.spaceBefore : 0), 0);
    if (height < content.h / 3) rs.slice(0, -1).forEach((r) => { r.keepNext = true; });
    return rs;
  };

  // ───────── document ─────────
  const noteCount = outline.order.length;
  const seen = new Set<string>();
  const glanceAtoms: Atom[][] = [];
  if (options.glance) {
    for (const id of outline.glanceIds) {
      const atoms = parseBody(blocks[id]!, { title: displayTitle(blocks[id]!), kind: 'summary' });
      if (atoms.length) { glanceAtoms.push(atoms); atomKeys(atoms).forEach((k) => seen.add(k)); }
    }
  }
  const chapterSummaries = new Map<string, Atom[][]>();
  if (options.glance) {
    for (const s of outline.sections) {
      const list: Atom[][] = [];
      for (const id of s.summaryIds) {
        const atoms = parseBody(blocks[id]!, { title: displayTitle(blocks[id]!), kind: 'summary', seen });
        if (atoms.length) list.push(atoms);
      }
      if (list.length) chapterSummaries.set(s.key, list);
    }
  }

  // Title block
  if (options.cover) {
    const t = textRows('h1', outline.title, L, W, { keepNext: true });
    const last = t[t.length - 1]!;
    last.underline = true; last.h += 4;
    rows.push(...t);
    if (outline.author) rows.push(...textRows('h3', `by ${outline.author}`, L, W, {}, 3));
    rows.push(...textRows('meta', `Study notes  \u00B7  ${input.dateLabel}  \u00B7  ${noteCount} note${noteCount === 1 ? '' : 's'}`, L, W, {}, outline.author ? 1 : 3));
  }

  // Table of contents
  const sectionsShown = outline.sections.filter((s) => s.kind === 'chapter' || s.noteIds.length);
  const wantToc = noteCount > 8 || outline.sections.filter((s) => s.kind === 'chapter').length > 1;
  if (wantToc) {
    rows.push(...heading('h3', 'Contents', undefined, options.cover ? 14 : 0));
    rows[rows.length - 1]!.keepNext = true;
    const entries: { key: string; level: 1 | 2; title: string }[] = [];
    if (glanceAtoms.length) entries.push({ key: 'glance', level: 1, title: 'At a glance' });
    for (const s of sectionsShown) {
      entries.push({ key: `sec:${s.key}`, level: 1, title: s.title });
      if (noteCount <= 60) for (const id of s.noteIds) entries.push({ key: `note:${id}`, level: 2, title: noteTitles[id]! });
    }
    if (options.mapOverview) entries.push({ key: 'map', level: 1, title: 'Map overview' });
    entries.forEach((e, i) => {
      const font: FontKey = e.level === 1 ? 'toc1' : 'toc2';
      const x = L + (e.level - 1) * 6;
      const w = W - (e.level - 1) * 6;
      const lines = measure.wrap(needsRichText(e.title) ? e.title : sanitize(e.title), w - 14, font);
      const text = lines.length > 1 ? `${lines[0]!.replace(/\s+\S*$/, '')}...` : lines[0]!;
      rows.push({
        k: 'toc', font, text, x, w, h: FONTS[font].lead, spaceBefore: i === 0 ? 2.4 : e.level === 1 ? 1.8 : 0.2, keepNext: false,
        toc: { key: e.key, level: e.level, title: text },
      });
    });
  }

  // At a glance
  const sectionHeadSpace = (hasContent: boolean) => (hasContent ? 13 : 0);
  if (glanceAtoms.length) {
    rows.push(...heading('h2', 'At a glance', 'glance', sectionHeadSpace(rows.length > 0), true));
    glanceAtoms.forEach((atoms, i) => rows.push(...atomRows(atoms, i === 0 ? 2.4 : 4)));
  }

  // Sections
  for (const s of sectionsShown) {
    rows.push(...heading('h2', s.title, `sec:${s.key}`, sectionHeadSpace(rows.length > 0), true));
    const sums = chapterSummaries.get(s.key);
    if (sums) {
      sums.forEach((atoms, i) => {
        const kicker: Row = {
          k: 'line', font: 'kicker', text: 'CHAPTER SUMMARY', x: L, w: W, h: FONTS.kicker.lead, spaceBefore: i === 0 ? 2.4 : 5,
          keepNext: true, accent: hexToRgb(KIND_META.summary.color), spaced: true,
        };
        const body = atomRows(atoms, 1.6);
        rows.push(kicker, ...body);
      });
    }
    s.noteIds.forEach((id, i) => rows.push(...noteRows(id, i === 0 && !sums)));
  }

  // Map overview (one page)
  if (options.mapOverview) {
    const h = heading('h2', 'Map overview', 'map', 0, true);
    h[0]!.pageBreakBefore = true;
    rows.push(...h);
    const hint = textRows('meta', 'The canvas as laid out on screen: boxes are notes, lines are links.', L, W, {}, 1);
    rows.push(...hint);
    const used = h.reduce((s, r) => s + r.h, 0) + hint.reduce((s, r) => s + r.h, 0) + 6;
    rows.push({ k: 'map', x: L, w: W, h: content.h - used - 2, spaceBefore: 3, keepNext: false });
  }

  const { pages, anchors } = paginate(rows, content.y, content.y + content.h);
  return { pages, anchors, outline, noteTitles, content, options, title: outline.title, noteCount };
}

export function paginate(rows: Row[], top: number, bottom: number): { pages: FlowPage[]; anchors: Record<string, number> } {
  const pages: FlowPage[] = [{ number: 1, rows: [] }];
  const idxOf = new Map<PlacedRow, number>();
  let y = top;
  let pageStart = 0;
  const cur = () => pages[pages.length - 1]!;
  const newPage = () => { pages.push({ number: pages.length + 1, rows: [] }); y = top; };
  for (let i = 0; i < rows.length;) {
    const r = rows[i]!;
    const atTop = cur().rows.length === 0;
    if (r.pageBreakBefore && !atTop) { newPage(); pageStart = i; continue; }
    const gap = atTop ? 0 : r.spaceBefore;
    if (!atTop && y + gap + r.h > bottom + 1e-6) {
      let j = i;
      while (j > pageStart && rows[j - 1]!.keepNext) j--;
      if (j <= pageStart) j = i; // the keep-together chain is longer than a page: break here
      const page = cur();
      page.rows = page.rows.filter((p) => (idxOf.get(p) ?? 0) < j);
      newPage();
      pageStart = j;
      i = j;
      continue;
    }
    const p: PlacedRow = { row: r, y: y + gap };
    idxOf.set(p, i);
    cur().rows.push(p);
    y += gap + r.h;
    i++;
  }
  if (pages.length > 1 && cur().rows.length === 0) pages.pop();
  const anchors: Record<string, number> = {};
  for (const pg of pages) for (const p of pg.rows) if (p.row.anchor && anchors[p.row.anchor] === undefined) anchors[p.row.anchor] = pg.number;
  return { pages, anchors };
}

/** The "See also" line with real page numbers (layout reserved room for the widest ones). */
export function seeAlsoText(row: Row, flow: Pick<PdfFlow, 'anchors'>): string {
  const sa = row.seeAlso!;
  return `See also: ${sa.ids.map((id, i) => {
    const p = flow.anchors[`note:${id}`];
    return p ? `${sa.titles[i]} (p. ${p})` : sa.titles[i];
  }).join('  \u00B7  ')}`;
}
