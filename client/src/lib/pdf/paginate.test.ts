import { describe, expect, it } from 'vitest';
import type { Block, Connection } from '@/types';
import { contentToLines, groupNodes, layoutPdf, nodeTitleOf, needsRichText, refLabel, type Measurer, type PlacedFragment, type Box } from './paginate';
import { jsPdfMeasurer, renderPdf } from './render';
import { jsPDF } from 'jspdf';

/** Deterministic measurer: ~0.5 mm per char, fixed line heights. */
const fake: Measurer = {
  wrap(text, w) {
    const per = Math.max(4, Math.floor(w / 0.5 / (1)));
    const words = text.split(' ');
    const out: string[] = [];
    let cur = '';
    for (const word of words) {
      if ((cur + ' ' + word).trim().length > per) { if (cur) out.push(cur); cur = word; while (cur.length > per) { out.push(cur.slice(0, per)); cur = cur.slice(per); } }
      else cur = (cur + ' ' + word).trim();
    }
    out.push(cur);
    return out;
  },
  lineHeight: (s) => (s === 'title' ? 4.4 : s === 'code' ? 3.4 : 3.8),
};

let seq = 0;
function blk(content: string, meta: Record<string, unknown> = {}, type: Block['type'] = 'text', pos = { x: seq * 10, y: seq * 10 }): Block {
  const id = `n${++seq}`;
  return { id, type, position: pos, size: { width: 200, height: 100 }, content, meta, createdAt: 0, updatedAt: 0 };
}

function demoMap() {
  seq = 0;
  const blocks: Record<string, Block> = {};
  const conns: Connection[] = [];
  const add = (b: Block) => { blocks[b.id] = b; return b.id; };
  const link = (a: string, b: string, relation: Connection['relation'] = 'contains') => conns.push({ id: `c${conns.length}`, sourceId: a, targetId: b, relation });
  const root = add(blk('# Atomic Habits\n\nby James Clear', { kind: 'book', title: 'Atomic Habits' }));
  const sum = add(blk('- Habits compound\n- Systems beat goals\n- Identity first', { kind: 'summary', title: 'Book summary & takeaways', scope: 'book' }));
  link(root, sum, 'summarizes');
  const ideaIds: string[] = [];
  for (let c = 1; c <= 6; c++) {
    const ch = add(blk(`Chapter ${c}`, { kind: 'chapter', title: `Ch ${c}`, order: c }));
    link(root, ch);
    for (let i = 0; i < 6; i++) {
      const kind = ['idea', 'quote', 'example', 'question', 'takeaway', 'person'][i]!;
      const id = add(blk(`${kind} ${c}.${i}: ${'lorem ipsum dolor sit amet '.repeat(2 + ((c * i) % 7))}`, { kind, chapterId: ch }));
      link(ch, id);
      if (kind === 'idea') ideaIds.push(id);
      if (kind === 'example') link(id, ideaIds[ideaIds.length - 1]!, 'example-of');
    }
  }
  link(ideaIds[0]!, ideaIds[4]!, 'leads-to');
  // A very long node that must split across columns/pages.
  const long = add(blk(Array.from({ length: 220 }, (_, i) => `Paragraph line ${i} with several words to wrap.`).join('\n'), { kind: 'reflection', title: 'Long reflection' }));
  link(ideaIds[1]!, long, 'about');
  const img = add(blk('data:image/png;base64,AAAA', {}, 'drawing'));
  const code = add(blk('function f() {\n  return 1;\n}', {}, 'code'));
  const loose = add(blk('Loose sticky', {}, 'note'));
  return { blocks, conns, root, long, img, code, loose };
}

function inside(b: Box, c: Box) {
  return b.x >= c.x - 1e-6 && b.y >= c.y - 1e-6 && b.x + b.w <= c.x + c.w + 1e-6 && b.y + b.h <= c.y + c.h + 1e-6;
}
function overlap(a: Box, b: Box) {
  return a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6;
}

