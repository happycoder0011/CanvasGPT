import { jsPDF } from 'jspdf';
import type { Block, Connection } from '@/types';
import { CARD_HEAD, layoutPdf, needsRichText, refLabel, sanitize, type Box, type Line, type LineStyle, type Measurer, type Orientation, type PdfLayout, type PlacedFragment } from './paginate';
import { sizeSvgForPng, svgDimensions } from './svgPng';
import { canvasWrap, rasterizeLine } from './richText';

/**
 * jsPDF renderer: real, selectable vector text in the standard Helvetica /
 * Courier fonts, measured with jsPDF's own metrics so pagination is exact.
 * Diagrams (mermaid) and drawings are embedded as PNG images.
 */
export interface PdfExportOptions {
  orientation: Orientation;
  scope: 'canvas' | 'selection';
  cover: boolean;
  header: boolean;
  pageNumbers: boolean;
}

const PT = 0.3528; // mm per point
type Style = LineStyle | 'title' | 'kind' | 'group' | 'small';
const FONT: Record<Style, { family: 'helvetica' | 'courier'; style: 'normal' | 'bold' | 'italic'; size: number; color: [number, number, number] }> = {
  title: { family: 'helvetica', style: 'bold', size: 9.5, color: [20, 24, 38] },
  body: { family: 'helvetica', style: 'normal', size: 8.5, color: [40, 44, 58] },
  bold: { family: 'helvetica', style: 'bold', size: 8.5, color: [30, 34, 48] },
  quote: { family: 'helvetica', style: 'italic', size: 8.5, color: [60, 50, 70] },
  code: { family: 'courier', style: 'normal', size: 7.5, color: [30, 40, 60] },
  ref: { family: 'helvetica', style: 'italic', size: 7.3, color: [90, 96, 120] },
  kind: { family: 'helvetica', style: 'bold', size: 6.5, color: [120, 120, 140] },
  group: { family: 'helvetica', style: 'bold', size: 11, color: [20, 24, 38] },
  small: { family: 'helvetica', style: 'normal', size: 7, color: [130, 134, 150] },
};

const lineHeightOf = (s: Style) => FONT[s].size * PT * (s === 'code' ? 1.3 : 1.32);

function setFont(doc: jsPDF, s: Style) {
  const f = FONT[s];
  doc.setFont(f.family, f.style);
  doc.setFontSize(f.size);
  doc.setTextColor(...f.color);
}

export function jsPdfMeasurer(doc: jsPDF): Measurer {
  return {
    wrap(text, widthMm, style) {
      if (needsRichText(text)) {
        const st = style === 'title' || style === 'bold' ? 'bold' as const
          : style === 'quote' || style === 'ref' ? 'italic' as const : 'normal' as const;
        return canvasWrap(text, Math.max(widthMm, 5), FONT[style].size, st);
      }
      setFont(doc, style);
      const lines = doc.splitTextToSize(text, Math.max(widthMm, 5)) as string[];
      return lines.length ? lines : [''];
    },
    lineHeight: (s) => lineHeightOf(s),
  };
}

function hex(c: string): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(c);
  if (!m) return [148, 163, 184];
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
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

function drawStyledText(doc: jsPDF, text: string, style: Style, x: number, top: number, widthMm: number, heightMm: number) {
  const f = FONT[style];
  const rich = needsRichText(text);
  if (rich) {
    const png = rasterizeLine(text, widthMm, heightMm, f.size, f.color, f.style);
    if (png) {
      try { doc.addImage(png, 'PNG', x, top + 0.2, widthMm, heightMm - 0.2, undefined, 'FAST'); return; } catch { /* fall through */ }
    }
  }
  setFont(doc, style);
  doc.text(sanitize(text), x, top + heightMm * 0.78);
}

