export type FontKey =
  | 'h1' | 'h2' | 'h3' | 'sub' | 'body' | 'quote' | 'code' | 'kicker'
  | 'meta' | 'toc1' | 'toc2' | 'seealso' | 'cell' | 'cellHead' | 'small';

export interface FontSpec {
  family: 'helvetica' | 'courier';
  style: 'normal' | 'bold' | 'italic';
  /** pt */
  size: number;
  color: [number, number, number];
  /** Line height in mm. */
  lead: number;
}

const PT = 0.3528; // mm per pt
const lead = (size: number, k: number) => Math.round(size * PT * k * 100) / 100;

/** Single-column study-notes type scale: ~11 pt body at 1.45 leading. */
export const FONTS: Record<FontKey, FontSpec> = {
  h1: { family: 'helvetica', style: 'bold', size: 26, color: [20, 24, 38], lead: lead(26, 1.2) },
  h2: { family: 'helvetica', style: 'bold', size: 17, color: [20, 24, 38], lead: lead(17, 1.25) },
  h3: { family: 'helvetica', style: 'bold', size: 13, color: [24, 28, 44], lead: lead(13, 1.3) },
  sub: { family: 'helvetica', style: 'bold', size: 11, color: [30, 34, 48], lead: lead(11, 1.45) },
  body: { family: 'helvetica', style: 'normal', size: 11, color: [40, 44, 58], lead: lead(11, 1.45) },
  quote: { family: 'helvetica', style: 'italic', size: 11, color: [60, 52, 74], lead: lead(11, 1.45) },
  code: { family: 'courier', style: 'normal', size: 9, color: [30, 40, 60], lead: lead(9, 1.4) },
  kicker: { family: 'helvetica', style: 'bold', size: 7.5, color: [120, 124, 142], lead: lead(7.5, 1.6) },
  meta: { family: 'helvetica', style: 'normal', size: 10, color: [120, 124, 142], lead: lead(10, 1.5) },
  toc1: { family: 'helvetica', style: 'bold', size: 11, color: [30, 34, 48], lead: lead(11, 1.55) },
  toc2: { family: 'helvetica', style: 'normal', size: 10, color: [70, 74, 90], lead: lead(10, 1.5) },
  seealso: { family: 'helvetica', style: 'italic', size: 9.5, color: [120, 124, 142], lead: lead(9.5, 1.45) },
  cell: { family: 'helvetica', style: 'normal', size: 9.5, color: [40, 44, 58], lead: lead(9.5, 1.4) },
  cellHead: { family: 'helvetica', style: 'bold', size: 9.5, color: [30, 34, 48], lead: lead(9.5, 1.4) },
  small: { family: 'helvetica', style: 'normal', size: 8, color: [140, 144, 160], lead: lead(8, 1.4) },
};

export const ACCENT: [number, number, number] = [233, 69, 96];

export function hexToRgb(c: string | undefined, fallback: [number, number, number] = [120, 124, 142]): [number, number, number] {
  const m = /^#?([0-9a-f]{6})$/i.exec(c ?? '');
  if (!m) return fallback;
  const n = parseInt(m[1]!, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
