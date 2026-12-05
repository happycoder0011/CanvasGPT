import { jsPDF } from 'jspdf';
import type { Block, Connection } from '@/types';
import { KIND_META, RELATION_COLORS, isNoteKind } from '@/lib/notes/kinds';
import { ACCENT, FONTS, hexToRgb, type FontKey } from './fonts';
import { buildFlow, PAGE, seeAlsoText, type FlowOptions, type Measurer, type PdfFlow, type Row } from './flow';
import { displayTitle, needsRichText, sanitize } from './text';
import { sizeSvgForPng, svgDimensions } from './svgPng';
import { canvasWrap, rasterizeLine } from './richText';

/**
 * jsPDF renderer for the linear study-notes layout in flow.ts. Latin-1 text is
 * real, selectable vector text (Helvetica / Courier); lines with Hindi, emoji
 * etc. are rasterised with the browser's fonts. Diagrams and drawings are PNGs.
 */
export interface PdfExportOptions extends FlowOptions {
  scope: 'canvas' | 'selection';
}

export const DEFAULT_PDF_OPTIONS: PdfExportOptions = {
  scope: 'canvas', cover: true, header: true, pageNumbers: true, glance: true, mapOverview: false,
};

function setFont(doc: jsPDF, key: FontKey, color?: [number, number, number]) {
  const f = FONTS[key];
  doc.setFont(f.family, f.style);
  doc.setFontSize(f.size);
  doc.setTextColor(...(color ?? f.color));
}

const richStyle = (key: FontKey): 'normal' | 'bold' | 'italic' => FONTS[key].style;

export function jsPdfMeasurer(doc: jsPDF): Measurer {
  return {
    wrap(text, widthMm, font) {
      const w = Math.max(widthMm, 5);
      if (needsRichText(text)) return canvasWrap(text, w, FONTS[font].size, richStyle(font));
      setFont(doc, font);
      const lines = doc.splitTextToSize(text, w) as string[];
      return lines.length ? lines : [''];
    },
  };
}

// ─────────────────────────── images ───────────────────────────

export interface ImageAsset { dataUrl: string; aspect: number }

async function svgToPng(svg: string, scale = 2): Promise<ImageAsset | null> {
  const { w, h } = svgDimensions(svg);
  const sized = sizeSvgForPng(svg, w, h);
  const blob = new Blob([sized], { type: 'image/svg+xml;charset=utf-8' });
  const src = URL.createObjectURL(blob);
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('svg load failed')); img.src = src; });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.ceil(w * scale));
    canvas.height = Math.max(1, Math.ceil(h * scale));
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    try { return { dataUrl: canvas.toDataURL('image/png'), aspect: h / w }; } catch { return null; }
  } finally {
    URL.revokeObjectURL(src);
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(message)), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function imageAspect(dataUrl: string): Promise<number> {
  const img = new Image();
  await new Promise<void>((res) => { img.onload = () => res(); img.onerror = () => res(); img.src = dataUrl; });
  return img.naturalWidth ? img.naturalHeight / img.naturalWidth : 0.6;
}

/** Mermaid → SVG (light theme, no HTML labels so the canvas isn't tainted) → PNG; drawings pass through. */
export async function prepareImages(blocks: Block[]): Promise<Record<string, ImageAsset>> {
  const out: Record<string, ImageAsset> = {};
  const diagrams = blocks.filter((b) => b.type === 'diagram' && b.content.trim());
  if (diagrams.length) {
    const mermaid = (await import('mermaid')).default;
    mermaid.initialize({ startOnLoad: false, theme: 'default', securityLevel: 'strict', htmlLabels: false, flowchart: { htmlLabels: false } });
    for (const [i, b] of diagrams.entries()) {
      try {
        const { svg } = await withTimeout(
          mermaid.render(`pdf-mmd-${i}-${b.id.replace(/[^\w]/g, '') || 'd'}`, b.content),
          8000,
          'mermaid render timed out',
        );
        const png = await withTimeout(svgToPng(svg), 5000, 'diagram raster timed out');
        if (png) out[b.id] = png;
      } catch { /* invalid or unloadable diagram: falls back to its source text */ }
    }
    // Restore the app's dark theme for on-canvas diagrams.
    mermaid.initialize({ startOnLoad: false, theme: 'dark', htmlLabels: true, flowchart: { htmlLabels: true } });
  }
  for (const b of blocks) {
    if (b.type === 'drawing' && b.content.startsWith('data:image/')) out[b.id] = { dataUrl: b.content, aspect: await imageAspect(b.content) };
  }
  return out;
}

// ─────────────────────────── drawing ───────────────────────────