function drawCard(doc: jsPDF, layout: PdfLayout, f: PlacedFragment, pageNo: number, images: Record<string, ImageAsset>) {
  const [r, g, b] = hex(f.color);
  doc.setDrawColor(215, 218, 228);
  doc.setFillColor(252, 252, 254);
  doc.setLineWidth(0.25);
  doc.roundedRect(f.x, f.y, f.w, f.h, 1.6, 1.6, 'FD');
  doc.setFillColor(r, g, b);
  doc.rect(f.x, f.y + 0.8, 1.1, f.h - 1.6, 'F');
  const pad = 2.4;
  setFont(doc, 'kind');
  doc.setTextColor(r, g, b);
  doc.text(sanitize(f.kindLabel.toUpperCase()) + (f.part > 0 ? '  (CONTINUED)' : f.parts > 1 ? `  (1/${f.parts})` : ''), f.x + pad + 0.6, f.y + 4.4);
  const titleLH = lineHeightOf('title');
  const titleSrc = (f.part === 0) ? (f.rawTitle || f.title) : '';
  const titleLines = titleSrc ? jsPdfMeasurer(doc).wrap(titleSrc, f.w - pad * 2, 'title') : [];
  titleLines.forEach((t, i) => {
    const ty = f.y + 6.3 + i * titleLH;
    drawStyledText(doc, t, 'title', f.x + pad + 0.6, ty, f.w - pad * 2, titleLH);
  });
  let y = f.y + CARD_HEAD + titleLines.length * titleLH; // mirrors paginate's head height
  if (f.image) {
    const img = images[f.nodeId];
    if (img) {
      const box = fit(f.image.box, img.aspect);
      try { doc.addImage(img.dataUrl, 'PNG', box.x, box.y, box.w, box.h, undefined, 'FAST'); } catch { /* skip bad image */ }
    }
    y = f.image.box.y + f.image.box.h + 2;
  }
  y += pad * 0.2;
  for (const line of f.lines) {
    const st: LineStyle = line.style;
    if (line.text === '') { y += lineHeightOf('body') * 0.5; continue; }
    const h = lineHeightOf(st === 'quote' ? 'body' : st);
    setFont(doc, st);
    if (st === 'code') {
      doc.setFillColor(242, 244, 248);
      doc.rect(f.x + pad, y + 0.2, f.w - pad * 2, h, 'F');
    }
    if (st === 'quote') {
      doc.setFillColor(r, g, b);
      doc.rect(f.x + pad + 0.4, y + 0.6, 0.6, h - 0.6, 'F');
    }
    const text = st === 'ref' ? refLabel(layout, line as Line, pageNo) : (line.raw || line.text);
    drawStyledText(doc, text, st === 'quote' ? 'quote' : st, f.x + pad + 0.6 + (st === 'quote' ? 3 : 0), y, f.w - pad * 2 - (st === 'quote' ? 3 : 0), h);
    y += h;
  }
}

