import { useCallback, useEffect, useRef, useState } from 'react';

/* Minimal Web Speech API typings (not in lib.dom for all TS versions). */
interface SRAlternative { transcript: string }
interface SRResult { isFinal: boolean; 0: SRAlternative; length: number }
interface SREvent { resultIndex: number; results: ArrayLike<SRResult> }
interface SpeechRecognitionLike {
  continuous: boolean; interimResults: boolean; lang: string;
  onresult: ((e: SREvent) => void) | null; onerror: ((e: { error: string }) => void) | null; onend: (() => void) | null;
  start(): void; stop(): void;
}
type SRCtor = new () => SpeechRecognitionLike;

export function speechSupported(): boolean {
  return typeof window !== 'undefined' && !!((window as unknown as { SpeechRecognition?: SRCtor }).SpeechRecognition || (window as unknown as { webkitSpeechRecognition?: SRCtor }).webkitSpeechRecognition);
}

/** Spoken phrases that commit the buffered note immediately. */
export const COMMIT_PHRASES = /\b(next note|new note|end note|full stop note)\s*[.!]?\s*$/i;
/** Silence after a final result that commits the buffer as one note. */
export const DICTATION_COMMIT_MS = 2500;

/**
 * Session-mode dictation: continuous recognition; final chunks accumulate into a
 * buffer (shown live with the interim text); a pause or "next note" commits the
 * buffer through onCommit as one note. Recognition auto-restarts while active
 * because browsers end sessions after ~60s or on silence.
 */
export function useDictation(onCommit: (text: string) => void, lang = 'en-US') {
  const [active, setActive] = useState(false);
  const [buffer, setBuffer] = useState('');
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<SpeechRecognitionLike | null>(null);
  const activeRef = useRef(false);
  const bufRef = useRef('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;

  const commit = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    const text = bufRef.current.replace(COMMIT_PHRASES, '').trim();
    bufRef.current = '';
    setBuffer('');
    if (text) commitRef.current(text);
  }, []);

  const stop = useCallback(() => {
    activeRef.current = false;
    setActive(false);
    setInterim('');
    rec.current?.stop();
    commit();
  }, [commit]);

  const start = useCallback(() => {
    const W = window as unknown as { SpeechRecognition?: SRCtor; webkitSpeechRecognition?: SRCtor };
    const Ctor = W.SpeechRecognition || W.webkitSpeechRecognition;
    if (!Ctor) { setError('Dictation is not supported in this browser'); return; }
    const r = new Ctor();
    r.continuous = true;
    r.interimResults = true;
    r.lang = lang;
    r.onresult = (e) => {
      let live = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i]!;
        const t = res[0].transcript;
        if (res.isFinal) {
          bufRef.current = `${bufRef.current} ${t}`.trim();
          setBuffer(bufRef.current);
          if (COMMIT_PHRASES.test(bufRef.current)) commit();
          else {
            if (timer.current) clearTimeout(timer.current);
            timer.current = setTimeout(commit, DICTATION_COMMIT_MS);
          }
        } else live += t;
      }
      setInterim(live);
    };
    r.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') { setError(e.error); stop(); } };
    r.onend = () => { if (activeRef.current) { try { r.start(); } catch { /* already started */ } } };
    rec.current = r;
    activeRef.current = true;
    setActive(true);
    setError(null);
    r.start();
  }, [commit, lang, stop]);

  useEffect(() => () => { activeRef.current = false; rec.current?.stop(); }, []);

  return { active, buffer, interim, error, start, stop, toggle: () => (activeRef.current ? stop() : start()) };
}