function drawText(doc: jsPDF, text: string, font: FontKey, x: number, top: number, w: number, h: number, color?: [number, number, number], pad = 0) {
  const f = FONTS[font];
  const c = color ?? f.color;
  if (needsRichText(text)) {
    const png = rasterizeLine(text, w, Math.max(1, h - pad), f.size, c, f.style);
    if (png) {
      try { doc.addImage(png, 'PNG', x, top + pad, w, Math.max(1, h - pad), undefined, 'FAST'); return; } catch { /* fall through to Latin-1 */ }
    }
  }
  setFont(doc, font, color);
  doc.text(sanitize(text), x, top + pad + f.lead * 0.74);
}

function drawRow(doc: jsPDF, row: Row, y: number, flow: PdfFlow, images: Record<string, ImageAsset>, measure: Measurer, map: MapInput) {
  if (row.k === 'line') {
    const f = FONTS[row.font!];
    if (row.codeBg) {
      doc.setFillColor(244, 246, 250);
      doc.rect(row.x - 3, y, row.w + 6, row.h, 'F');
    }
    if (row.bar) {
      doc.setFillColor(196, 186, 226);
      doc.rect(row.x - 3.2, y, 0.8, row.h, 'F');
    }
    if (row.marker) {
      if (row.marker.kind === 'bullet') {
        doc.setFillColor(...f.color);
        doc.circle(row.marker.x, y + f.lead * 0.5, 0.6, 'F');
      } else {
        setFont(doc, 'body');
        doc.text(sanitize(row.marker.text ?? ''), row.marker.x, y + f.lead * 0.74);
      }
    }
    const pad = row.codeBg?.padTop ?? 0;
    if (row.spaced) {
      setFont(doc, row.font!, row.accent);
      doc.text(sanitize(row.text ?? ''), row.x, y + f.lead * 0.74, { charSpace: 0.45 });
    } else {
      drawText(doc, row.text ?? '', row.font!, row.x, y, row.w, f.lead + pad, row.accent, pad);
    }
    if (row.underline) {
      doc.setDrawColor(...ACCENT);
      doc.setLineWidth(0.7);
      doc.line(row.x, y + row.h - 1.4, row.x + 18, y + row.h - 1.4);
    }
  } else if (row.k === 'image') {
    const img = images[row.imageId!];
    if (img) { try { doc.addImage(img.dataUrl, 'PNG', row.x, y, row.w, row.h, undefined, 'FAST'); } catch { /* skip bad image */ } }
  } else if (row.k === 'toc') {
    const f = FONTS[row.font!];
    const page = flow.anchors[row.toc!.key];
    drawText(doc, row.text ?? '', row.font!, row.x, y, row.w - 14, f.lead);
    if (page) {
      setFont(doc, row.font!);
      const num = String(page);
      const numW = doc.getTextWidth(num);
      doc.text(num, row.x + row.w, y + f.lead * 0.74, { align: 'right' });
      const titleW = needsRichText(row.text ?? '') ? Math.min(row.w - 14, (row.text ?? '').length * f.size * 0.2) : doc.getTextWidth(sanitize(row.text ?? ''));
      setFont(doc, 'small');
      const dotW = doc.getTextWidth('.') + 1.4;
      const avail = row.w - numW - titleW - 6;
      const n = Math.floor(avail / dotW);
      if (n > 2) doc.text('.'.repeat(n), row.x + titleW + 2.5, y + f.lead * 0.74, { charSpace: 1.4 });
    }
  } else if (row.k === 'seealso') {
    const f = FONTS.seealso;
    const text = seeAlsoText(row, flow);
    const lines = measure.wrap(needsRichText(text) ? text : sanitize(text), row.w, 'seealso').slice(0, Math.round(row.h / f.lead));
    lines.forEach((t, i) => drawText(doc, t, 'seealso', row.x, y + i * f.lead, row.w, f.lead));
  } else if (row.k === 'table') {
    const t = row.table!;
    const font: FontKey = t.head ? 'cellHead' : 'cell';
    const f = FONTS[font];
    t.cells.forEach((lines, ci) => lines.forEach((ln, li) => drawText(doc, ln, font, row.x + ci * t.colW + 1.7, y + 1.3 + li * f.lead, t.colW - 3.4, f.lead)));
    doc.setDrawColor(t.head ? 150 : 222, t.head ? 154 : 225, t.head ? 170 : 234);
    doc.setLineWidth(t.head ? 0.4 : 0.2);
    doc.line(row.x, y + row.h, row.x + row.w, y + row.h);
  } else if (row.k === 'map') {
    drawMap(doc, row, y, map);
  }
}

// ─────────────────────────── map overview ───────────────────────────

interface MapInput { blocks: Record<string, Block>; connections: Connection[]; scopeIds: string[] }

