# CanvasGPT

An AI-powered brainstorming canvas with inline editing. Think Cursor + Notion AI + FigJam — on an infinite canvas.

**[Live Demo](https://canvasgpt.pages.dev)**

![CanvasGPT](screenshot.png)

## Features

- **Infinite Canvas** — Pan, zoom, drag blocks freely
- **Quick add** — Click a toolbar tool (or press T, C, N, D, P) to drop a block at the centre of the current view
- **Links** — Press `L` or click Connect, then click two blocks to draw an arrow that follows them
- **Inline AI Chat** — Select a block, press `Cmd+K`, edit with AI contextually
- **Block Types** — Text, Code, Notes, Diagrams, Tables, Drawing
- **Markdown Rendering** — Bold, italic, code, lists, blockquotes with live preview
- **Math Formulas** — Inline `$E=mc^2$` and block `$$\sum_{i=1}^n$$` via KaTeX
- **Mermaid Diagrams** — Write mermaid syntax, see rendered flowcharts/sequence diagrams
- **Interactive Tables** — Editable grid with add/remove rows & columns
- **Drawing Canvas** — Freehand drawing with color picker and stroke width
- **Collapse** — A chevron in the bottom-right corner (hover, or always when collapsed) shrinks a block to a title-bar strip; the stored size is restored on expand. Shortcut: Cmd/Ctrl+.
- **Resize** — Drag any edge or corner (shown on hover and when selected). Shift keeps the aspect ratio, Alt resizes from the centre, double-click a handle to fit the height to the content. Size is saved with the canvas and included in export.
- **Multi-select** — Shift+click to select multiple blocks
- **Dual AI Providers** — Free (Gemini 2.5 Flash) or Pro (Claude with your own key)

## Tech Stack

| Layer | Tech |
|-------|------|
| Frontend | React 19, TypeScript, Vite |
| State | Zustand + Immer |
| Styling | Tailwind CSS |
| Markdown | react-markdown, remark-math, rehype-katex |
| Diagrams | Mermaid |
| AI | Anthropic Claude / Google Gemini |
| Deployment | Cloudflare Pages + Pages Functions |

## Getting Started

```bash
# Clone
git clone https://github.com/happycoder0011/CanvasGPT.git
cd CanvasGPT

# Install
npm install

# Run (starts client on :5173, server on :3001)
npm run dev
```

### AI Setup

**Free tier (default):** Uses Gemini 2.5 Flash — no key needed locally, works out of the box on the deployed version.

**Pro tier:** Click the provider button (top-right), switch to Claude, and paste your Anthropic API key. Stored in localStorage only.

**For deployment**, set the Gemini key as a Cloudflare secret:

```bash
wrangler pages secret put GEMINI_API_KEY --project-name canvasgpt
```

## How It Works

1. Click a tool in the top toolbar (Text, Code, Note, Diagram, Table, Draw) to add a block at the centre of what you're looking at. Repeating the same tool offsets the new block so they don't stack. New blocks are only created from the toolbar (or its keyboard shortcuts); clicking or dragging on the canvas never creates one.
2. Click a text, note, or code block to edit it in place. Drag the header bar to move blocks.
3. Click **Connect** (or press `L`), then click a source block and a target block to draw a link. Click a link and press Delete to remove it. If two blocks are already selected, Connect links them immediately.
4. Select a block and press **Cmd+K** to open inline AI chat. AI returns structured actions (replace, append, insert, new_block) applied directly to your content.
5. Shortcuts: `V` select, `Space` (hold) pan, `T` text, `C` code, `N` note, `D` diagram, `P` draw, `L` connect.

## Reading-notes agent (input bar)

The bar at the bottom centre is the only input. Type or dictate one note at a time and press Enter. The agent decides each note's kind (quote, idea, person, event, definition, example, question, reflection, takeaway), places it under the right chapter or concept, links it with typed edges, merges near-duplicates, and refreshes chapter and book summaries every few notes. Results appear on the canvas, with a short status line under the bar.

* `Book: Atomic Habits by James Clear` sets the book root. `Chapter 3` or `Ch 3: …` moves the reading cursor.
* Commands start with `/` (or a verb such as *summarise*, *tidy*, *connect*), and `? question` asks the agent. Long answers become nodes.
* The 🎤 button dictates in session mode: pause or say "next note" to commit each note.
* **Grok setup:** open Settings (key button, top right) → *Map agent · xAI Grok*, paste your `xai-…` key and optionally change the model (default `grok-4.7`). The key stays in this browser's localStorage. Requests go through `/api/agent/chat` (Express in dev, a Pages Function in production), which can also use the `XAI_API_KEY` env var. Without a key, offline rules handle classify, place, merge, tidy and summarise.
* Toolbar Undo (Cmd+Shift+Z) reverts a whole agent turn.

Design, research and limits: [docs/AGENT_ARCHITECTURE.md](docs/AGENT_ARCHITECTURE.md).

## Export and import

* **Export:** use the toolbar ⬇ button, or press **Cmd/Ctrl+S** for the whole canvas and **Shift+Cmd/Ctrl+S** for just the selection. You get one `<book-title-or-canvas>-YYYY-MM-DD.canvasgpt.json` file with every block (drawings embedded as data URLs), the links with their relations and labels, the viewport and the agent's book state. API keys and settings are never included.
* **Import:** use the toolbar ⬆ button, or drop a `.canvasgpt.json` file on the canvas, then choose **Replace** (restores the file exactly, including view and agent state) or **Merge** (adds it beside your content with new ids). Invalid files are rejected with a toast and your canvas is left as it was.
* Format, validation and migrations: [docs/CANVAS_FILE_FORMAT.md](docs/CANVAS_FILE_FORMAT.md).

## PDF export

**Export → A4 PDF…** turns the whole canvas (or the current selection) into a printable reading-notes document: A4 portrait or landscape, optional cover page (title, author, date and the *Book summary* note), running headers and `N / M` page numbers. Notes are re-laid out in reading order (book → chapter or cluster → notes) in one to three columns; groups stay together when they fit, and long notes split across columns with a "(continued)" marker. Links between notes on the same page are drawn as arrows; links that cross pages become "see p.N" references. Text is real, selectable PDF text. See [docs/PDF_EXPORT.md](docs/PDF_EXPORT.md) for the library choice, the layout algorithm and the limits.

## Canvases and folders

Your work is a local workspace of canvases organised in nestable folders. The **sidebar** is collapsed to one icon at the top left by default, with the open canvas's name shown faintly next to it. Open it to:

* create canvases and folders (or a canvas or subfolder inside a folder, from the row's hover actions)
* rename inline (double-click or ✎)
* delete (with a confirmation)
* drag a row onto a folder to move it, or onto empty space to move it to the top level
* click a canvas to switch to it (pending saves are flushed first)

**Cmd/Ctrl+K** with no single block selected opens a quick switcher. A folder's ⬇ action and the sidebar's ⬇ export that folder or the whole workspace as one `.canvasgpt.json` (`format: "canvasgpt-workspace"`). Importing such a file recreates the tree in a new folder. A single-canvas file can also be opened as a **New canvas**.

The agent always works on the open canvas. Switching waits for any agent turn in progress to finish.

## Persistence

Each canvas is stored separately in **IndexedDB** under `canvas:<id>`, with a small index of the tree, names, timestamps and the last-opened canvas (`canvasgpt-workspace`). On first load, an older single-canvas save is moved into **My Canvas** without losing anything. API keys and settings stay in `localStorage` and are never exported.

### Retention

* Each canvas is deleted after **30 days without content edits** (`CANVAS_STATE_TTL_MS` in `client/src/lib/persistence.ts`).
* When you open a canvas with **5 days or fewer** left (`CANVAS_EXPIRY_WARNING_MS`), a slim banner says *"This canvas will be deleted in N days. Download it to keep a copy."* with an inline **Download (.canvasgpt.json)** button. Dismissing it or exporting the canvas hides it for the rest of the browser session. Canvases inside the warning window also show a small `Nd` badge in the sidebar.
* **What counts as activity:** only content changes (adding, editing, moving or deleting blocks and links, agent changes, imports). Opening a canvas, panning, zooming, selecting and exporting do **not** refresh `lastActive`. This was a deliberate choice: if opening counted, every visit would silently reset the clock and the warning would describe how recently you looked, not how long the data has been untouched. Because opening doesn't touch `lastActive`, the banner is always computed from the pre-open value. Any edit pushes expiry back to 30 days and the banner disappears.
* **Deletion:** at startup, expired canvases are removed, except the canvas being opened, which is never deleted from under you (its banner says it has expired). A toast names whatever was removed, so nothing disappears silently. Empty folders are kept. See [docs/CANVAS_FILE_FORMAT.md](docs/CANVAS_FILE_FORMAT.md#6-local-storage-layout-for-reference) for the storage layout.

## Project Structure

```
CanvasGPT/
├── client/src/
│   ├── components/
│   │   ├── canvas/        # Infinite canvas with pan/zoom
│   │   ├── blocks/        # Text, Code, Note, Diagram, Table, Drawing
│   │   ├── inline-chat/   # Cmd+K AI chat popup
│   │   ├── toolbar/       # Tools + AI settings
│   │   └── inspector/     # Block properties panel
│   ├── stores/            # Zustand stores (canvas, chat, settings)
│   ├── hooks/             # useAI, useCanvasGestures, useKeyboard
│   └── types/             # TypeScript type definitions
├── functions/api/         # Cloudflare Pages Functions (AI proxy)
└── server/                # Express server (local dev)
```

## Deploy

```bash
npm run build:client
wrangler pages deploy dist --project-name canvasgpt
```

## Feedback

Have ideas or found a bug? [Send feedback](mailto:sheetalsinghnew@gmail.com) or open an issue.

---

Built by [Sheetal](https://sheetal.me)