function fit(box: Box, aspect: number): Box {
  let w = box.w;
  let h = w * aspect;
  if (h > box.h) { h = box.h; w = h / aspect; }
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

function drawArrow(doc: jsPDF, a: Box, b: Box, label: string) {
  const ac = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
  const bc = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  let p0: { x: number; y: number }; let p3: { x: number; y: number }; let c1; let c2;
  const sameColumn = Math.abs(ac.x - bc.x) < Math.min(a.w, b.w) / 2;
  if (sameColumn) {
    // Loop around the left edge, in the indent gutter.
    p0 = { x: a.x, y: Math.min(a.y + 5, a.y + a.h / 2) };
    p3 = { x: b.x, y: Math.min(b.y + 5, b.y + b.h / 2) };
    const bulge = Math.min(10, 3 + Math.abs(p3.y - p0.y) / 20);
    c1 = { x: p0.x - bulge, y: p0.y };
    c2 = { x: p3.x - bulge, y: p3.y };
  } else {
    const leftToRight = ac.x < bc.x;
    p0 = { x: leftToRight ? a.x + a.w : a.x, y: Math.min(a.y + 5, a.y + a.h / 2) };
    p3 = { x: leftToRight ? b.x : b.x + b.w, y: Math.min(b.y + 5, b.y + b.h / 2) };
    const dx = (p3.x - p0.x) / 2;
    c1 = { x: p0.x + dx, y: p0.y };
    c2 = { x: p3.x - dx, y: p3.y };
  }
  doc.setDrawColor(150, 140, 200);
  doc.setLineWidth(0.3);
  doc.lines([[c1.x - p0.x, c1.y - p0.y, c2.x - p0.x, c2.y - p0.y, p3.x - p0.x, p3.y - p0.y]], p0.x, p0.y, [1, 1], 'S', false);
  // Arrow head at p3, direction from c2.
  const ang = Math.atan2(p3.y - c2.y, p3.x - c2.x);
  const s = 1.6;
  doc.setFillColor(150, 140, 200);
  doc.triangle(p3.x, p3.y, p3.x - s * Math.cos(ang - 0.45), p3.y - s * Math.sin(ang - 0.45), p3.x - s * Math.cos(ang + 0.45), p3.y - s * Math.sin(ang + 0.45), 'F');
  if (label && label !== 'contains') {
    setFont(doc, 'small');
    doc.setFontSize(5.5);
    doc.setTextColor(120, 110, 170);
    const m = { x: (p0.x + p3.x) / 2 + (sameColumn ? -6 : 0), y: (p0.y + p3.y) / 2 - 0.6 };
    doc.text(sanitize(label), m.x, m.y, { align: 'center' });
  }
}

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

export function renderPdf(input: RenderInput): { doc: jsPDF; layout: PdfLayout } {
  const o = input.options;
  const doc = new jsPDF({ orientation: o.orientation, unit: 'mm', format: 'a4', compress: true });
  const images = input.images ?? {};
  const imageAspect: Record<string, number> = {};
  // Only real rasters: a missing mermaid/drawing PNG should fall back to source
  // text (or a title), not reserve a large empty box.
  Object.entries(images).forEach(([k, v]) => { imageAspect[k] = v.aspect; });
  const title = input.book.title || input.canvasName || 'Canvas';
  const layout = layoutPdf(input.blocks, input.connections, input.scopeIds, jsPdfMeasurer(doc),
    { orientation: o.orientation, cover: o.cover, header: o.header, pageNumbers: o.pageNumbers, imageAspect },
    { rootId: input.book.rootId, title, author: input.book.author });
  const date = (input.now ?? new Date()).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  const { w: pw, h: ph } = layout.pageSize;
  const margin = layout.content.x;
  doc.setProperties({ title: sanitize(title), subject: 'CanvasGPT export', creator: 'CanvasGPT' });

  layout.pages.forEach((page, i) => {
    if (i > 0) doc.addPage('a4', o.orientation);
    if (page.cover && layout.cover) {
      setFont(doc, 'group');
      doc.setFontSize(24);
      const tl = doc.splitTextToSize(layout.cover.title, layout.content.w) as string[];
      let y = layout.content.y + 14;
      tl.slice(0, 2).forEach((t) => { doc.text(t, margin, y); y += 10; });
      setFont(doc, 'body');
      doc.setFontSize(12);
      if (layout.cover.author) { doc.text(`by ${layout.cover.author}`, margin, y); y += 7; }
      setFont(doc, 'small');
      doc.setFontSize(9);
      doc.text(`Exported from CanvasGPT on ${sanitize(date)}  ·  ${Object.keys(layout.nodes).length} notes  ·  ${layout.pages.length} pages`.replace('·', '-').replace('·', '-'), margin, y + 2);
      doc.setDrawColor(233, 69, 96);
      doc.setLineWidth(0.6);
      doc.line(margin, y + 6, margin + 40, y + 6);
    }
    if (o.header && !page.cover) {
      setFont(doc, 'small');
      doc.text(sanitize(title).slice(0, 80), margin, margin + 2);
      doc.text(sanitize(date), pw - margin, margin + 2, { align: 'right' });
      doc.setDrawColor(225, 228, 236);
      doc.setLineWidth(0.2);
      doc.line(margin, margin + 3.6, pw - margin, margin + 3.6);
    }
    if (o.pageNumbers) {
      setFont(doc, 'small');
      doc.text(`${page.number} / ${layout.pages.length}`, pw / 2, ph - margin + 1, { align: 'center' });
    }
    for (const it of page.items) {
      if (it.kind === 'group') {
        setFont(doc, 'group');
        doc.text(sanitize(it.title).slice(0, 70), it.x, it.y + 5);
        doc.setDrawColor(233, 69, 96);
        doc.setLineWidth(0.4);
        doc.line(it.x, it.y + 6.6, it.x + 18, it.y + 6.6);
      }
    }
    for (const it of page.items) if (it.kind === 'node') drawCard(doc, layout, it, page.number, images);
    for (const a of page.arrows) drawArrow(doc, a.fromBox, a.toBox, a.relation);
  });
  return { doc, layout };
}
