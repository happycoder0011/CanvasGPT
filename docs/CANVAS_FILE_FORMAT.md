# CanvasGPT file format (`.canvasgpt.json`)

CanvasGPT exports are plain, pretty-printed UTF-8 JSON, so they can be diffed, versioned and stored anywhere. Two formats share one versioning scheme:

| `format` | What it holds | Produced by |
|---|---|---|
| `canvasgpt` | one canvas (or a selection of one) | Export → Canvas / Selection, Cmd/Ctrl+S, Shift+Cmd/Ctrl+S |
| `canvasgpt-workspace` | a folder or the whole workspace: the folder tree plus every canvas in it | sidebar → Export folder / Export workspace (see §5) |

**Never included:** API keys (Anthropic, xAI), provider/model settings, or any other `localStorage` setting. Files are safe to share.

## 1. Canvas file (`format: "canvasgpt"`, `schemaVersion: 1`)

```jsonc
{
  "format": "canvasgpt",
  "schemaVersion": 1,
  "exportedAt": "2026-12-05T14:03:11.000Z",   // ISO 8601, UTC
  "appVersion": "0.0.1",                       // client package.json version
  "name": "Atomic Habits",                     // optional: canvas name
  "partial": true,                             // optional: only present for "export selection"
  "canvas": {
    "blocks": {                                // keyed by block id; key === block.id
      "b1": {
        "id": "b1",
        "type": "text",                        // text | code | note | diagram | table | drawing
        "position": { "x": 0, "y": 0 },        // canvas coordinates (px at zoom 1)
        "size": { "width": 300, "height": 140 }, // stored (expanded) size; kept if the block is collapsed
        "collapsed": true,                     // optional, default false: on-canvas title-bar strip; size.height is restored on expand
        "source": "So basically, umm, …",     // optional raw dictation; shown via "Show original", omitted from the PDF
        "content": "# Atomic Habits",          // markdown / code / mermaid / table md; drawings: PNG data URL
        "meta": {                              // free-form; known keys below
          "kind": "book",                      // note kind (book, chapter, quote, idea, person, event, definition,
                                               //   example, question, reflection, takeaway, summary, answer)
          "title": "Atomic Habits",
          "chapterId": "b2",                   // owning chapter (block id)
          "order": 1,                          // chapter order
          "source": "agent"                    // who created it
        },
        "createdAt": 1764943391000,            // epoch ms
        "updatedAt": 1764943391000
      }
    },
    "blockOrder": ["b1", "b2"],                // z-order, back to front
    "connections": [
      { "id": "c1", "sourceId": "b1", "targetId": "b2",
        "relation": "contains",                // optional typed relation (see below)
        "label": "has" }                       // optional free-text label drawn on the edge
    ],
    "viewport": { "x": -120, "y": 45, "zoom": 0.8 }
  },
  "agent": {
    "book": {
      "rootId": "b1",                          // book root block, or null
      "currentChapterId": "b2",                // reading cursor, or null
      "notesSinceSynthesis": 2,                // notes since the last summary refresh
      "title": "Atomic Habits",                // optional book metadata
      "author": "James Clear",
      "lastSynthesisAt": 1764943391000         // optional epoch ms
    }
  }
}
```

Relations: `contains` (structural parent edge), `supports`, `contradicts`, `example-of`, `causes`, `leads-to`, `about`, `quotes`, `defines`, `answers`, `summarizes`, `relates-to`. A missing `relation` means a plain link. Unknown `relation` strings and unknown `meta` keys are preserved, so newer files degrade gracefully.

Binary data is embedded: drawing blocks store their bitmap as a `data:image/png;base64,…` URL in `content`. There are no external references.

All agent state needed to resume lives in `agent.book` and in block `meta` (`kind`, `chapterId`, `order`). Summaries are ordinary blocks (`kind: "summary"`, `meta.scope`). No hidden agent memory exists outside the file.

## 2. Validation on import

Import runs: size limit (50 MB) → JSON parse → `format` check → **migrate** to the current schema → zod schema validation → integrity checks:

* every block key equals its `id`, and positions, sizes and zoom are finite (sizes and zoom positive)
* connection ids are unique and both ends exist
* `blockOrder` is repaired: unknown or duplicate ids are dropped and missing ones appended
* a book `rootId` / `currentChapterId` that points to a missing block is cleared

