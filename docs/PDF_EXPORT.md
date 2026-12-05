# PDF export

The export lives in `client/src/lib/pdf/`:

| File | Role |
|---|---|
| `paginate.ts` | Pure layout. Takes nodes, edges, options and a text measurer, and returns pages of positioned boxes, arrows and references. It has no DOM and no jsPDF, so it is unit-tested in node. |
| `render.ts` | Draws a layout with jsPDF: cards, headers, page numbers, the cover, arrows. It also provides the jsPDF text measurer and rasterises mermaid. |
| `exportPdf.ts` | Entry point. Lazy-imports jsPDF, so it only loads when you export. |
| `components/io/PdfExportDialog.tsx` | Dialog for scope, orientation, columns, cover, header and page numbers. |

## Library choice: jsPDF

| Option | Why not / why |
|---|---|
| `window.print()` + print CSS | Needs no dependency, but you can't control pagination (a canvas is absolutely positioned, so it would need a second DOM layout). It can't compute "see p.N" before printing, and it opens a dialog instead of downloading a file. |
| html2canvas / html2pdf | Produces raster images: the text can't be selected or searched, the files are large and blurry when printed. Ruled out by the "selectable text" requirement. |
| pdfmake | Has a declarative layout with automatic page breaks, but it does the layout itself. That makes it hard to know the page each node lands on before writing cross-references, and hard to place arrows. It's also about 2× the bundle size with the default fonts. |
| @react-pdf/renderer | Same problem of an opaque layout. It's heavy (a yoga layout engine plus fontkit), and its arrows would need absolute SVG on top. |
| **jsPDF** | Gives exact text measurement (`getTextWidth`/`splitTextToSize`), vector text that you can select and that `pdftotext` can extract, and primitive drawing for arrows. It saves directly as a download and is lazy-loaded (a ~400 KB chunk, about 130 KB gzipped, fetched only when you export). We own the layout, so page numbers for references are known before anything is drawn. |

## Layout algorithm

1. **Group.** `groupNodes` walks `contains`/`summarizes` structure. Each book root is followed by its chapters (and clusters), in canvas reading order (top-to-bottom, then left-to-right). Each chapter holds its notes, with the chapter summary last. Notes that belong to no chapter form a "Notes" group. Every node appears exactly once.
2. **Measure.** Each note becomes a card: kind label, bold title, body lines (wrapped with the real font metrics), and an optional image (mermaid PNG or a canvas image).
3. **Flow.** Cards flow down columns. A group heading plus its first card is never orphaned. A whole group moves to the next column if it fits there but not here. A card taller than the space left is split by lines, with a "(continued)" marker.
4. **References.** After all cards are placed, every edge whose two ends are on the same page becomes an arrow (gutter routed, with its label). Every edge across pages becomes a "→ relation: Title (see p.N)" line on the source card. The line's space is reserved during layout with a `p.000` placeholder, so filling in the number never changes the layout. `contains` edges inside one group are implied by the grouping and are not drawn.
5. **Cover.** The optional cover holds the title, author, date and the Book summary note full-width. If that summary is longer than the cover, it continues full-width on the next page, and the columns start below it.

Invariants, unit-tested (including 40 random maps per run): no two boxes overlap, every box sits inside the page margins, and every node appears exactly once (split fragments are counted as one node).

## Limits

- **Fonts:** jsPDF's standard fonts (Helvetica) cover only Latin-1. Typographic punctuation is mapped to ASCII. Lines that contain Hindi, emoji or other non-Latin-1 glyphs are rasterised with the browser's fonts and embedded as images, so they still appear (those lines are not selectable). Latin-1 text stays selectable.
- **KaTeX** blocks are printed as their TeX source in a monospace style, not as typeset math.
- **Mermaid** diagrams are rendered to PNG (SVG → canvas, with `htmlLabels: false`) at 2× scale. Mermaid's `width="100%"` is replaced with a pixel size first; leaving it in place used to make the SVG invalid, so the image never loaded. They look sharp but aren't vector, and their labels can't be selected. A diagram that fails to render falls back to its source text, and does not reserve an empty image box. Drawings use the title "Drawing" rather than the data URL.
- Canvas images are embedded at their natural aspect ratio, shrunk to fit the column. Remote images blocked by CORS are skipped.
- Free-form canvas positions are not kept: the PDF is a document re-layout, not a screenshot of the canvas.
- Collapsed blocks are printed expanded: the PDF uses the full stored content (and ignores the on-canvas title-bar strip).
- Raw dictation stored in a block's optional `source` field is not printed; only the distilled title and body are.
- After export, a toast offers **Save PDF**. That second click is a fresh user gesture, which Safari needs if the automatic download after `await` was ignored.
