// @vitest-environment node
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PDF_OPTIONS, jsPdfMeasurer, renderPdf, type PdfExportOptions } from './render';
import { buildFlow, PAGE, paginate, type Measurer, type Row } from './flow';
import { DDIA_ORDER, ddia } from './fixtures/ddia';

const hasPoppler = spawnSync('pdftotext', ['-v']).status === 0;
const NOW = new Date('2026-12-05T12:00:00Z');

function make(opts: Partial<PdfExportOptions> = {}, mutate?: (d: ReturnType<typeof ddia>) => void) {
  const d = ddia();
  mutate?.(d);
  const options = { ...DEFAULT_PDF_OPTIONS, ...opts };
  const out = renderPdf({
    blocks: d.blocks, connections: d.connections, scopeIds: Object.keys(d.blocks), now: NOW,
    book: { rootId: d.rootId, title: 'Introduction to Data: Building Data-Intensive Applications' },
    canvasName: d.name, options,
  });
  return { ...out, d };
}

/** Extract text per page with poppler (-layout keeps lines intact). */
function pageTexts(doc: { output(t: 'arraybuffer'): ArrayBuffer }): string[] {
  const dir = mkdtempSync(join(tmpdir(), 'pdfv2-'));
  const file = join(dir, 'out.pdf');
  writeFileSync(file, Buffer.from(doc.output('arraybuffer')));
  if (process.env.PDF_OUT) writeFileSync(process.env.PDF_OUT, Buffer.from(doc.output('arraybuffer')));
  const txt = execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
  return txt.split('\f').filter((_, i, a) => i < a.length - (txt.endsWith('\f') ? 1 : 0));
}

const TITLES = {
  doc: 'Introduction to Data: Building Data-Intensive Applications',
  ch: 'Ch 1: Reliable, Scalable, and Maintainable Applications',
  n_reliable: 'Reliable, scalable, and maintainable',
  n_expect: 'Expectations for a reliable system',
  n_faults: 'Three fault types for reliability',
  n_dataparts: 'Data parts of any application',
  n_jobs: 'Different jobs need different systems',
  n_important: 'Reliability is extremely important',
  n_scal: 'Scalability under growing load',
  n_load: 'Load parameters describe scalability',
} as const;

/** DDIA plus three extra notes, so it has more than 8 notes and gets a table of contents. */
function addNotes(d: ReturnType<typeof ddia>) {
  ['Extra one', 'Extra two', 'Extra three'].forEach((title, i) => {
    const id = `extra${i}`;
    d.blocks[id] = { id, type: 'text', position: { x: 0, y: 900 + i * 150 }, size: { width: 200, height: 100 }, content: `Body of ${title.toLowerCase()}.`, meta: { kind: 'idea', title, chapterId: 'ch1' }, createdAt: 0, updatedAt: 0 };
    d.connections.push({ id: `kx${i}`, sourceId: 'ch1', targetId: id, relation: 'contains' });
  });
}

