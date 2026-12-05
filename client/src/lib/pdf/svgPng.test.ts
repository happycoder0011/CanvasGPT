import { describe, expect, it } from 'vitest';
import { sizeSvgForPng, svgDimensions } from './svgPng';

describe('sizeSvgForPng', () => {
  it('strips mermaid width="100%" so there is only one width/height', () => {
    const svg = '<svg id="pdf-mmd-test" width="100%" xmlns="http://www.w3.org/2000/svg" class="flowchart" style="max-width: 209.08px;" viewBox="0 0 209.080078125 451"></svg>';
    const out = sizeSvgForPng(svg, 209.080078125, 451);
    expect(out.match(/width="/g)).toHaveLength(1);
    expect(out.match(/height="/g)).toHaveLength(1);
    expect(out).toContain('width="209.080078125"');
    expect(out).toContain('height="451"');
    expect(out).not.toContain('width="100%"');
    expect(out).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(out).toContain('viewBox="0 0 209.080078125 451"');
  });

  it('reads decimal viewBox dimensions', () => {
    expect(svgDimensions('<svg viewBox="0 0 209.080078125 451" width="100%"></svg>')).toEqual({ w: 209.080078125, h: 451 });
  });
});
