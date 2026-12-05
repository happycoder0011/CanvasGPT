# PDF export

The export is a **linear study-notes handout**, not a picture of the canvas. A canvas is a map; an A4 page cannot show connections, so the PDF turns the graph into reading order and nesting instead.

The code lives in `client/src/lib/pdf/`:

| File | Role |
|---|---|
| `outline.ts` | Pure. Graph → document outline: sections (Overview, chapters, Other notes), summaries routed to "At a glance" or their chapter, note order, and "See also" targets. No DOM, no jsPDF. |
| `body.ts`, `text.ts` | Pure. Turn a block's markdown into typed atoms (paragraph, bullet with depth, quote, code, table) and drop placeholders, repeated lines and repeated titles. |
| `flow.ts` | Pure. Measures atoms with a text measurer and builds rows, then paginates them (keep-together, no stranded headings, widow/orphan control). Records an anchor for every heading and note so page numbers are known before drawing. |
| `fonts.ts` | The type scale (H1 26, H2 17, H3 13, body 11 on a 5.5 mm line, small kickers). |
| `render.ts` | Draws a flow with jsPDF: header, "n/N" footer, bullets, dot-leader contents, images, the optional map snapshot. Rasterises mermaid and non-Latin lines. |
| `exportPdf.ts` | Entry point. Lazy-imports jsPDF. |
| `components/io/PdfExportDialog.tsx` | Dialog: scope, title block, summaries, header, page numbers, map overview. |
| `fixtures/ddia.canvasgpt.json` | A real-shaped canvas (book → chapter → notes with defines/supports/relates-to links) used by the unit tests, the e2e and the live smoke. |

## Document structure

One column, A4, 22 mm side margins. Title block (title, author, "Study notes · date · N notes"), then **Contents** (only for more than 8 notes or more than one chapter), **At a glance** (book-level summaries), then each chapter (H2) with its summary under a "CHAPTER SUMMARY" kicker, then its notes: a small kicker (Key idea, Definition…), an H3 title, the body, an inline image or diagram at content width, and at most one muted "See also" line. Notes that belong to no chapter go in a final "Other notes" section. Empty placeholders ("No explicit takeaway notes yet", "Reading notes start here"), repeated summary lines, and empty headings are skipped. Collapsed blocks print in full.

## Ordering

1. **Sections:** At a glance, Overview (notes owned by the book itself), chapters (by `meta.order`, then canvas position), Other notes.
2. **Chapter membership:** `meta.chapterId`, else the `contains` edges (walking through plain notes), else any link, else Other notes.
3. **Order inside a section** is a topological order over the links: the source comes first for `contains`, `defines`, `causes`, `leads-to`, `answers`, `about` and `quotes`; the target comes first for `supports`, `example-of` and `contradicts` (the claim, then its support). `relates-to` never forces an order. A constraint that would form a cycle is dropped.
4. **Next note:** a ready note linked to the one just placed, lowest canvas position first; otherwise the ready note with the lowest canvas position (top-to-bottom, then left-to-right).
5. **See also:** `relates-to` neighbours that are not adjacent in the final order. At most three, with real page numbers (the line's room is reserved with a widest-number placeholder during layout, so filling in numbers never moves anything). Parent/child links need no line: nesting and order already say it.

The optional **Include map overview** appends one page with a scaled vector snapshot of the canvas (boxes and links), listed in the contents.

## Library choice: jsPDF

| Option | Why not / why |
|---|---|
| `window.print()` + print CSS | Can't control pagination for an absolutely positioned canvas, can't know page numbers up front, and opens a dialog instead of downloading. |
| html2canvas / html2pdf | Raster images: text can't be selected or searched, files are large and blurry in print. |
| pdfmake / @react-pdf/renderer | Opaque layout, so the page a note lands on isn't known before writing "See also" and contents numbers; heavier bundles. |
| **jsPDF** | Exact text measurement, vector selectable text that `pdftotext` can read, primitive drawing, a direct download, and a lazy-loaded chunk fetched only when you export. We own the layout, so page numbers are known before anything is drawn. |

## Limits

- **Fonts:** jsPDF's standard fonts (Helvetica) cover only Latin-1. Typographic punctuation is mapped to ASCII. Lines that contain Hindi, emoji or other non-Latin-1 glyphs are rasterised with the browser's fonts and embedded as images, so they still appear (those lines are not selectable).
- **KaTeX** blocks are printed as their TeX source in a monospace style.
- **Mermaid** diagrams are rendered to PNG (SVG → canvas) at 2× scale, so they aren't vector. A diagram that fails to render falls back to its source text. Drawings print as images.
- Canvas images keep their aspect ratio, shrunk to the column (and to 55% of the page height). Remote images blocked by CORS are skipped.
- Free-form canvas positions are only used as a tie-breaker for ordering (and for the optional map page).
- Raw dictation stored in a block's optional `source` field is not printed.
- After export, a toast offers **Save PDF**. That second click is a fresh user gesture, which Safari needs if the automatic download after `await` was ignored.
