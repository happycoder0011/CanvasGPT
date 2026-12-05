import type { Block } from '@/types';
import { inlineMd, needsRichText, normalizeText, normKey, stripPlaceholder } from './text';

/** A readable piece of a note, before it is wrapped and paginated. */
export type Atom =
  | { t: 'p'; text: string; style: 'body' | 'quote' | 'sub'; gapBefore: boolean }
  | { t: 'li'; text: string; depth: number; marker: string | null; gapBefore: boolean }
  | { t: 'code'; lines: string[] }
  | { t: 'table'; rows: string[][] };

export interface BodyOptions {
  /** The note's title: a first line that repeats it is dropped. */
  title: string;
  kind?: string;
  /** Normalised keys of lines already shown elsewhere (e.g. in the book summary). */
  seen?: Set<string>;
}

function parseTableCells(content: string): string[][] {
  const t = content.trim();
  if (!t) return [];
  try {
    const parsed = JSON.parse(t) as unknown;
    if (Array.isArray(parsed)) return parsed.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '')) : [String(r ?? '')]));
  } catch { /* markdown table below */ }
  const rows: string[][] = [];
  for (const line of t.split('\n').filter((l) => l.trim())) {
    const s = line.trim();
    if (/^\|?[\s\-:|]+\|?$/.test(s)) continue;
    rows.push(s.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => inlineMd(c.trim())));
  }
  return rows;
}

const isBulletLine = (l: string) => /^(\s*)([-*+]|\d+[.)])\s+/.test(l);

/** Markdown-ish content → atoms. Drops placeholders, a repeated title and empty headings. */
export function parseBody(b: Block, opts: BodyOptions): Atom[] {
  if (b.type === 'drawing' || b.type === 'diagram') return [];
  if (b.type === 'table') {
    const rows = parseTableCells(b.content).map((r) => r.map((c) => normalizeText(inlineMd(c))));
    return rows.some((r) => r.some((c) => c.trim())) ? [{ t: 'table', rows }] : [];
  }
  if (b.type === 'code') {
    const lines = b.content.replace(/\t/g, '  ').split('\n').map(normalizeText);
    while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
    return lines.length ? [{ t: 'code', lines }] : [];
  }

  const atoms: Atom[] = [];
  const raw = b.content.split('\n');
  let inFence = false;
  let fence: string[] = [];
  let gap = false;
  const isQuoteKind = b.meta.kind === 'quote';

  for (let i = 0; i < raw.length; i++) {
    const r = raw[i]!;
    if (/^\s*```/.test(r)) {
      if (inFence) { if (fence.length) atoms.push({ t: 'code', lines: fence.map(normalizeText) }); fence = []; }
      inFence = !inFence;
      continue;
    }
    if (inFence) { fence.push(r.replace(/\t/g, '  ')); continue; }
    const l = r.trimEnd();
    if (!l.trim()) { gap = true; continue; }
    if (/^\s*\|?\s*:?-{2,}/.test(l) && /\|/.test(l)) continue; // table separator
    if (/^\s*\|.*\|\s*$/.test(l)) {
      // consecutive pipe rows become one table
      const rows: string[][] = [];
      let j = i;
      for (; j < raw.length && /^\s*\|.*\|\s*$/.test(raw[j]!); j++) {
        if (/^\s*\|?\s*:?-{2,}/.test(raw[j]!)) continue;
        rows.push(raw[j]!.trim().replace(/^\||\|$/g, '').split('|').map((c) => normalizeText(inlineMd(c.trim()))));
      }
      i = j - 1;
      atoms.push({ t: 'table', rows });
      gap = false;
      continue;
    }
    const h = /^\s*#{1,6}\s+(.*)$/.exec(l);
    if (h) {
      const text = normalizeText(inlineMd(stripPlaceholder(h[1]!))).trim();
      if (text) atoms.push({ t: 'p', text, style: 'sub', gapBefore: true });
      gap = false;
      continue;
    }
    const q = /^\s*>\s?(.*)$/.exec(l);
    if (q) {
      const text = normalizeText(inlineMd(stripPlaceholder(q[1]!))).trim();
      if (text) atoms.push({ t: 'p', text, style: 'quote', gapBefore: gap });
      gap = false;
      continue;
    }
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l);
    if (li) {
      const text = normalizeText(inlineMd(stripPlaceholder(li[3]!))).trim();
      if (text) {
        atoms.push({
          t: 'li', text, depth: Math.min(3, Math.floor(li[1]!.length / 2)),
          marker: /\d/.test(li[2]!) ? li[2]! : null, gapBefore: gap && atoms.length > 0,
        });
      }
      gap = false;
      continue;
    }
    const text = normalizeText(inlineMd(stripPlaceholder(l.trim()))).trim();
    if (!text) continue;
    // A short unpunctuated line right above a list reads as a sub-heading.
    const next = raw[i + 1];
    const subHeading = !isQuoteKind && text.split(/\s+/).length <= 5 && !/[.:;!?]$/.test(text) && next !== undefined && isBulletLine(next);
    atoms.push({ t: 'p', text, style: subHeading ? 'sub' : isQuoteKind ? 'quote' : 'body', gapBefore: gap });
    gap = false;
  }

  // Drop a first line that repeats the title, and chapter/book boilerplate like "Ch 1".
  const tk = normKey(opts.title);
  const boiler = opts.kind === 'chapter' || opts.kind === 'book';
  const out = atoms.filter((a, idx) => {
    if (a.t !== 'p' && a.t !== 'li') return true;
    const k = normKey(a.text);
    if (!k) return false;
    if (idx === 0 && a.t === 'p' && k === tk) return false;
    if (boiler && a.t === 'p' && (tk.includes(k) || /^ch(apter)?\d+$/.test(k))) return false;
    return true;
  });

  // Empty sub-headings ("Takeaways" with nothing under it).
  const trimmed = out.filter((a, idx) => {
    if (a.t === 'p' && a.style === 'sub') {
      const n = out[idx + 1];
      return !!n && !(n.t === 'p' && n.style === 'sub');
    }
    return true;
  });

  // De-duplicate against lines shown elsewhere.
  const seen = opts.seen;
  const result = seen ? trimmed.filter((a) => {
    if (a.t !== 'li' && a.t !== 'p') return true;
    const k = normKey(a.text);
    return !(k.length > 12 && seen.has(k));
  }) : trimmed;
  if (result.length) result[0] = { ...result[0]!, gapBefore: false } as Atom;
  return result;
}

/** Keys of the text lines in atoms, for de-duplication. */
export function atomKeys(atoms: Atom[]): string[] {
  return atoms.flatMap((a) => (a.t === 'p' || a.t === 'li' ? [normKey(a.text)] : []));
}

export function hasRich(atoms: Atom[]): boolean {
  return atoms.some((a) => (a.t === 'p' || a.t === 'li' ? needsRichText(a.text) : a.t === 'code' ? a.lines.some(needsRichText) : a.rows.some((r) => r.some(needsRichText))));
}
