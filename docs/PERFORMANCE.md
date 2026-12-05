# Canvas performance notes

Large canvases stay responsive because the cost of a frame is proportional to what is **on screen**, not to the
size of the canvas.

- **Single world transform.** Pan/zoom is one CSS transform on the world layer (updated imperatively, with an
  `--inv-zoom` variable for counter-scaled UI), not a React re-render of every block.
- **Viewport culling** (`lib/culling.ts`). Only blocks near the viewport (0.4× margin) are mounted; selected and
  link-source blocks are pinned. Edges are mounted only when their bounding box meets the view.
- **Level of detail.** Below 40 % zoom unselected blocks render as flat placeholders; edge labels are skipped below 30 %.
- **Memoised blocks, fine-grained selectors.** `BlockRenderer({id})` subscribes to just its own block; each edge
  subscribes to just its two endpoints; resize/+ handles mount lazily.
- **Transient drag.** During a drag the position lives in a tiny module store (`lib/transient.ts`), coalesced to one
  update per animation frame, and is committed to the canvas store once on pointer-up (one undo step, one save).
- **Idle, coalesced persistence.** Content edits are saved 400 ms after the last change (at most every 4 s), view-only
  changes after 1.5 s, always on `requestIdleCallback`.
- **Lazy heavy libraries.** Mermaid is a dynamic import with an SVG cache; the entry chunk dropped from 1.41 MB to 0.95 MB.
- **Service worker** (`client/sw/sw.template.js`, emitted to `dist/sw.js` by the `pwaPrecache` Vite plugin): precaches the
  entry shell, `index.html` is network-first (a deploy is picked up on the next load; the cache is only an offline
  fallback), `/assets/*` are cache-first, `/api/*` is never touched. Registered in production only.

Benchmark: `client/e2e/perf-bench.mjs` (fixture sizes 200/500/1000 blocks, ~1.5× edges, headless Chromium, software
rendering, 1400×900, zoom 0.5). Results from the original build and the new one are in the PR/commit message.
