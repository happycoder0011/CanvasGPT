import {
  getSpeechRecognitionCtor,
  isNativeUnavailableError,
  isSilentEnd,
  SILENT_END_MS,
  type SpeechRecognitionCtor,
  type SpeechRecognitionEventLike,
  type SpeechRecognitionLike,
} from './detect';

/** Spoken phrases that commit the buffered note immediately. */
export const COMMIT_PHRASES = /\b(next note|new note|end note|full stop note)\s*[.!]?\s*$/i;
/** Silence after a final result that commits the buffer as one note. */
export const DICTATION_COMMIT_MS = 2500;

export type NativeSessionEvent =
  | { type: 'interim'; text: string }
  | { type: 'buffer'; text: string }
  | { type: 'commit'; text: string }
  | { type: 'unavailable'; reason: 'network' | 'silent-end' }
  | { type: 'error'; code: string }
  | { type: 'listening'; active: boolean };

export interface NativeSessionOptions {
  lang: string;
  ctor?: SpeechRecognitionCtor | null;
  now?: () => number;
  commitMs?: number;
  silentEndMs?: number;
  setTimeoutFn?: typeof setTimeout;
  clearTimeoutFn?: typeof clearTimeout;
}

/**
 * Session-mode Web Speech recognition. Constructed and started from a click
 * handler so the browser treats it as a user gesture.
 *
 * A `network` error, or an `end` with no result within ~1.5s of the first
 * start, is reported as `unavailable` so the caller can fall back to Whisper
 * or show a clear message (Brave's usual failure mode).
 */
export class NativeSpeechSession {
  private rec: SpeechRecognitionLike | null = null;
  private wanted = false;
  private buf = '';
  private startedAt = 0;
  private hadResult = false;
  /** Once any result has arrived in this user session, don't treat a later silent end as unavailable. */
  private sessionHadResult = false;
  private cycle = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private readonly now: () => number;
  private readonly commitMs: number;
  private readonly silentEndMs: number;
  private readonly setTimeoutFn: typeof setTimeout;
  private readonly clearTimeoutFn: typeof clearTimeout;

  constructor(
    private readonly emit: (e: NativeSessionEvent) => void,
    private readonly opts: NativeSessionOptions,
  ) {
    this.now = opts.now ?? Date.now;
    this.commitMs = opts.commitMs ?? DICTATION_COMMIT_MS;
    this.silentEndMs = opts.silentEndMs ?? SILENT_END_MS;
    this.setTimeoutFn = opts.setTimeoutFn ?? setTimeout;
    this.clearTimeoutFn = opts.clearTimeoutFn ?? clearTimeout;
  }

  get buffer(): string { return this.buf; }
  get active(): boolean { return this.wanted; }

  start(): void {
    const Ctor = this.opts.ctor ?? getSpeechRecognitionCtor();
    if (!Ctor) {
      this.emit({ type: 'error', code: 'unsupported' });
      return;
    }
    this.stopRecognition();
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.lang = this.opts.lang;
    r.onresult = (e) => this.handleResult(e);
    r.onerror = (e) => this.handleError(e.error);
    r.onend = () => this.handleEnd();
    this.rec = r;
    this.wanted = true;
    this.startedAt = this.now();
    this.hadResult = false;
    this.cycle += 1;
    this.emit({ type: 'listening', active: true });
    try {
      r.start();
    } catch {
      /* already started */
    }
  }

  /** Stop recognition. When `commit` is true (default), flush the buffer as a note. */
  stop(commit = true): string {
    this.wanted = false;
    this.stopRecognition();
    this.emit({ type: 'listening', active: false });
    this.emit({ type: 'interim', text: '' });
    if (commit) return this.flush();
    // Leave the buffer in place so the caller can commit or keep it in the input.
    return this.buf.trim();
  }

  private stopRecognition(): void {
    if (this.timer) {
      this.clearTimeoutFn(this.timer);
      this.timer = null;
    }
    const r = this.rec;
    this.rec = null;
    if (r) {
      r.onresult = null;
      r.onerror = null;
      r.onend = null;
      try { r.stop(); } catch { /* already stopped */ }
      try { r.abort?.(); } catch { /* ignore */ }
    }
  }

  handleResult(e: SpeechRecognitionEventLike): void {
    this.hadResult = true;
    this.sessionHadResult = true;
    let live = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      if (!res) continue;
      const t = res[0]?.transcript ?? '';
      if (res.isFinal) {
        this.buf = `${this.buf} ${t}`.trim();
        this.emit({ type: 'buffer', text: this.buf });
        if (COMMIT_PHRASES.test(this.buf)) this.flush();
        else this.armCommit();
      } else {
        live += t;
      }
    }
    this.emit({ type: 'interim', text: live });
  }

  handleError(code: string): void {
    if (code === 'no-speech' || code === 'aborted') return;
    if (isNativeUnavailableError(code)) {
      this.wanted = false;
      this.stopRecognition();
      this.emit({ type: 'listening', active: false });
      this.emit({ type: 'unavailable', reason: 'network' });
      return;
    }
    this.wanted = false;
    this.stopRecognition();
    this.emit({ type: 'listening', active: false });
    this.emit({ type: 'error', code });
  }

  handleEnd(): void {
    if (!this.wanted) return;
    const endedAt = this.now();
    if (
      !this.sessionHadResult
      && isSilentEnd({ startedAt: this.startedAt, endedAt, hadResult: this.hadResult, windowMs: this.silentEndMs })
    ) {
      this.wanted = false;
      this.stopRecognition();
      this.emit({ type: 'listening', active: false });
      this.emit({ type: 'unavailable', reason: 'silent-end' });
      return;
    }
    // Auto-restart while the user still has the mic toggled on.
    try {
      this.startedAt = this.now();
      this.hadResult = false;
      this.rec?.start();
    } catch {
      /* already started */
    }
  }

  private armCommit(): void {
    if (this.timer) this.clearTimeoutFn(this.timer);
    this.timer = this.setTimeoutFn(() => { this.flush(); }, this.commitMs);
  }

  private flush(): string {
    if (this.timer) {
      this.clearTimeoutFn(this.timer);
      this.timer = null;
    }
    const text = this.buf.replace(COMMIT_PHRASES, '').trim();
    this.buf = '';
    this.emit({ type: 'buffer', text: '' });
    this.emit({ type: 'interim', text: '' });
    if (text) this.emit({ type: 'commit', text });
    return text;
  }
}
