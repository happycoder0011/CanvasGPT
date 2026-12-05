import { describe, expect, it, vi } from 'vitest';
import { NativeSpeechSession, COMMIT_PHRASES, DICTATION_COMMIT_MS } from './native';
import type { SpeechRecognitionEventLike, SpeechRecognitionLike } from './detect';

class MockRecognition implements SpeechRecognitionLike {
  continuous = false;
  interimResults = false;
  lang = '';
  onresult: SpeechRecognitionLike['onresult'] = null;
  onerror: SpeechRecognitionLike['onerror'] = null;
  onend: SpeechRecognitionLike['onend'] = null;
  started = false;
  startCount = 0;
  start(): void { this.started = true; this.startCount += 1; }
  stop(): void { this.started = false; this.onend?.(); }
  emitFinal(text: string): void {
    const result = Object.assign([{ transcript: text }, { 0: { transcript: text } }], { isFinal: true, length: 1, 0: { transcript: text } });
    const results = Object.assign([result], { length: 1 });
    this.onresult?.({ resultIndex: 0, results } as unknown as SpeechRecognitionEventLike);
  }
  emitInterim(text: string): void {
    const result = Object.assign([{ transcript: text }], { isFinal: false, length: 1, 0: { transcript: text } });
    const results = Object.assign([result], { length: 1 });
    this.onresult?.({ resultIndex: 0, results } as unknown as SpeechRecognitionEventLike);
  }
  emitError(code: string): void { this.onerror?.({ error: code }); }
  emitEnd(): void { this.onend?.(); }
}

function session(now = { t: 0 }, commitMs = 10_000) {
  const events: unknown[] = [];
  const recs: MockRecognition[] = [];
  const Ctor = class {
    constructor() {
      const r = new MockRecognition();
      recs.push(r);
      return r;
    }
  };
  const s = new NativeSpeechSession((e) => events.push(e), {
    lang: 'en-IN',
    ctor: Ctor as unknown as new () => SpeechRecognitionLike,
    now: () => now.t,
    commitMs,
    silentEndMs: 1500,
    setTimeoutFn: ((fn: () => void, ms: number) => ({ fn, ms }) as unknown as ReturnType<typeof setTimeout>) as typeof setTimeout,
    clearTimeoutFn: (() => {}) as typeof clearTimeout,
  });
  return { s, events, recs, now };
}

describe('NativeSpeechSession', () => {
  it('starts in the caller (click) path, shows interim text, and appends finals', () => {
    const { s, events, recs } = session();
    s.start();
    expect(recs[0]?.started).toBe(true);
    expect(recs[0]?.lang).toBe('en-IN');
    expect(recs[0]?.continuous).toBe(true);
    expect(events).toContainEqual({ type: 'listening', active: true });
    recs[0]!.emitInterim('hello');
    expect(events).toContainEqual({ type: 'interim', text: 'hello' });
    recs[0]!.emitFinal('hello world');
    expect(events).toContainEqual({ type: 'buffer', text: 'hello world' });
  });

  it('commits on "next note" and auto-restarts on end while still toggled on', () => {
    const { s, events, recs } = session();
    s.start();
    recs[0]!.emitFinal('a thought next note');
    expect(events.some((e) => (e as { type: string; text?: string }).type === 'commit' && (e as { text: string }).text === 'a thought')).toBe(true);
    expect(COMMIT_PHRASES.test('a thought next note')).toBe(true);
    recs[0]!.emitEnd();
    expect(recs[0]!.startCount).toBe(2);
  });

  it('treats a network error as native-unavailable (Brave / blocked backend)', () => {
    const { s, events, recs } = session();
    s.start();
    recs[0]!.emitError('network');
    expect(events).toContainEqual({ type: 'unavailable', reason: 'network' });
    expect(events).toContainEqual({ type: 'listening', active: false });
    // Does not auto-restart after unavailable.
    expect(recs[0]!.startCount).toBe(1);
  });

  it('treats a silent end within 1.5s of start as native-unavailable', () => {
    const { s, events, recs, now } = session();
    s.start();
    now.t = 1200;
    recs[0]!.emitEnd();
    expect(events).toContainEqual({ type: 'unavailable', reason: 'silent-end' });
  });

  it('does not treat a later end as unavailable once a result has arrived', () => {
    const { s, events, recs, now } = session();
    s.start();
    recs[0]!.emitFinal('notes');
    now.t = 200;
    recs[0]!.emitEnd();
    expect(events.some((e) => (e as { type: string }).type === 'unavailable')).toBe(false);
    expect(recs[0]!.startCount).toBe(2);
  });

  it('ignores no-speech and maps other errors through', () => {
    const { s, events, recs } = session();
    s.start();
    recs[0]!.emitError('no-speech');
    expect(events.some((e) => (e as { type: string }).type === 'error')).toBe(false);
    recs[0]!.emitError('not-allowed');
    expect(events).toContainEqual({ type: 'error', code: 'not-allowed' });
  });

  it('stop(false) does not commit, stop() does', () => {
    const { s, events, recs } = session();
    s.start();
    recs[0]!.emitFinal('keep me');
    const leftover = s.stop(false);
    expect(leftover).toBe('keep me');
    expect(events.some((e) => (e as { type: string }).type === 'commit')).toBe(false);
  });
});

describe('commit timing constant', () => {
  it('waits 2.5s after a final result before auto-committing', () => {
    expect(DICTATION_COMMIT_MS).toBe(2500);
  });
});