describe.skipIf(!hasPoppler)('PDF text output for the DDIA canvas', () => {
  const { doc, flow } = make();
  const pages = pageTexts(doc);
  const all = pages.join('\n');

  it('is a handful of A4 pages, numbered n / N', () => {
    expect(pages.length).toBe(flow.pages.length);
    expect(pages.length).toBeGreaterThanOrEqual(2);
    expect(pages.length).toBeLessThanOrEqual(5);
    pages.forEach((p, i) => expect(p).toContain(`${i + 1}/${pages.length}`));
  });

  it('has no graph noise: no "p.000", no arrows, no relation labels, no placeholders, no split markers', () => {
    expect(all).not.toMatch(/p\.\s?000/);
    expect(all).not.toMatch(/->|→|⟶/);
    expect(all).not.toMatch(/\b(relates-to|supports|defines|summarizes|contains|leads-to|example-of)\b/i);
    expect(all).not.toMatch(/see p\./i);
    expect(all).not.toMatch(/\(\d+\/\d+\)/);
    expect(all).not.toMatch(/No explicit takeaway/i);
    expect(all).not.toMatch(/Reading notes start here/i);
  });

  it('skips the table of contents for a short document', () => {
    expect(all).not.toContain('Contents');
  });

  it('shows the title block, summaries, chapter and notes in reading order', () => {
    const seq = ['Study notes', 'At a glance', 'CHAPTER SUMMARY', ...DDIA_ORDER.map((id) => TITLES[id as keyof typeof TITLES])];
    let from = all.indexOf('Data-Intensive Applications');
    expect(from).toBeGreaterThanOrEqual(0);
    for (const s of seq) {
      const at = all.indexOf(s, from);
      expect(at, s).toBeGreaterThan(-1);
    }
    const body = all.slice(all.indexOf('CHAPTER SUMMARY'));
    let pos = 0;
    for (const id of DDIA_ORDER) {
      const at = body.indexOf(TITLES[id as keyof typeof TITLES], pos);
      expect(at, id).toBeGreaterThan(pos - 1);
      pos = at + 1;
    }
  });

  it('does not repeat the summaries or the title boilerplate', () => {
    const count = (s: string) => all.split(s).length - 1;
    expect(count('Thesis so far')).toBe(1);
    expect(count('Main argument')).toBe(1);
    expect(all).not.toMatch(/^\s*Ch 1\s*$/m);
  });

  it('prints a table of contents with page numbers that point at the right pages', () => {
    const big = make({}, addNotes);
    const pages = pageTexts(big.doc);
    const all = pages.join('\n');
    const toc = all.slice(all.indexOf('Contents'), all.indexOf('Thesis so far'));
    const entries = [...toc.matchAll(/^\s*(\S.*?)\s*(?:\.\s*){3,}\s*(\d+)\s*$/gm)];
    expect(entries.length).toBeGreaterThanOrEqual(DDIA_ORDER.length + 3);
    for (const [, title, page] of entries) {
      const p = Number(page);
      const heading = pages[p - 1] ?? '';
      expect(heading, `${title} should be on page ${p}`).toContain(title!.trim().slice(0, 30));
    }
  });

  it('writes "See also" lines whose page numbers resolve', () => {
    const lines = [...all.matchAll(/See also: (.+)/g)];
    expect(lines.length).toBeGreaterThanOrEqual(2);
    for (const m of lines) {
      for (const ref of m[1]!.matchAll(/(.+?) \(p\. (\d+)\)/g)) {
        const title = ref[1]!.replace(/^[\s·]+/, '').trim();
        const page = Number(ref[2]);
        expect(page).toBeGreaterThanOrEqual(1);
        expect(page).toBeLessThanOrEqual(pages.length);
        const key = Object.entries(TITLES).find(([, t]) => t.startsWith(title.slice(0, 25)))?.[0];
        expect(key, title).toBeTruthy();
        expect(pages[page - 1]).toContain(TITLES[key as keyof typeof TITLES]);
      }
    }
  });

  it('can omit the optional parts', () => {
    const bare = pageTexts(make({ cover: false, glance: false, header: false, pageNumbers: false }).doc).join('\n');
    expect(bare).not.toContain('At a glance');
    expect(bare).not.toContain('Thesis so far');
    expect(bare).not.toMatch(/\d+\/\d+\s*$/m);
  });

  it('adds one overview page when the map option is on, and lists it in the contents', () => {
    const base = make({}, addNotes);
    const withMap = make({ mapOverview: true }, addNotes);
    expect(withMap.flow.pages.length).toBe(base.flow.pages.length + 1);
    const t = pageTexts(withMap.doc);
    expect(t[t.length - 1]).toContain('Map overview');
    expect(t.join('\n')).toMatch(/Map overview\s*(?:\.\s*){3,}\s*\d+/);
  });
});

describe('PDF text output with non-Latin text', () => {
  it('lays out and renders Hindi notes without throwing', () => {
    const { flow } = make({}, (d) => {
      d.blocks.n_load!.content = 'यह एक हिंदी नोट है।\n- पहला बिंदु\n- दूसरा बिंदु';
      d.blocks.n_load!.meta.title = 'लोड पैरामीटर';
    });
    expect(flow.noteTitles.n_load).toBe('लोड पैरामीटर');
  });
});

// ── pagination, with a deterministic measurer ──

