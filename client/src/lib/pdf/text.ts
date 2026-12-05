import type { Block } from '@/types';

/** True when the text has glyphs jsPDF's built-in Helvetica/Courier can't draw (Hindi, emoji, CJK, …). */
export function needsRichText(s: string): boolean {
  return /[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/.test(s);
}

/** Typographic punctuation to ASCII; keeps Hindi, emoji and other Unicode. */
export function normalizeText(s: string): string {
  return s
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/\u2192/g, '->').replace(/\u2190/g, '<-')
    .replace(/[\u2022\u25CF]/g, '-')
    .replace(/[ \t]+$/g, '');
}

/** Latin-1 text safe for jsPDF's built-in fonts. */
export function sanitize(s: string): string {
  return normalizeText(s).replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '');
}

/** Letters and digits only, lower-cased: for "is this the same text" comparisons (Unicode-aware). */
export function normKey(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

export function inlineMd(s: string): string {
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

/** Generic block types whose title is just their type label (no real title). */
const GENERIC_TYPES: Record<string, string> = { code: 'Code', diagram: 'Diagram', drawing: 'Drawing', table: 'Table' };

export function isGenericTitled(b: Block): boolean {
  return !(typeof b.meta.title === 'string' && b.meta.title.trim()) && b.type in GENERIC_TYPES;
}

export function genericLabel(b: Block): string | undefined {
  return GENERIC_TYPES[b.type];
}

/** Human title source: never a data-URL or raw mermaid header. */
export function nodeTitleSource(b: Block): string {
  if (typeof b.meta.title === 'string' && b.meta.title.trim()) return inlineMd(b.meta.title.trim());
  const g = GENERIC_TYPES[b.type];
  if (g) return g;
  if (b.content.startsWith('data:image/')) return 'Drawing';
  const t = (b.content.split('\n').find((l) => l.trim() && !l.trim().startsWith('data:image/')) ?? '').replace(/^#+\s*/, '');
  return inlineMd(t);
}

export function nodeTitleOf(b: Block): string {
  return sanitize(nodeTitleSource(b)).slice(0, 90) || `(${b.type})`;
}

/** Unicode title when it differs from the Latin-1 one (needs rasterising). */
export function nodeRawTitleOf(b: Block): string | undefined {
  const src = nodeTitleSource(b);
  return needsRichText(src) ? normalizeText(src).slice(0, 90) : undefined;
}

/** Title as it should be drawn: unicode when needed, otherwise Latin-1. */
export function displayTitle(b: Block): string {
  return nodeRawTitleOf(b) ?? nodeTitleOf(b);
}

/**
 * Placeholder text the agent writes into empty notes ("No explicit takeaway
 * notes yet", "Reading notes start here", …). These must not reach the PDF.
 */
export function stripPlaceholder(line: string): string {
  let t = line;
  t = t.replace(/\bno (?:explicit )?(?:takeaway|takeaways|notes?|chapter notes?)[^.\n]*?\b(?:yet|so far)\.?\s*/gi, '');
  t = t.replace(/^[\s\-*+.]*reading notes start here\.?\s*$/i, '');
  t = t.replace(/^[\s\-*+.]*(?:no|none|nothing)\b[^.\n]{0,60}\b(?:yet|so far)\.?\s*$/i, '');
  t = t.replace(/^[\s\-*+.]*\(?(?:empty|todo|tbd|placeholder)\)?\.?\s*$/i, '');
  return t;
}
