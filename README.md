# CanvasGPT

A local-first infinite canvas for reading notes. Type or dictate a note, and the map agent places it, links it, and keeps summaries — or drop text, code, diagrams, tables and drawings yourself.

**[Live demo](https://canvasgpt.pages.dev/)**

![CanvasGPT canvas with resize handles, a connector handle and a delete badge](docs/images/live-resize.png)

## Features

### Canvas basics

- **Infinite canvas** — One camera for mouse, trackpad and touch. The mouse wheel and pinch zoom toward the cursor (10%–400%). Trackpad scroll pans; Shift+wheel pans sideways. Drag empty canvas, hold Space, or use the middle button to pan. Arrow keys nudge the view (or the selection). Cmd/Ctrl+`+`/`−`/`0` zoom in, out, or back to 100%. Shift+1 fits everything; Shift+2 zooms to the selection. Full gesture table: [docs/NAVIGATION.md](docs/NAVIGATION.md). Performance notes: [docs/PERFORMANCE.md](docs/PERFORMANCE.md).
- **Toolbar-only block creation** — Click a toolbar tool, or press `T`, `C`, `N`, `D` or `P`, to drop a block at the centre of the current view. Repeats are staggered so they don't stack. Clicks and drags on the canvas never create a block. Table has no shortcut; use the toolbar.
- **Block types** — Text, Code, Notes, Diagrams (Mermaid), interactive Tables, and freehand Drawing (colour and stroke width).
- **Markdown and math** — Bold, italic, code, lists and blockquotes render live. Inline `$E=mc^2$` and block `$$…$$` math use KaTeX.
- **Click to edit** — A click selects a block. Double-click, or Enter on the selection, edits it; Esc leaves edit mode. Content stays inert until you are editing. Links follow the block.
- **Drag** — The whole node shows a grab cursor. Press and move more than 4 px to select it and drag it freely in any direction (screen movement divided by zoom). Handles, +, × and the collapse chevron keep their own cursors and never start a drag.
- **Links and typed edges** — Press `L` or click Connect, then click a source and a target. If two blocks are already selected, Connect links them immediately. Edges can carry a relation and a label (`contains`, `supports`, `contradicts`, `example-of`, `causes`, `leads-to`, and others), drawn in colour on the arrow. Click a link and press Delete to remove it.
- **+ connector handle** — Each block has + handles on the right and bottom. Click + to pick a note kind or block type; the new block is created on that side, already linked, fanned out so it doesn't overlap. Drag from a handle onto another block to link them; dropping on empty canvas creates nothing.
- **× delete** — A small × (18 px target, 10 px glyph) sits in the header corner, on hover and while the block is selected. It never starts a drag. The Inspector, the Delete key and the agent all use the same delete action, which removes the block and its edges and is undoable.
- **Resize** — Eight handles on the edges and corners appear on hover and when the block is selected, and they stay clear of the + handles and the × badge. Dragging is zoom-aware and respects a minimum size. Shift keeps the aspect ratio, Alt resizes from the centre, and double-clicking a handle fits the height to the content. Growing a block pushes overlapping neighbours aside with a gap, and one undo restores everything. Size is saved with the canvas and included in export.
- **Collapse** — A chevron in the bottom-right corner (on hover, and always when the block is selected or already collapsed) shrinks the block to a one-line title bar in the same place. The stored size, position and links are kept, and expanding restores the exact size. Shortcut: **Cmd/Ctrl+.** — double-click the collapsed title bar to expand it. Collapse is saved and included in export. Notes start open.
- **Selection** — Shift-click or Cmd/Ctrl-click adds or removes a block. Shift+drag draws a marquee; the toolbar ▭ Marquee tool does the same with a plain drag. Drag any selected block to move them all together, as one undo step. Cmd/Ctrl+A selects all. Delete or Backspace removes the selection and can be undone, but is ignored while a block is being edited. Esc clears the selection.
- **Undo** — The toolbar Undo button reverts the last change, including a whole agent turn.
- **Inline AI** — Select a single block and press Cmd/Ctrl+K to edit it with AI (replace, append, insert, or a new block). Uses Gemini 2.5 Flash via a shared server key when `GEMINI_API_KEY` is configured, or Claude with your own Anthropic key from Settings.
- **Auto-layout** — The toolbar network button tidies a connected graph into a layered left-to-right tree.

### Reading-notes agent

The only input is the floating bar at the bottom centre. There is no chat panel. Type or dictate a note and press Enter to queue it. Results land on the canvas as nodes and edges, with a short status line under the bar. The only other fixed UI is the toolbar and the sidebar toggle.

- The agent classifies each note (quote, idea, person, event, definition, example, question, reflection, takeaway), places it under the right chapter or concept, draws typed relations, merges near-duplicates, auto-lays out the map, and refreshes chapter and book summaries every few notes.
- **Distillation** — A long ramble becomes a short title (at most six words) and one to three tight bullets (at most 25 words in total). Filler is dropped. The effort goes into classification and links, not a transcript. Your full dictation is kept on the note; use **Show original** to see it. It is omitted from the PDF. Quotes are kept word for word. A ramble with several ideas can be split into linked notes; a restatement is merged into the existing note.
- `Book: Atomic Habits by James Clear` sets the book root. `Chapter 3` or `Ch 3: …` moves the reading cursor. Title-case chapter names and `Chapter N: Short Title` are treated as chapters.
- Commands start with `/` (or a verb such as *summarise*, *tidy*, *connect*). `? question` asks the agent; long answers become nodes.
- **Dictation** — The mic button runs a session: pause, or say "next note", to commit each note into the queue. Interim text shows in the bar while you talk. Chrome and Safari use native Web Speech. Brave and Firefox transcribe on this device for free (a one-time model download of about 90 MB, then cached). Optional cloud Whisper uses your own OpenAI or Groq key, never the map-agent key. The language setting is `en-IN`, `en-US`, or `hi-IN`.
- **Note queue** — Enter adds the note to a queue above the bar and frees the box at once (Shift+Enter makes a newline), so you can dictate or type the next note while earlier ones run. The agent processes one note at a time, in order, because each note changes the map the next one sees. The queue is saved in this browser (IndexedDB) and resumes after a reload. Each chip shows queued, processing, done (then fades) or failed; click one to read the note, edit or remove it before it starts, or retry a failed one. Pause holds the queue after the current note. A rate limit waits with backoff ("waiting 12s"); a rejected key pauses the queue and shows **Fix key**, and it resumes when you save a working key. Each processed note is one undo step.
- **Key-gated input** — The bar stays locked until an AI key is set. The placeholder reads "Add an AI key to start", and an **Add key** button opens Settings. A **continue without AI** link enables the offline rules and shows an **Offline mode** badge. A rejected key shows "<Provider> key was rejected" with a **Fix key** prompt.
- **Model setup** — **Add key** (or the gear in the toolbar) opens *Map agent*. Pick a provider, paste its key, and save. The bar unlocks right away. Keys are stored per provider in this browser's localStorage (`canvasgpt_keys`) and are sent with each request only; the server never stores them. Old `canvasgpt_xai_key` settings are migrated automatically. Never put a key in the repo or in chat.

| Provider | Key | Default model | Notes |
| --- | --- | --- | --- |
| xAI Grok | `xai-…` | `grok-4.7` | env fallback `XAI_API_KEY` |
| OpenAI | `sk-…` | `gpt-4.1-mini` | env fallback `OPENAI_API_KEY` |
| Anthropic Claude | `sk-ant-…` | `claude-sonnet-4-5` | tool use; env fallback `ANTHROPIC_API_KEY` |
| Google Gemini | `AIza…` | `gemini-2.5-flash` | `responseSchema`; env fallback `GEMINI_API_KEY` (opt-in, see architecture doc) |
| Groq | `gsk_…` | `llama-3.3-70b-versatile` | |
| OpenRouter | `sk-or-…` | `openai/gpt-4o-mini` | any model id from openrouter.ai |
| Mistral | key | `mistral-large-latest` | |
| DeepSeek | `sk-…` | `deepseek-chat` | |
| Ollama (local) | none | `llama3.1` | called straight from your browser at `localhost:11434`; start with `OLLAMA_ORIGINS=*` |
| LM Studio (local) | none | any loaded model | `localhost:1234`; enable CORS in the server settings |
| Custom (OpenAI-compatible) | optional | your model id | any https base URL (or localhost), e.g. vLLM, Together, a gateway |

The model picker loads the provider's live `/models` list when it has one, and always accepts a free-text model id. **Test connection** sends a one-word request. Models without tool calling are detected automatically and fall back to a JSON-in-prompt mode with validation and one repair retry.

- **Offline rules** — Choosing continue without AI runs a rules engine on the same tool path. It classifies, places, merges, tidies and summarises. It cannot answer questions or run free-form commands, and the wording is weaker than the model's. The choice is remembered in this browser.

Design, research and limits: [docs/AGENT_ARCHITECTURE.md](docs/AGENT_ARCHITECTURE.md).

### Library

Your work is a local-first workspace of canvases in nestable folders, stored in **IndexedDB**.

- The **sidebar** starts collapsed to one icon at the top left, with the open canvas's name shown faintly beside it. Open it to create canvases and folders, rename (double-click or ✎), delete (with a confirmation), drag a row onto a folder (or onto empty space for the top level), and click a canvas to switch (pending saves are flushed first).
- **Cmd/Ctrl+K** with no single block selected opens a quick switcher.
- A folder's export action, or the sidebar's, writes a `.canvasgpt.json` workspace file (`format: "canvasgpt-workspace"`). Importing it recreates the tree in a new folder. A single-canvas file can also be opened as a **New canvas**.
- The agent always works on the open canvas. Switching waits for any agent turn in progress to finish.
- On first load, an older single-canvas save is moved into **My Canvas** without losing anything. API keys and settings stay in `localStorage` and are never exported.

**Retention**

- Each canvas is deleted after **30 days without content edits**.
- When you open a canvas with **5 days or fewer** left, a banner says *"This canvas will be deleted in N days. Download it to keep a copy."* with an inline **Download (.canvasgpt.json)** button. Dismissing it or exporting hides it for the rest of the browser session. Canvases in the warning window also show a small `Nd` badge in the sidebar.
- Only content changes refresh the clock (editing, moving or deleting blocks and links, agent changes, imports). Opening, panning, zooming, selecting and exporting do not, so the warning reflects how long the work has been untouched. Any edit pushes expiry back to 30 days.
- At startup, expired canvases are removed, except the canvas being opened (its banner says it has expired). A toast names whatever was removed. Empty folders are kept.

Storage layout: [docs/CANVAS_FILE_FORMAT.md](docs/CANVAS_FILE_FORMAT.md#6-local-storage-layout-for-reference).

### Import and export

- **`.canvasgpt.json`** — Export the whole canvas or a selection from the toolbar ⬇ menu, or press **Cmd/Ctrl+S** / **Shift+Cmd/Ctrl+S**. The filename comes from the book title or `canvas`, plus the date. Drawings are embedded as data URLs. Import from the toolbar ⬆ button, or drop a file on the canvas, then choose **Replace** (restores the file exactly, including the view and agent state) or **Merge** (adds it beside your content with new ids). Invalid files are rejected with a toast and the canvas is left as it was. API keys and settings are never included.
- **A4 PDF** — **Export → A4 PDF…** turns the whole canvas or the current selection into a linear study-notes handout: one A4 column, a title block, an optional table of contents, "At a glance" and chapter summaries, then each chapter's notes in reading order. Connections become nesting, order and short "See also" lines rather than arrows; an optional page appends a map overview. Running header, `n/N` page numbers, selectable text. Mermaid diagrams are embedded as images (or printed as source if rasterising fails). Hindi, emoji and other non-Latin text are rasterised with the browser's fonts so they still appear. After export, a toast offers **Save PDF** — a backup click Safari often needs if the automatic download was ignored. Collapsed blocks print in full. Raw dictation (`Show original`) is not printed.

Format, validation and migrations: [docs/CANVAS_FILE_FORMAT.md](docs/CANVAS_FILE_FORMAT.md). PDF layout and limits: [docs/PDF_EXPORT.md](docs/PDF_EXPORT.md).

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `V` | Select tool |
| `Space` (hold) or middle-drag | Pan, even over a node |
| Drag empty canvas | Pan |
| Shift-drag on empty canvas | Marquee select |
| ▭ Marquee tool, then drag | Marquee select |
| Mouse wheel or pinch | Zoom toward the cursor |
| Trackpad scroll | Pan |
| Shift+wheel | Pan horizontally |
| Arrow keys | Pan, or nudge the selection; Shift is a larger step |
| Cmd/Ctrl+`+` / `−` / `0` | Zoom in, out, or reset to 100% |
| Shift+1 / Shift+2 | Fit all / zoom to the selection |
| `T` / `C` / `N` / `D` / `P` | Add a Text, Code, Note, Diagram or Drawing block at the view centre |
| `L` | Connect tool (or link two selected blocks) |
| Click a block | Select it |
| Double-click, or Enter | Edit the selected block |
| Shift-click | Add or remove a block from the selection |
| Cmd/Ctrl+A | Select all |
| Cmd/Ctrl+D | Duplicate the selection |
| Delete or Backspace | Delete the selection (ignored while editing) |
| Esc | Leave edit mode, close inline AI, cancel Connect, or deselect |
| Cmd/Ctrl+. | Collapse or expand the selected blocks |
| Cmd/Ctrl+K | Inline AI when one block is selected; otherwise the canvas switcher |
| Cmd/Ctrl+S | Export the canvas as `.canvasgpt.json` |
| Shift+Cmd/Ctrl+S | Export the selection |
| Drag a node (past 4 px) | Move it |
| Double-click a resize handle | Fit the block's height to its content |
| Double-click a collapsed title bar | Expand the block |

## Privacy

- Provider keys (map agent and inline AI) live only in this browser's `localStorage`. They are never written into `.canvasgpt.json`, PDFs, or git.
- The map agent sends the key in an `X-API-Key` header to this app's `/api/agent/chat` proxy, which forwards the request to the chosen provider and does not log or store the key. If no browser key is sent, the proxy can use a server env key (`XAI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`; `GEMINI_API_KEY` only when `AGENT_ALLOW_SHARED_GEMINI=1`). Local models (Ollama, LM Studio) are called from the browser, so that key never leaves the machine. Do not put keys in the repository, in issue trackers, or in command history that will be pasted into chat.

## Setup and development

```bash
git clone https://github.com/happycoder0011/CanvasGPT.git
cd CanvasGPT
npm install

# Client on http://localhost:5173, API on http://localhost:3001
npm run dev
```

The stack is React 19, TypeScript, Vite, Zustand, Tailwind, IndexedDB (`idb-keyval`), jsPDF and zod, deployed on Cloudflare Pages with Pages Functions (`wrangler.toml` sets `pages_build_output_dir = "dist"`).

`/` is the landing page. `/app` is the canvas. Local canvases stay free and need no login.

### Cloud Sync ($5/month, or $48/year)

Local canvases work with no backend. Cloud Sync needs a free Cloudflare D1 database and Google OAuth:

1. Create the database (already named `canvasgpt` in `wrangler.toml` once you paste the id):
   ```bash
   npx wrangler d1 create canvasgpt
   npx wrangler d1 migrations apply canvasgpt --remote
   ```
2. Bind D1 to the Pages project as `DB` (the `[[d1_databases]]` block in `wrangler.toml`).
3. In Google Cloud Console, create an OAuth 2.0 Web client. Authorised redirect URI: `https://canvasgpt.pages.dev/api/auth/callback` (and `http://localhost:8788/api/auth/callback` for `wrangler pages dev`).
4. Set Pages secrets (never commit them):
   - `GOOGLE_CLIENT_ID`
   - `GOOGLE_CLIENT_SECRET`
   - `SESSION_SECRET` (long random string)
   - optional `PRO_ALLOWLIST_EMAILS` (server-only; defaults to `sheetalsinghssr@gmail.com` — never shipped in the client bundle)
   - optional `UPGRADE_CONTACT_EMAIL` for “request to pay by email” (defaults to `sheetalsinghnew@gmail.com`, same as Feedback)
   - optional Dodo Payments (when set, checkout buttons replace the email fallback):
     - `DODO_PAYMENTS_API_KEY`
     - `DODO_PAYMENTS_WEBHOOK_SECRET` (Standard Webhooks `whsec_…` secret)
     - `DODO_PRODUCT_ID_MONTHLY` (or alias `DODO_PRODUCT_ID`) — **$5/month** product
     - optional `DODO_PRODUCT_ID_ANNUAL` — **$48/year** product (hidden in UI if unset)
     - `DODO_PAYMENTS_ENVIRONMENT` = `test_mode` or `live_mode`
   - optional legacy `PAYMENT_LINK_URL` if you are not using Dodo yet
   - optional early access (first **100** claims, **90** days each; owner allowlist excluded from the counter):
     - `EARLY_ACCESS_LIMIT` (default `100`)
     - `EARLY_ACCESS_DAYS` (default `90`)
   - optional `CF_WEB_ANALYTICS_TOKEN` for Cloudflare Web Analytics (public beacon token)

Point the Dodo webhook URL at `https://<your-domain>/api/webhooks/dodo` (Standard Webhooks `webhook-id` / `webhook-timestamp` / `webhook-signature`). When only the monthly product id is set, the upgrade UI shows monthly alone; set `DODO_PRODUCT_ID_ANNUAL` to also offer **$48/year**.

### Shared Gemini (free trial)

Set `GEMINI_API_KEY` for inline AI (`/api/ai/stream`) and the map agent free trial. Any shared-key request requires:

- a signed-in Google session
- durable per-account and site-wide daily caps in D1 (`ai_usage_daily`; defaults **20**/user and **500**/site — override with `AI_SHARED_*`)
- input/output token caps (`AI_SHARED_MAX_INPUT_TOKENS` / `AI_SHARED_MAX_OUTPUT_TOKENS`)
- Turnstile when `TURNSTILE_*` is configured

Bring-your-own keys are unaffected. Speech-to-text never uses the shared Gemini key. Set `AGENT_ALLOW_SHARED_GEMINI=0` to keep the key for inline AI only. Unused `POST /api/ai/generate` returns **410**.

Cloud Sync is capped at **100 canvases** and **25 MB** of stored JSON per account. Soft-deleted canvases clear their payload so they cannot grow storage without bound. Canvas ids are scoped per account (`PRIMARY KEY (user_id, id)`), so two Google accounts in the same browser can sync the same local id independently.

If D1 or Google OAuth env vars are missing, the canvas still runs locally and Cloud Sync shows a clean “not configured yet” state.

After pulling schema changes, apply the new migration (do this before or with your deploy):

```bash
npx wrangler d1 migrations apply canvasgpt --remote
```

Migration `0002_account_scoped_canvases.sql` rebuilds `canvases` with a composite primary key (preserving rows), clears soft-deleted payloads, and creates `upgrade_requests(user_id, email, created_at)`.

Migration `0003_billing_early_access_analytics.sql` adds Dodo subscription columns, early-access tables, webhook idempotency, feedback, and privacy-preserving `analytics_daily` counters (no note content or emails).

### Turnstile (about 2 minutes)

1. Cloudflare dashboard → Turnstile → Add widget. Hostname: `canvasgpt.pages.dev` (and `localhost` for local checks).
2. Copy the site key and secret.
3. Set Pages env: `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`. Optional `TURNSTILE_HOSTNAMES=canvasgpt.pages.dev`.
4. Redeploy. Sign-in and the first AI/agent request show the widget; a signed HttpOnly cookie then lasts 2 hours.

If those keys are unset, Turnstile is skipped and local dev still works.

### API guardrails

Every `/api/*` route checks method (`405`), same-origin `Origin` / `Sec-Fetch-Site` on writes, body size (`413` before parsing: 128 KB for `/api/ai` and `/api/agent`, 2 MB for `/api/sync/canvases`), and a per-IP plus per-user burst limit (`429` + `Retry-After`). `/api/sync/*` verifies the HMAC session cookie and Pro/allowlist **before** any D1 read.

### Tests

```bash
# Unit tests (Vitest)
npm test

# Browser checks (Playwright). Start the client first; PDF checks need poppler-utils.
npm run dev:client
npm run e2e --workspace=client
```

### Deploy

```bash
npm run build:client
npx wrangler pages deploy dist --project-name canvasgpt
```

Or `npm run deploy`, which runs those two steps. Optional Pages secrets, set with `wrangler pages secret put` and never committed: `GEMINI_API_KEY` (shared inline-AI Gemini key; used by the map agent only when `AGENT_ALLOW_SHARED_GEMINI=1`), plus `XAI_API_KEY`, `OPENAI_API_KEY`, and `ANTHROPIC_API_KEY` (server-side map-agent keys). Do not pass API tokens on the command line in a way that gets logged or pasted.

## Known limits

- In the PDF, KaTeX math is printed as TeX source, not as typeset formulas.
- Dictation in Chrome and Safari uses the browser's Web Speech API (typically cloud-backed in Chrome). Brave and Firefox use free on-device transcription after a one-time model download. It has not been fully tested across every browser.
- Offline rules cannot answer questions or run free-form commands, and they miss paraphrases with no word overlap. Very large maps (>250 nodes) are truncated when sent to the model; the agent can still search with `find_nodes`.

## Feedback

Have ideas or found a bug? [Send feedback](mailto:sheetalsinghnew@gmail.com) or open an issue.

---

Built by [Sheetal](https://sheetal.me)
