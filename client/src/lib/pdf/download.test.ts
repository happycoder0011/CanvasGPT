import { afterEach, describe, expect, it, vi } from 'vitest';
import { downloadBlob } from './download';

describe('downloadBlob', () => {
  const clicks: { href: string; download: string }[] = [];
  const original = globalThis.document;

  afterEach(() => {
    clicks.length = 0;
    if (original) globalThis.document = original;
    vi.restoreAllMocks();
  });

  it('clicks an anchor with the blob URL and filename, and returns a retry', () => {
    const created: { click: () => void; remove: () => void; href: string; download: string }[] = [];
    const body = { appendChild: vi.fn() };
    const documentMock = {
      createElement: vi.fn((tag: string) => {
        expect(tag).toBe('a');
        const a = {
          href: '',
          download: '',
          rel: '',
          style: { display: '' },
          click: vi.fn(() => clicks.push({ href: a.href, download: a.download })),
          remove: vi.fn(),
        };
        created.push(a);
        return a;
      }),
      body,
    };
    // @ts-expect-error test stub
    globalThis.document = documentMock;
    globalThis.URL = {
      createObjectURL: vi.fn(() => 'blob:test-pdf'),
      revokeObjectURL: vi.fn(),
    } as unknown as typeof URL;
    vi.stubGlobal('window', { setTimeout: vi.fn() });

    const retry = downloadBlob(new Blob(['%PDF-1.3'], { type: 'application/pdf' }), 'notes.pdf');
    expect(clicks).toEqual([{ href: 'blob:test-pdf', download: 'notes.pdf' }]);
    expect(body.appendChild).toHaveBeenCalled();
    expect(created[0]!.remove).toHaveBeenCalled();
    retry();
    expect(clicks).toHaveLength(2);
    expect(clicks[1]).toEqual({ href: 'blob:test-pdf', download: 'notes.pdf' });
  });
});