describe('pdf layout', () => {
  for (const orientation of ['portrait', 'landscape'] as const) {
    for (const cover of [false, true]) {
      it(`${orientation}${cover ? ' + cover' : ''}: no overlaps, inside printable bounds, every node exactly once`, () => {
        const d = demoMap();
        const ids = Object.keys(d.blocks);
        const L = layoutPdf(d.blocks, d.conns, ids, fake, { orientation, cover, header: true, pageNumbers: true, imageAspect: { [d.img]: 0.75 } }, { rootId: d.root });
        expect(L.pages.length).toBeGreaterThan(1);
        const first = new Map<string, number>();
        const linesSeen = new Map<string, number>();
        for (const p of L.pages) {
          for (const it of p.items) expect(inside(it, L.content), `${it.kind} on p${p.number} ${JSON.stringify({ ...it, lines: undefined })} content ${JSON.stringify(L.content)}`).toBe(true);
          for (let i = 0; i < p.items.length; i++) for (let j = i + 1; j < p.items.length; j++) {
            expect(overlap(p.items[i]!, p.items[j]!), `overlap on p${p.number}`).toBe(false);
          }
          for (const it of p.items) {
            if (it.kind !== 'node') continue;
            if (it.part === 0) first.set(it.nodeId, (first.get(it.nodeId) ?? 0) + 1);
            linesSeen.set(it.nodeId, (linesSeen.get(it.nodeId) ?? 0) + (it.to - it.from));
            if (it.image) expect(inside(it.image.box, it)).toBe(true);
          }
        }
        expect([...first.keys()].sort()).toEqual(ids.sort());
        expect([...first.values()].every((n) => n === 1)).toBe(true);
        // Fragments of a node are contiguous and cover all of its lines exactly once.
        const frags = L.pages.flatMap((p) => p.items.filter((x): x is PlacedFragment => x.kind === 'node'));
        for (const id of ids) {
          const fs = frags.filter((f) => f.nodeId === id);
          fs.forEach((f, i) => { if (i > 0) expect(f.from).toBe(fs[i - 1]!.to); });
          expect(fs[0]!.from).toBe(0);
        }
        // The long node really was split.
        expect(frags.filter((f) => f.nodeId === d.long).length).toBeGreaterThan(1);
        if (cover) {
          expect(L.pages[0]!.cover).toBe(true);
          const summary = frags.find((f) => f.title.startsWith('Book summary'))!;
          expect(L.pageOf[summary.nodeId]).toBe(1);
        }
      });
    }
  }

  it('holds the invariants on 40 random maps', () => {
    let s = 7;
    const rnd = () => { s = (s * 1103515245 + 12345) % 2147483648; return s / 2147483648; };
    for (let round = 0; round < 40; round++) {
      seq = 0;
      const blocks: Record<string, Block> = {};
      const conns: Connection[] = [];
      const n = 5 + Math.floor(rnd() * 60);
      const ids: string[] = [];
      for (let i = 0; i < n; i++) {
        const kind = ['book', 'chapter', 'idea', 'quote', 'example', 'summary', undefined][Math.floor(rnd() * 7)];
        const type = (['text', 'note', 'code', 'drawing', 'table'] as const)[Math.floor(rnd() * 5)];
        const b = blk('word '.repeat(Math.floor(rnd() * (rnd() < 0.1 ? 3000 : 80))), kind ? { kind, order: i } : {}, type, { x: rnd() * 2000, y: rnd() * 2000 });
        blocks[b.id] = b;
        ids.push(b.id);
      }
      for (let i = 0; i < n * 1.3; i++) {
        const a = ids[Math.floor(rnd() * n)]!; const b = ids[Math.floor(rnd() * n)]!;
        conns.push({ id: `c${i}`, sourceId: a, targetId: b, relation: rnd() < 0.5 ? 'contains' : 'supports' });
      }
      const orientation = rnd() < 0.5 ? 'portrait' : 'landscape';
      const L = layoutPdf(blocks, conns, ids, fake, { orientation, cover: rnd() < 0.5, header: true, pageNumbers: true });
      const seen = new Map<string, number>();
      for (const p of L.pages) {
        for (const it of p.items) expect(inside(it, L.content), `round ${round} ${JSON.stringify({ ...it, lines: (it as PlacedFragment).lines?.length })} ${JSON.stringify(L.content)}`).toBe(true);
        for (let i = 0; i < p.items.length; i++) for (let j = i + 1; j < p.items.length; j++) expect(overlap(p.items[i]!, p.items[j]!), `round ${round} p${p.number}`).toBe(false);
        p.items.forEach((it) => { if (it.kind === 'node' && it.part === 0) seen.set(it.nodeId, (seen.get(it.nodeId) ?? 0) + 1); });
      }
      expect(seen.size, `round ${round}`).toBe(n);
      expect([...seen.values()].every((v) => v === 1)).toBe(true);
    }
  });

  it('groups by book → chapters in order → clusters → loose notes', () => {
    const d = demoMap();
    const g = groupNodes(d.blocks, d.conns, Object.keys(d.blocks), d.root);
    expect(g[0]!.id).toBe('overview');
    expect(g.slice(1, 7).map((x) => x.title)).toEqual(['Ch 1', 'Ch 2', 'Ch 3', 'Ch 4', 'Ch 5', 'Ch 6']);
    expect(g[g.length - 1]!.id).toBe('loose');
    expect(g[g.length - 1]!.nodes.map((n) => n.id)).toEqual(expect.arrayContaining([d.img, d.code, d.loose]));
  });

  it('keeps a group that fits in one column together', () => {
    const d = demoMap();
    const L = layoutPdf(d.blocks, d.conns, Object.keys(d.blocks), fake, { orientation: 'portrait' }, { rootId: d.root });
    const colOf = (f: PlacedFragment) => `${L.pageOf[f.nodeId]}:${Math.round(f.x - f.depth * 4)}`;
    const ch3 = L.groups.find((g) => g.title === 'Ch 3')!;
    const frags = L.pages.flatMap((p) => p.items.filter((x): x is PlacedFragment => x.kind === 'node' && ch3.nodeIds.includes(x.nodeId)));
    expect(new Set(frags.map(colOf)).size).toBe(1);
  });

  it('draws same-page edges as arrows and labels cross-page refs with page numbers', () => {
    const d = demoMap();
    const L = layoutPdf(d.blocks, d.conns, Object.keys(d.blocks), fake, { orientation: 'portrait' }, { rootId: d.root });
    expect(L.pages.some((p) => p.arrows.length > 0)).toBe(true);
    const refs = L.pages.flatMap((p) => p.items.flatMap((it) => (it.kind === 'node' ? it.lines.filter((l) => l.refTo).map((l) => refLabel(L, l, p.number)) : [])));
    expect(refs.length).toBeGreaterThan(0);
    refs.forEach((r) => expect(r).toMatch(/\((see p\.\d+|this page)\)$/));
  });

  it('turns markdown into styled lines', () => {
    const lines = contentToLines(blk('# Title\n\n- **bold** item\n> quoted\n| a | b |\n|---|---|\n| 1 | 2 |\nInline $E=mc^2$', {}));
    expect(lines.map((l) => [l.style, l.text])).toEqual([
      ['bold', 'Title'], ['body', ''], ['body', '- bold item'], ['quote', 'quoted'], ['code', 'a  |  b'], ['code', '1  |  2'], ['body', 'Inline E=mc^2'],
    ]);
  });

  it('renders a real PDF with jsPDF (selection scope only includes selected nodes)', () => {
    const d = demoMap();
    const ids = Object.keys(d.blocks).slice(0, 10);
    const { doc, layout } = renderPdf({
      blocks: d.blocks, connections: d.conns, scopeIds: ids, book: { rootId: d.root, title: 'Atomic Habits', author: 'James Clear' },
      options: { orientation: 'landscape', scope: 'selection', cover: true, header: true, pageNumbers: true },
    });
    expect(Object.keys(layout.nodes)).toHaveLength(10);
    expect(doc.getNumberOfPages()).toBe(layout.pages.length);
    expect(doc.output('arraybuffer').byteLength).toBeGreaterThan(1000);
    expect(jsPdfMeasurer(new jsPDF()).wrap('word '.repeat(80), 50, 'body').length).toBeGreaterThan(3);
  });

  it('does not use a data URL or mermaid header as the title', () => {
    expect(nodeTitleOf(blk('data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAA', {}, 'drawing'))).toBe('Drawing');
    expect(nodeTitleOf(blk('graph TD\n  A[User Input] --> B[Canvas]', {}, 'diagram'))).toBe('Diagram');
    expect(nodeTitleOf(blk('', {}, 'table'))).toBe('Table');
    expect(nodeTitleOf(blk('# Welcome to CanvasGPT', {}))).toBe('Welcome to CanvasGPT');
  });

  it('keeps Hindi and emoji on the raw line and flags rich text', () => {
    expect(needsRichText('नमस्ते दुनिया 🎉')).toBe(true);
    expect(needsRichText('Hello world')).toBe(false);
    const lines = contentToLines(blk('नमस्ते दुनिया 🎉 Hindi + emoji\n\nShort note.'));
    const first = lines.find((l) => l.raw || l.text.includes('Hindi'));
    expect(first?.raw).toMatch(/नमस्ते/);
    expect(first?.text).toMatch(/Hindi \+ emoji/);
  });

  it('reserves image space only when a raster exists, otherwise prints mermaid source', () => {
    const d = blk('graph TD\n  A --> B', {}, 'diagram');
    const blocks = { [d.id]: d };
    const without = layoutPdf(blocks, [], [d.id], fake, { orientation: 'portrait' });
    expect(without.nodes[d.id]!.isImage).toBe(false);
    expect(without.nodes[d.id]!.title).toBe('Diagram');
    expect(without.nodes[d.id]!.lines.map((l) => l.text).join('\n')).toContain('graph TD');
    expect(without.pages.flatMap((p) => p.items).filter((it) => it.kind === 'node').every((it) => it.kind === 'node' && !it.image)).toBe(true);

    const withImg = layoutPdf(blocks, [], [d.id], fake, { orientation: 'portrait', imageAspect: { [d.id]: 0.8 } });
    expect(withImg.nodes[d.id]!.isImage).toBe(true);
    expect(withImg.pages.flatMap((p) => p.items).some((it) => it.kind === 'node' && it.image)).toBe(true);
  });
});
