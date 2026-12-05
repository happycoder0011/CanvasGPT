# CanvasGPT map agent: architecture

The map agent turns a stream of reading notes (typed or, often, dictated verbosely into one input bar) into a tidy, connected knowledge map on the canvas. Verbose dictation is distilled into a short title and a few tight bullets; the raw words are kept on the node as `source`. There is no chat panel. Everything the agent produces is a node or an edge, plus a one-line toast under the input.

## 1. Research summary (what the design is based on)

| Source | What we took |
|---|---|
| Zettelkasten / atomic notes ([zettelkasten.de: atomicity](https://zettelkasten.de/atomicity/guide/), [Ahrens, *How to Take Smart Notes*](https://www.soenkeahrens.de/en/takesmartnotes)) | One idea per node, a short claim as the title, and links that carry meaning. The agent appends to an existing node rather than duplicating it. |
| Concept maps ([Novak & Cañas, IHMC "The Theory Underlying Concept Maps"](https://cmap.ihmc.us/publications/researchpapers/theorycmaps/theoryunderlyingconceptmaps.htm)) | Hierarchy from general to specific (book → chapter → concept → detail), **labelled** edges (propositions), and explicit **cross-links** between branches as the signal of understanding. Our typed `Relation`s are the link phrases. |
| Mind-map / outliner tools (Heptabase, Obsidian Canvas [JSON Canvas spec](https://jsoncanvas.org/spec/1.0/), Miro mind maps) | Spatial cards with free-form edges, a tidy tree layout for the hierarchy, and edge labels. JSON Canvas confirmed our block/edge model (nodes with x/y/width/height + edges with from/to/label). |
| Reading-note practice (Readwise / Kindle highlight categories, Cornell notes) | The fixed taxonomy: quote, idea, person, event, definition, example, question, reflection, takeaway, plus chapter markers and summaries. The Cornell "summary" cell became per-chapter summary nodes. |
| LLM knowledge-graph construction ([Microsoft GraphRAG](https://microsoft.github.io/graphrag/), [LangChain LLMGraphTransformer](https://python.langchain.com/docs/how_to/graph_constructing/), [Neo4j LLM graph builder](https://neo4j.com/labs/genai-ecosystem/llm-graph-builder/)) | Constrain node and relation types to a schema, resolve entities against existing nodes before inserting, and produce community/section summaries periodically rather than on every insert. |
| Entity resolution / dedup ([Papadakis et al., "Blocking and filtering for entity resolution", ACM CSUR 2020](https://arxiv.org/abs/1905.06167)) | Cheap lexical **blocking** first (token Jaccard/containment over stemmed words), then let the LLM decide on the few candidates. The executor still blocks obvious duplicates. |
| Agent tool calling ([xAI function calling](https://docs.x.ai/developers/tools/function-calling), [OpenAI function-calling guide](https://platform.openai.com/docs/guides/function-calling), [Anthropic "Building effective agents"](https://www.anthropic.com/engineering/building-effective-agents)) | A small set of composable, idempotent tools with strict schemas. Errors go back to the model as data so it can correct itself. A bounded loop. A simple workflow (classify → place → link) before any open-ended autonomy. |
| Incremental graph layout ([Reingold–Tilford tidy trees](https://reingold.co/tidier-drawings.pdf), [dagre](https://github.com/dagrejs/dagre/wiki), [ELK layered](https://eclipse.dev/elk/reference/algorithms/org-eclipse-elk-layered.html)) | A layered tidy-tree for the `contains` hierarchy only (semantic edges don't drive the layout). New nodes are placed next to their parent without moving anything; a full re-layout runs only when the structure changes (new chapter, synthesis, explicit "tidy"). This keeps the user's mental map stable. |
| Dictation ([Web Speech API, MDN](https://developer.mozilla.org/en-US/docs/Web/API/Web_Speech_API/Using_the_Web_Speech_API)) | `SpeechRecognition` with `continuous` and `interimResults` turned on, auto-restart on `end`, and commit on a pause or on "next note". |

## 2. Components

```
AgentInputBar (fixed, bottom-centre) ── useAgentReady() / hasConfiguredProvider()
        │                               ├─ locked until a browser key or a server key is present
        │                               ├─ "Add key" opens Settings, focused on the key field
        │                               ├─ "continue without AI" opts into offline rules (localStorage canvasgpt_offline_ok)
        │                               └─ useDictation (Web Speech, session mode) — hidden while locked
        │ submitInput(text)             lib/agent/runtime.ts (serial queue, highlight, pan/“Show”)
        ▼
processInput()  lib/agent/pipeline.ts
  ├─ detectMode: note | chapter | book | command
  ├─ deterministic paths (no LLM): "Book: T by A", "Chapter 3"
  ├─ hints: classifyNote (lib/notes/heuristics.ts), lexicalMatches/findDuplicate (lib/notes/merge.ts)
  ├─ runAgent()  lib/agent/loop.ts ── LLMClient
  │       │                           ├─ createXaiLLM → /api/agent/chat → api.x.ai/v1/chat/completions
  │       │                           ├─ createOfflineLLM (rules; same tool path; only after opt-in, or on non-auth errors)
  │       │                           └─ test mocks / window.__canvasgptLLM (Playwright)
  │       └─ executeTool()  lib/agent/tools.ts (zod-validated) ─► useCanvasStore actions
  ├─ periodic synthesis every SYNTHESIS_EVERY notes (upsert_summary)
  └─ incremental layout (store.autoLayout on the book tree when structure changed)
```

* **Proxy**: `functions/api/agent/chat.ts` (Cloudflare Pages Function) and `server/src/routes/agent.routes.ts` (Express, local dev) are thin forwarders. They take the key from the `X-API-Key` header (in-app settings, `localStorage` only) or from the server env var `XAI_API_KEY`. They validate the model name, message count and tool count, and never log the key.
* **Key gate**: `lib/agent/provider.ts` (`hasConfiguredProvider`, `useAgentReady`) is the single check the input bar uses. A key counts if `localStorage canvasgpt_xai_key` is non-empty, or if a one-shot probe of `/api/agent/chat` (no browser key, empty body) returns 400 or 2xx — that means the proxy has `XAI_API_KEY`. 401/403, 404, 5xx and network errors leave the bar locked. Saving a key unlocks immediately; removing it re-locks it (unless offline mode is on, or a server key was found). The store also listens for `storage` events so another tab's save or remove is picked up. This check is deliberately a small façade so later providers (OpenAI, Anthropic, Gemini, …) can be added in one place.
* **Offline opt-in**: offline rules are off by default. "continue without AI" sets `canvasgpt_offline_ok`. The bar then shows an *Offline mode* badge and a link to add a key. Toolbar, manual blocks and everything except the agent input stay usable without a key.
* **Rejected key**: a 401 or 403 from the proxy is not retried offline. The bar shows "Grok key was rejected" with a **Fix key** button that opens Settings on the key field.
* **Undo**: each input pushes one snapshot first, so the toolbar Undo (or Cmd+Shift+Z) reverts one whole agent turn.

## 3. Agent loop

1. Build the messages: `system` = `SYSTEM_PROMPT` (taxonomy, relations, placement rules, merge rules, tool discipline). `user` = `mode=…`, `<note>`, `<hints>` (classifier guess, current chapter, top 5 lexical matches with scores, likely duplicate), and `<canvas>` (compact JSON, see §5).
2. Call the model with `TOOL_DEFS` and `tool_choice:"auto"`, at temperature 0.2.
3. Run each returned tool call in order. Each result (`{ok:true,…}` or `{ok:false,error,hint}`) goes back as a `tool` message.
4. Repeat until the model answers without tool calls. The caps are `maxSteps` = 8 and three consecutive all-failing rounds.
5. If the HTTP call itself fails with a non-auth error (network, 429, 5xx), the same turn re-runs with the offline rules engine. The toast then says `(offline: <reason>)`. A 401 or 403 is not retried offline; the input bar shows "Grok key was rejected" instead.

## 4. Tool schema

| Tool | Args | Effect |
|---|---|---|
| `get_canvas_state` | – | Compact canvas JSON |
| `find_nodes` | `query, limit?` | Lexical search |
| `create_block` | `kind?, type?, content, title?, parentId?, relation?, allowDuplicate?, source?` | Creates a distilled node under a parent (default: current chapter, else the book root). Title ≤ 6 words, body 1–3 bullets ≤ 25 words (quotes verbatim). `source` stores the raw dictation. Draws the parent→child edge (`contains` under book/chapter, else a kind-specific relation). Duplicate guard: if a same-kind note scores ≥ 0.55 (quotes ≥ 0.8), the distilled text is appended instead. `kind:book` renames the single root; `kind:chapter` finds or creates the chapter and moves the cursor. |
| `connect` | `fromId, toId, relation?, label?` | Typed, labelled edge (deduplicated) |
| `update_block` | `id, content?, append?, title?, kind?, source?` | Edit or merge (append a distilled bullet; `source` is appended to any existing raw dictation) |
| `delete_block` | `id` | Same store action as the × badge (`deleteBlock`) |
| `move_block` | `id, x, y` | |
| `auto_layout` | `rootId?, direction?` | Layered tidy-tree |
| `set_current_chapter` | `chapter, title?` | Moves the reading cursor (creates the chapter if needed) |
| `upsert_summary` | `scope: chapter\|book, chapterId?, content, title?` | One summary node per chapter / book, updated in place |
| `focus_block` | `id` | Selects the node and pans to it |
| `reply` | `text, aboutId?, asNode?` | A short answer becomes a toast. A long answer, or `asNode`, becomes an `answer` node linked to `aboutId`. |

References resolve from a full id, a ≥4-char id prefix (the canvas JSON uses 6-char short ids), an exact title, or a chapter label ("ch 3"). Arguments are lenient where models tend to be sloppy and strict where it matters. Ids may arrive as numbers, kinds have aliases (concept→idea, character→person…), and JSON is repaired (code fences, trailing commas, single quotes). Required fields and enums are still enforced.

## 5. Canvas state serialisation

`serializeCanvas()` sends `{book:{root,currentChapter}, nodes:[{id(6), kind, title, text (truncated to textLimit), ch?}], edges:[[from,to,relation]], truncated?}`. Positions and sizes are omitted because the model never needs pixels. If there are more than 250 nodes, book/chapter/summary nodes, the current chapter's notes and then the most recent nodes are kept and `truncated:true` is set, so the model can still call `find_nodes`.

## 6. Note taxonomy and styling

`lib/notes/kinds.ts` maps each kind to a base block type, an accent colour, a glyph and a default size. Relations have colours (`contradicts` is drawn dashed red, `contains` is muted). Kinds a person adds by hand also appear in the + handle picker.

## 7. Dictation pipeline

Mic button → `useDictation`: continuous recognition shows interim and buffered text live in the input (read-only while listening). A final chunk starts a 2.5 s commit timer. Saying "next note" / "new note" commits immediately. Each commit is one `submitInput()`, and the serial queue keeps the order even when the LLM is slow. The session auto-restarts on the browser's `end` event until you press stop.

## 8. Distillation

Dictation is treated as a capture of *relations and ideas*, not a transcript (`lib/agent/distill.ts`).

* **Contract:** a title of at most 6 words, and 1–3 markdown bullets totalling at most 25 words. Fillers, hedges and spoken fluff ("so basically", "umm", "you know") are dropped. `validateDistilledNote` checks a `create_block` payload against this contract; quotes are exempt from the body cap so their wording stays verbatim.
* **Grok:** the system prompt tells the model to distill first, put effort into classification and typed edges (supports, contradicts, example-of, causes, leads-to, contains/part-of, defines, …), pass the raw dictation as `source`, merge restatements with `update_block` (append a bullet), and split a multi-idea dictation into 2–4 linked nodes.
* **Offline:** `createOfflineLLM` runs the same `distillInput` helper (strip fillers, keep the key sentence or clauses, truncate, split long rambles) and then the same tools, so a node still gets a short body plus a `source` field. A small "Show original" toggle on the block reveals `source`; the PDF prints only the distilled text.

## 9. Merge and dedup logic

1. Blocking: stemmed tokens minus stop-words, scored with `max(Jaccard, 0.9·containment)` (containment only counts when the smaller side has ≥3 tokens).
2. The pipeline hints give the top 5 matches and a `likelyDuplicate`. The model decides between `update_block append` and `create_block`.
3. Executor backstop: `create_block` merges same-kind near-duplicates even if the model forgot.
4. Cross-links: the model adds at most 2 semantic edges per note, preferring links across chapters. Offline rules link to the best match scoring ≥ 0.3.

## 10. Synthesis

After every `SYNTHESIS_EVERY` (= 5) placed notes, a synthesis turn runs: chapter summaries for chapters with ≥2 notes, then the book summary with its takeaways. Each one is upserted in place, so repeated runs don't add nodes. Offline, these are rule-based digests (key ideas, people, quotes, questions, takeaways). The full book tree is then re-laid out.

## 11. Limits

* The model only sees a compact, possibly truncated view. Very large maps (>250 nodes) rely on `find_nodes`.
* Lexical matching misses paraphrases with no word overlap. Grok catches some of these, offline rules don't.
* Offline mode is opt-in and can't answer questions or run free-form commands. It only classifies, places, merges, tidies and summarises.
* Web Speech dictation needs Chrome/Edge/Safari and is cloud-backed in Chrome. Firefox has no `SpeechRecognition`, so the mic is hidden there.
* xAI marks Chat Completions as legacy in favour of the Responses API. We use Chat Completions for OpenAI-compatible tool calling, as requested. Moving to Responses only changes the proxy and `createXaiLLM`.
* Answers from the model's general knowledge ("summarise <book>" with no notes yet) are marked as such but are not verified.
