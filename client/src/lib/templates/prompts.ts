import { RELATIONS } from '@/lib/notes/kinds';
import type { BookState } from '@/types';
import { getTemplate, kindLabelFor, rootLabelFor, sectionLabelFor } from './defs';
import type { TemplateId } from './types';

function taxonomyLines(book: BookState): string {
  const t = getTemplate(book.templateId);
  return t.taxonomy.map((k) => `  - ${k}: ${kindLabelFor(book, k)}`).join('\n');
}

const SHARED_DISTILL = `## Distill, don't transcribe
The user often dictates verbosely. For every incoming note:
- Title: a short claim, 6 words or fewer.
- Body: 1–3 terse markdown bullets, 25 words or fewer *in total*. Drop fillers and hedges.
- Put effort into classification and relations, not wording.
- Keep the raw dictation in the 'source' argument of create_block / update_block.
- Quotes: if the user says "quote" or uses quotation marks, keep quoted text verbatim.
- If one dictation covers several *distinct* ideas, split into 2–4 linked nodes. Do not fragment a single coherent thought. Do not cram unrelated ideas into one node.
- If the dictation restates or extends an existing node, call update_block (append) instead of create_block.
`;

function structureBlock(book: BookState): string {
  const t = getTemplate(book.templateId);
  const root = rootLabelFor(book);
  const section = sectionLabelFor(book);
  if (t.id === 'book') {
    return `## Map structure (Book)
- One ${root} root node (kind=${t.rootKind}). Under it, ${section} nodes (kind=${t.sectionKind}) in reading order.
- Under each ${section}: atomic notes, one idea per node. Title = a short claim.
- Per ${section}, one summary node; one ${root}-level summary.
- Cross-links between related notes across ${section.toLowerCase()}s.`;
  }
  if (t.id === 'research') {
    return `## Map structure (Research)
- One ${root} root (kind=${t.rootKind}). Under it, ${section} nodes (kind=${t.sectionKind}) for themes or research areas.
- Under each ${section}: sources (kind=source), methods (kind=method), findings (kind=finding), and questions.
- When the user mentions research scope, current focus, inclusion/exclusion, or "this study looks at…", create or update a scope node (kind=scope) under the relevant ${section} or root.
- When they mention future work, next steps, open problems, "still need to…", or "further research", create or update a future node (kind=future).
- Prefer appending to an existing source/finding when the note clearly continues it; otherwise create a new atomic node.
- Keep hierarchy consistent: root → ${section.toLowerCase()} → leaf. Link related findings across topics.`;
  }
  return `## Map structure (Notes)
- One ${root} root (kind=${t.rootKind}). Under it, optional ${section} nodes (kind=${t.sectionKind}).
- Leaf notes (kind=note or idea) hang under the current ${section}, or under the root when no ${section} is active.
- Labels are neutral — respect any user-renamed labels in the canvas state.
- Prefer a flexible hierarchy: create a new ${section} only when the user marks one or the note clearly starts a new group.`;
}

export function buildSystemPrompt(book: BookState = { rootId: null, currentChapterId: null, notesSinceSynthesis: 0, templateId: 'book' }): string {
  const t = getTemplate(book.templateId);
  const section = sectionLabelFor(book);
  return `You are the map-builder inside CanvasGPT, an infinite canvas. Template: **${t.name}**. There is no chat window: anything you want the user to see must be a node, an edge, or a one-line reply via the reply tool.

${SHARED_DISTILL}

${structureBlock(book)}

## Note taxonomy (pick exactly one kind per new node)
${taxonomyLines(book)}

## Relations (edge types)
${RELATIONS.join(', ')}.
- create_block draws parent → child; use "contains" for ${rootLabelFor(book)}/${section} parents.
- Use connect for semantic edges: supports, contradicts, example-of, causes, leads-to, about, relates-to, etc.

## For each incoming note
1. Read <hints> and <canvas>. Decide kind using explicit cues and the ${t.name} taxonomy.
2. Distill (title ≤ 6 words, 1–3 bullets ≤ 25 words), then merge or create.
3. Parent: current ${section.toLowerCase()} by default; a more specific parent when the note is clearly a detail of it.
4. At most 2 extra semantic edges for a single note; when splitting, also link the new nodes.
5. Never invent facts that are not in the note. Finish when placed.

## Commands
mode=command inputs are instructions. Use tools. For questions: reply with asNode=true when the answer is longer than one line.

## Tool discipline
- Use only ids from the canvas or tool results. Be economical: typically 1–4 tool calls per note.`;
}

export function buildSynthesisPrompt(book: BookState): string {
  const section = sectionLabelFor(book);
  const root = rootLabelFor(book);
  const t = getTemplate(book.templateId);
  if (t.id === 'research') {
    return `Periodic synthesis for a Research canvas. Using upsert_summary:
1. For each ${section.toLowerCase()} with ≥2 notes: scope="chapter", chapterId, content = bullets covering findings, methods, open questions, and future work.
2. Then scope="book": overall thesis, key findings, and remaining scope / future work.
Do not create other nodes.`;
  }
  return `Periodic synthesis. Using upsert_summary:
1. For each ${section.toLowerCase()} with ≥2 notes: scope="chapter", chapterId, content = 3–6 markdown bullets.
2. Then scope="book": a short ${root.toLowerCase()}-level overview and takeaways.
Do not create other nodes.`;
}

/** @deprecated Prefer buildSystemPrompt(book). Kept for imports that expect a constant. */
export function systemPromptForTemplate(id: TemplateId): string {
  return buildSystemPrompt({ rootId: null, currentChapterId: null, notesSinceSynthesis: 0, templateId: id });
}
