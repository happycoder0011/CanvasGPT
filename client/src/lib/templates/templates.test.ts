import { describe, expect, it } from 'vitest';
import { TEMPLATES, getTemplate, kindLabelFor, mergeLabels, withDefaultTemplate } from './defs';
import { buildSystemPrompt } from './prompts';
import { resolveTemplateId, TEMPLATE_IDS } from './types';

describe('canvas templates', () => {
  it('defines book, research, and notes', () => {
    expect(TEMPLATE_IDS).toEqual(['book', 'research', 'notes']);
    for (const id of TEMPLATE_IDS) {
      const t = getTemplate(id);
      expect(t.id).toBe(id);
      expect(t.placeholders.length).toBeGreaterThan(0);
      expect(t.taxonomy.length).toBeGreaterThan(3);
      expect(t.labels.root).toBeTruthy();
      expect(t.labels.section).toBeTruthy();
    }
  });

  it('defaults missing templateId to book', () => {
    expect(resolveTemplateId(undefined)).toBe('book');
    expect(resolveTemplateId('nope')).toBe('book');
    expect(withDefaultTemplate({ rootId: null, currentChapterId: null, notesSinceSynthesis: 0 }).templateId).toBe('book');
  });

  it('merges user label overrides', () => {
    const labels = mergeLabels('book', { section: 'Module', root: 'Course' });
    expect(labels.section).toBe('Module');
    expect(labels.root).toBe('Course');
    expect(kindLabelFor({ templateId: 'research', labels: { finding: 'Result' } }, 'finding')).toBe('Result');
  });

  it('builds template-specific system prompts mentioning structure and distill rules', () => {
    const book = buildSystemPrompt({ rootId: null, currentChapterId: null, notesSinceSynthesis: 0, templateId: 'book' });
    expect(book).toMatch(/Book/);
    expect(book).toMatch(/Distill/);
    expect(book).toMatch(/chapter/i);

    const research = buildSystemPrompt({ rootId: null, currentChapterId: null, notesSinceSynthesis: 0, templateId: 'research' });
    expect(research).toMatch(/Research/);
    expect(research).toMatch(/scope/i);
    expect(research).toMatch(/future/i);

    const notes = buildSystemPrompt({ rootId: null, currentChapterId: null, notesSinceSynthesis: 0, templateId: 'notes' });
    expect(notes).toMatch(/Notes/);
    expect(notes).toMatch(/section/i);
  });

  it('research taxonomy includes scope and future', () => {
    expect(TEMPLATES.research.taxonomy).toEqual(expect.arrayContaining(['scope', 'future', 'source', 'finding', 'method']));
  });
});
