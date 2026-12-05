/**
 * Rasterise lines that jsPDF's built-in Helvetica cannot draw (Hindi, emoji,
 * CJK, …) using the browser's fonts, then embed them as small PNGs.
 */
export function fontCss(sizePt: number, style: 'normal' | 'bold' | 'italic' = 'normal'): string {
  const px = sizePt * (96 / 72);
  const italic = style === 'italic' ? 'italic' : 'normal';
  const weight = style === 'bold' ? 'bold' : 'normal';
  return `${italic} ${weight} ${px}px Helvetica, "Noto Sans Devanagari", "Noto Sans", "Noto Color Emoji", "Apple Color Emoji", "Segoe UI Emoji", sans-serif`;
}

const MM_PER_PX = 25.4 / 96;

function ctxFor(font: string): CanvasRenderingContext2D | null {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.font = font;
  return ctx;
}

/** Wrap `text` to `widthMm` using canvas typographic metrics. */
export function canvasWrap(text: string, widthMm: number, sizePt: number, style: 'normal' | 'bold' | 'italic' = 'normal'): string[] {
  const font = fontCss(sizePt, style);
  const ctx = ctxFor(font);
  const widthPx = Math.max(8, widthMm / MM_PER_PX);
  if (!ctx) {
    const per = Math.max(8, Math.floor(widthMm / (sizePt * 0.15)));
    const out: string[] = [];
    let cur = '';
    for (const ch of text) {
      if ((cur + ch).length > per && cur) { out.push(cur); cur = ch; } else cur += ch;
    }
    if (cur || !out.length) out.push(cur);
    return out;
  }
  const words = text.split(/(\s+)/);
  const lines: string[] = [];
  let cur = '';
  const wider = (s: string) => ctx.measureText(s).width > widthPx;
  for (const word of words) {
    if (!cur) { cur = word; continue; }
    if (!wider(cur + word)) { cur += word; continue; }
    if (cur.trim()) lines.push(cur.replace(/\s+$/g, ''));
    cur = word.replace(/^\s+/g, '');
    while (cur && wider(cur)) {
      // Split a single long token (e.g. a long URL, or unspaced CJK).
      let i = 1;
      while (i < cur.length && !wider(cur.slice(0, i + 1))) i++;
      lines.push(cur.slice(0, Math.max(1, i)));
      cur = cur.slice(Math.max(1, i));
    }
  }
  if (cur.trim() || !lines.length) lines.push(cur.replace(/\s+$/g, ''));
  return lines.length ? lines : [''];
}

/** PNG data URL of one line, or null when we cannot rasterise (e.g. in node). */
export function rasterizeLine(
  text: string,
  widthMm: number,
  heightMm: number,
  sizePt: number,
  color: [number, number, number],
  style: 'normal' | 'bold' | 'italic' = 'normal',
): string | null {
  if (typeof document === 'undefined') return null;
  const scale = 2;
  const w = Math.max(1, Math.ceil(widthMm / MM_PER_PX * scale));
  const h = Math.max(1, Math.ceil(heightMm / MM_PER_PX * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.scale(scale, scale);
  ctx.font = fontCss(sizePt, style);
  ctx.fillStyle = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(text, 0, (h / scale) * 0.55);
  try { return canvas.toDataURL('image/png'); } catch { return null; }
}
