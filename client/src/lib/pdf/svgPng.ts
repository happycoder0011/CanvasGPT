/**
 * Prepare a mermaid (or other) SVG so it can be drawn onto a canvas and
 * turned into a PNG. Mermaid emits width="100%"; prepending a pixel width
 * without removing that attribute produces invalid XML (duplicate width),
 * and `new Image()` silently fails to load it.
 */
export function sizeSvgForPng(svg: string, width: number, height: number): string {
  const w = Math.max(1, Number.isFinite(width) ? width : 600);
  const h = Math.max(1, Number.isFinite(height) ? height : 400);
  return svg.replace(/<svg([^>]*)>/i, (_m, attrs: string) => {
    const a = String(attrs)
      .replace(/\swidth="[^"]*"/gi, '')
      .replace(/\sheight="[^"]*"/gi, '');
    return `<svg width="${w}" height="${h}"${a}>`;
  });
}

export function svgDimensions(svg: string): { w: number; h: number } {
  const vb = /viewBox="([\d.\s-]+)"/.exec(svg)?.[1]?.split(/\s+/).map(Number);
  let w = vb && vb[2] ? vb[2] : Number(/width="([\d.]+)"/.exec(svg)?.[1] ?? 0);
  let h = vb && vb[3] ? vb[3] : Number(/height="([\d.]+)"/.exec(svg)?.[1] ?? 0);
  if (!w || !h || !Number.isFinite(w) || !Number.isFinite(h)) { w = 600; h = 400; }
  return { w, h };
}
