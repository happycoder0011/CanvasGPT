import { describe, expect, it } from 'vitest';
import {
  MAX_BYTES_PER_ACCOUNT,
  MAX_CANVASES_PER_ACCOUNT,
  canvasCapError,
  isValidCanvasId,
  utf8Bytes,
} from './limits';

describe('Cloud Sync storage caps', () => {
  it('uses 100 canvases and 25 MB per account', () => {
    expect(MAX_CANVASES_PER_ACCOUNT).toBe(100);
    expect(MAX_BYTES_PER_ACCOUNT).toBe(25 * 1024 * 1024);
  });

  it('validates canvas ids', () => {
    expect(isValidCanvasId('abc-123_XYZ')).toBe(true);
    expect(isValidCanvasId('')).toBe(false);
    expect(isValidCanvasId('bad id')).toBe(false);
    expect(isValidCanvasId('x'.repeat(65))).toBe(false);
    expect(isValidCanvasId('../etc')).toBe(false);
  });

  it('counts utf8 bytes and formats cap errors', () => {
    expect(utf8Bytes('é')).toBe(2);
    expect(canvasCapError('count')).toMatch(/100 canvases/);
    expect(canvasCapError('bytes')).toMatch(/25 MB/);
  });
});