Any failure shows a toast (`Import failed: canvas.viewport.zoom: Number must be greater than 0`) and **leaves the current canvas untouched**.

## 3. Versioning and migrations

`migrate(raw)` reads `schemaVersion` and applies steps `n → n+1` from `CANVAS_MIGRATIONS` (`client/src/lib/io/canvasFile.ts`) until the file reaches `CURRENT_SCHEMA_VERSION`.

* **v1** is the current schema, so migrating it is the identity.
* **v0** is the legacy raw IndexedDB snapshot (`{version, lastActive, blocks, blockOrder, connections, viewport, book?}`, no `format`). It is wrapped into a v1 file, so pre-export saves can still be imported.
* A file with a *higher* `schemaVersion` is rejected with "file is from a newer version".
* To change the schema, bump `CURRENT_SCHEMA_VERSION`, add the step under the previous version number, and add a test in `canvasFile.test.ts`.

## 4. Import modes

* **Replace** restores the file exactly: blocks, order, connections, viewport and agent/book state. The previous canvas goes on the undo stack (the viewport isn't part of the undo snapshot).
* **Merge** gives every block and connection a fresh id and rewrites `meta` references (such as `chapterId`) through the same map. The incoming content's bounding box is placed `MERGE_GAP` (160 px) to the right of the existing content, top-aligned. Internal edges are kept. Agent/book state is adopted only if the current canvas has none; otherwise the current book stays in charge and the incoming book root is just a node. The merged blocks end up selected.

The imported state is saved to IndexedDB by the normal debounced persistence.

## 5. Workspace file (`format: "canvasgpt-workspace"`, `schemaVersion: 1`)

A folder export, or a whole-workspace export, is a single file:

```jsonc
{
  "format": "canvasgpt-workspace",
  "schemaVersion": 1,
  "exportedAt": "2026-12-05T14:03:11.000Z",
  "appVersion": "0.0.1",
  "name": "Books",                         // exported folder name, or "Workspace"
  "tree": {
    "nodes": [                             // flat list; parentId null = top level of this export
      { "id": "f1", "type": "folder", "name": "Fiction", "parentId": null },
      { "id": "c1", "type": "canvas", "name": "Dune",    "parentId": "f1" }
    ]
  },
  "canvases": {                            // one entry per canvas node, keyed by node id
    "c1": {
      "canvas": { "blocks": {}, "blockOrder": [], "connections": [], "viewport": { "x": 0, "y": 0, "zoom": 1 } },
      "agent":  { "book": { "rootId": null, "currentChapterId": null, "notesSinceSynthesis": 0 } },
      "lastActive": 1764943391000          // optional, informational
    }
  }
}
```

`canvas` and `agent` have exactly the same shape as in a canvas file (§1).

**Validation:** the same zod schemas as a canvas file, plus tree checks: unique node ids, every parent exists and is a folder, no cycles, and every canvas node has a `canvases` entry that passes the canvas integrity checks.

**Migrations:** the same `migrate()` chain with its own step table, `WORKSPACE_MIGRATIONS` (`client/src/lib/io/workspaceFile.ts`). v1 is current and migrating it is the identity. Newer files are rejected.

**Import** recreates the tree inside a **new top-level folder** named after the file's `name`, so nothing existing is overwritten. Every folder and canvas node gets a fresh id. Block and connection ids inside each canvas are kept as they are, because blocks are scoped to their own canvas and can't collide across canvases. Imported canvases get `lastActive = now`, since an import counts as activity.

## 6. Local storage layout (for reference)

IndexedDB (`idb-keyval` default store):

| Key | Value |
|---|---|
| `canvasgpt-workspace` | workspace index `{version:1, nodes:{id→{id,type,name,parentId,createdAt,updatedAt,lastActive?}}, lastOpenedId}` |
| `canvas:<id>` | one canvas: `{version:1, lastActive, viewport, blocks, blockOrder, connections, selectedBlockIds, selectedConnectionId, book}` |
| `canvasgpt-canvas-state` | legacy single-canvas save. On first load it is moved into a canvas named "My Canvas" (its `lastActive` is kept), then deleted |