const fake: Measurer = {
  wrap: (text, w) => {
    const per = Math.max(8, Math.floor(w / 1.9));
    const out: string[] = [];
    let line = '';
    for (const word of text.split(/\s+/)) {
      if ((line + ' ' + word).trim().length > per) { out.push(line); line = word; } else line = (line + ' ' + word).trim();
    }
    if (line) out.push(line);
    return out.length ? out : [''];
  },
};

describe('flow pagination', () => {
  const para = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');
  function build(lengths: number[]) {
    const d = ddia();
    const blocks = { ...d.blocks };
    const ids = Object.keys(blocks).filter((k) => !['n_reliable', 'n_expect', 'n_faults', 'n_dataparts', 'n_jobs', 'n_important', 'n_scal', 'n_load'].includes(k));
    const conns = d.connections.filter((c) => ids.includes(c.sourceId) && ids.includes(c.targetId));
    lengths.forEach((len, i) => {
      const id = `x${i}`;
      blocks[id] = { id, type: 'text', position: { x: 0, y: 100 + i * 150 }, size: { width: 200, height: 100 }, content: para(len), meta: { kind: 'idea', title: `Note number ${i}`, chapterId: 'ch1' }, createdAt: 0, updatedAt: 0 };
      ids.push(id);
      conns.push({ id: `k${i}`, sourceId: 'ch1', targetId: id, relation: 'contains' });
    });
    return buildFlow({ blocks, connections: conns, scopeIds: ids, rootId: 'book', dateLabel: 'today', options: DEFAULT_PDF_OPTIONS, imageAspect: {}, measure: fake });
  }

  it('keeps short notes together and never leaves a heading stranded at the bottom of a page', () => {
    const lengths = Array.from({ length: 40 }, (_, i) => 10 + ((i * 37) % 160));
    const flow = build(lengths);
    const bottom = flow.content.y + flow.content.h;
    for (const pg of flow.pages) {
      for (const p of pg.rows) expect(p.y + p.row.h).toBeLessThanOrEqual(bottom + 0.01);
      const last = pg.rows[pg.rows.length - 1]!;
      expect(last.row.keepNext, `page ${pg.number} ends on a keepNext row`).toBe(false);
    }
    const pageOf = new Map<string, Set<number>>();
    for (const pg of flow.pages) for (const p of pg.rows) {
      const id = p.row.anchor ?? '';
      void id;
    }
    // note titles + bodies: a note under a third of a page must sit on one page
    const third = flow.content.h / 3;
    const noteRows: Record<string, { pages: Set<number>; h: number }> = {};
    let cur: string | null = null;
    for (const pg of flow.pages) for (const p of pg.rows) {
      if (p.row.anchor?.startsWith('note:')) cur = p.row.anchor;
      else if (p.row.k === 'line' && p.row.font === 'h2') cur = null;
      if (cur) {
        const e = (noteRows[cur] ??= { pages: new Set(), h: 0 });
        e.pages.add(pg.number);
        e.h += p.row.h + p.row.spaceBefore;
      }
    }
    void pageOf;
    const shorts = Object.entries(noteRows).filter(([, e]) => e.h < third);
    expect(shorts.length).toBeGreaterThan(5);
    for (const [k, e] of shorts) expect(e.pages.size, k).toBe(1);
  });

  it('lets a note longer than a page split across pages', () => {
    const flow = build([2500]);
    expect(flow.pages.length).toBeGreaterThan(3);
  });

  it('paginate honours explicit page breaks', () => {
    const mk = (extra: Partial<Row> = {}): Row => ({ k: 'line', text: 'x', font: 'body', x: 0, w: 100, h: 10, spaceBefore: 0, keepNext: false, ...extra });
    const { pages } = paginate([mk(), mk({ pageBreakBefore: true, anchor: 'a' })], 20, PAGE.h - 20);
    expect(pages).toHaveLength(2);
  });

  it('measures with jsPDF too', async () => {
    const { jsPDF } = await import('jspdf');
    const m = jsPdfMeasurer(new jsPDF());
    expect(m.wrap('hello world', 100, 'body').length).toBe(1);
    expect(m.wrap(para(200), 100, 'body').length).toBeGreaterThan(5);
  });
});