function drawMap(doc: jsPDF, row: Row, y: number, m: MapInput) {
  const ids = m.scopeIds.filter((id) => m.blocks[id]);
  if (!ids.length) return;
  let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
  for (const id of ids) {
    const b = m.blocks[id]!;
    minX = Math.min(minX, b.position.x); minY = Math.min(minY, b.position.y);
    maxX = Math.max(maxX, b.position.x + b.size.width); maxY = Math.max(maxY, b.position.y + b.size.height);
  }
  const bw = Math.max(1, maxX - minX); const bh = Math.max(1, maxY - minY);
  const s = Math.min(row.w / bw, row.h / bh);
  const ox = row.x + (row.w - bw * s) / 2; const oy = y + (row.h - bh * s) / 2;
  const rect = (id: string) => {
    const b = m.blocks[id]!;
    return { x: ox + (b.position.x - minX) * s, y: oy + (b.position.y - minY) * s, w: b.size.width * s, h: b.size.height * s };
  };
  const scope = new Set(ids);
  doc.setLineWidth(0.25);
  for (const c of m.connections) {
    if (!scope.has(c.sourceId) || !scope.has(c.targetId)) continue;
    const a = rect(c.sourceId); const b = rect(c.targetId);
    const [r, g, bl] = hexToRgb(c.relation ? RELATION_COLORS[c.relation] : undefined, [160, 150, 200]);
    doc.setDrawColor(r, g, bl);
    doc.line(a.x + a.w / 2, a.y + a.h / 2, b.x + b.w / 2, b.y + b.h / 2);
  }
  for (const id of ids) {
    const b = m.blocks[id]!;
    const r = rect(id);
    const kind = b.meta.kind;
    const [cr, cg, cb] = hexToRgb(isNoteKind(kind) ? KIND_META[kind].color : undefined, [148, 163, 184]);
    doc.setFillColor(252, 252, 254);
    doc.setDrawColor(cr, cg, cb);
    doc.setLineWidth(0.35);
    doc.roundedRect(r.x, r.y, r.w, r.h, 0.8, 0.8, 'FD');
    const pt = Math.min(8, (13 * s) / 0.3528);
    if (pt >= 3.2 && r.w > 6) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(pt);
      doc.setTextColor(40, 44, 58);
      const lines = doc.splitTextToSize(sanitize(displayTitle(b)), Math.max(3, r.w - 2)) as string[];
      const room = Math.max(1, Math.floor((r.h - 1.5) / (pt * 0.3528 * 1.25)));
      lines.slice(0, room).forEach((t, i) => doc.text(t, r.x + 1, r.y + 1.2 + pt * 0.3528 * 0.9 + i * pt * 0.3528 * 1.25));
    }
  }
}

// ─────────────────────────── document ───────────────────────────

export interface RenderInput {
  blocks: Record<string, Block>;
  connections: Connection[];
  scopeIds: string[];
  book: { rootId: string | null; title?: string; author?: string };
  canvasName?: string;
  options: PdfExportOptions;
  images?: Record<string, ImageAsset>;
  now?: Date;
}

export function renderPdf(input: RenderInput): { doc: jsPDF; flow: PdfFlow } {
  const o = input.options;
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4', compress: true });
  const images = input.images ?? {};
  const imageAspect: Record<string, number> = {};
  Object.entries(images).forEach(([k, v]) => { imageAspect[k] = v.aspect; });
  const measure = jsPdfMeasurer(doc);
  const dateLabel = (input.now ?? new Date()).toLocaleDateString('en-GB', { year: 'numeric', month: 'long', day: 'numeric' });
  const flow = buildFlow({
    blocks: input.blocks, connections: input.connections, scopeIds: input.scopeIds,
    rootId: input.book.rootId, bookTitle: input.book.title, author: input.book.author, canvasName: input.canvasName,
    dateLabel, options: o, imageAspect, measure,
  });
  doc.setProperties({ title: sanitize(flow.title), subject: 'CanvasGPT study notes', creator: 'CanvasGPT' });
  const map: MapInput = { blocks: input.blocks, connections: input.connections, scopeIds: input.scopeIds };
  const total = flow.pages.length;
  const { x: L, w: W } = flow.content;

  flow.pages.forEach((page, i) => {
    if (i > 0) doc.addPage('a4', 'portrait');
    if (o.header && !(i === 0 && o.cover)) {
      setFont(doc, 'small');
      const t = measure.wrap(sanitize(flow.title), W - 40, 'small')[0] ?? '';
      doc.text(t, L, 14);
      doc.text(dateLabel, L + W, 14, { align: 'right' });
      doc.setDrawColor(226, 229, 237);
      doc.setLineWidth(0.2);
      doc.line(L, 16.2, L + W, 16.2);
    }
    if (o.pageNumbers) {
      setFont(doc, 'small');
      doc.text(`${page.number} / ${total}`, PAGE.w / 2, PAGE.h - 13, { align: 'center' });
    }
    for (const p of page.rows) drawRow(doc, p.row, p.y, flow, images, measure, map);
  });
  return { doc, flow };
}
