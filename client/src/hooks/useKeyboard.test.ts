import { describe, expect, it } from 'vitest';
import { isEditingText, shouldDeleteSelection } from './useKeyboard';

function key(name: string, target?: { closest?: (sel: string) => unknown; tagName?: string; isContentEditable?: boolean }) {
  return { key: name, target: target ?? { tagName: 'BODY', closest: () => null } } as unknown as KeyboardEvent;
}

describe('isEditingText', () => {
  it('detects inputs, textareas and contenteditable', () => {
    expect(isEditingText({ tagName: 'TEXTAREA' } as unknown as Element)).toBe(true);
    expect(isEditingText({ tagName: 'INPUT' } as unknown as Element)).toBe(true);
    expect(isEditingText({ tagName: 'DIV', isContentEditable: true } as unknown as Element)).toBe(true);
    expect(isEditingText({ tagName: 'DIV', isContentEditable: false } as unknown as Element)).toBe(false);
    expect(isEditingText(null)).toBe(false);
  });
});

describe('shouldDeleteSelection', () => {
  it('does not delete while a textarea is focused (the click-to-edit case)', () => {
    const textarea = { tagName: 'TEXTAREA', isContentEditable: false } as unknown as Element;
    expect(shouldDeleteSelection(key('Backspace'), textarea)).toBe(false);
    expect(shouldDeleteSelection(key('Delete'), textarea)).toBe(false);
  });

  it('does not delete when the event originated inside a block', () => {
    const target = { closest: (sel: string) => (sel === '[data-canvas-block="true"]' ? {} : null) };
    expect(shouldDeleteSelection(key('Backspace', target), { tagName: 'DIV', isContentEditable: false } as unknown as Element)).toBe(false);
  });

  it('deletes when focus is on the canvas/body', () => {
    const body = { tagName: 'BODY', isContentEditable: false, closest: () => null };
    expect(shouldDeleteSelection(key('Backspace', body), body as unknown as Element)).toBe(true);
  });

  it('ignores other keys', () => {
    const body = { tagName: 'BODY', isContentEditable: false, closest: () => null };
    expect(shouldDeleteSelection(key('a', body), body as unknown as Element)).toBe(false);
  });
});

  it('does not delete when a block is showing its editor even if focus was stolen', () => {
    const body = { tagName: 'BODY', isContentEditable: false, closest: () => null };
    const prev = globalThis.document;
    const doc = {
      querySelector: (sel: string) => (sel.includes('data-editing') ? {} : null),
      activeElement: body,
    };
    (globalThis as unknown as { document: unknown }).document = doc;
    try {
      expect(shouldDeleteSelection(key('Backspace', body), body as unknown as Element)).toBe(false);
    } finally {
      if (prev) (globalThis as unknown as { document: unknown }).document = prev;
      else delete (globalThis as unknown as { document?: unknown }).document;
    }
  });
