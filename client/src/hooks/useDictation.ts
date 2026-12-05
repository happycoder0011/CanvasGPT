import { useCallback, useEffect, useRef, useState } from 'react';
import { useSettingsStore } from '@/stores/settings.store';
import { useUIStore } from '@/stores/ui.store';
import {
  isBraveSync,
  selectVoiceEngine,
  speechSupported,
  type NativeFailure,
  type VoiceEngine,
} from '@/lib/speech/detect';
import { NativeSpeechSession, COMMIT_PHRASES, DICTATION_COMMIT_MS } from '@/lib/speech/native';
import { mapSpeechError, modelDownloadToast, type MappedSpeechError } from '@/lib/speech/errors';
import { hasTranscriptionKey, getTranscriptionSource } from '@/lib/speech/keys';
import { pickVoiceModel, type VoiceQuality } from '@/lib/speech/models';
import { SpeechChunker, startCapture, type CaptureHandle } from '@/lib/speech/capture';
import { loadOnDeviceModel, transcribeOnDevice } from '@/lib/speech/ondevice';
import { startFallbackRecording, stopFallbackRecording, transcribeFallbackBlob } from '@/lib/speech/fallback';
import { registerTranscriptInjector } from '@/lib/speech/testBridge';

export { speechSupported, COMMIT_PHRASES, DICTATION_COMMIT_MS };

export type DictationStatus = 'idle' | 'listening' | 'downloading' | 'transcribing';

/**
 * Session-mode dictation.
 *
 * Chrome/Safari use the native Web Speech API (created inside the click
 * handler). Brave and other browsers, or a native `network` / silent-end
 * failure, transcribe on-device in a Web Worker (Transformers.js). Cloud
 * Whisper is only used when the user opts in and has an OpenAI/Groq key —
 * never the Grok key.
 */
export function useDictation(onCommit: (text: string) => void) {
  const lang = useSettingsStore((s) => s.dictationLang);
  const quality = useSettingsStore((s) => s.voiceQuality);
  const cloudOptIn = useSettingsStore((s) => s.cloudTranscription);

  const [active, setActive] = useState(false);
  const [buffer, setBuffer] = useState('');
  const [interim, setInterim] = useState('');
  const [error, setError] = useState<MappedSpeechError | null>(null);
  const [mode, setMode] = useState<VoiceEngine | null>(null);
  const [status, setStatus] = useState<DictationStatus>('idle');
  const [downloadLabel, setDownloadLabel] = useState<string | null>(null);

  const commitRef = useRef(onCommit);
  commitRef.current = onCommit;
  const langRef = useRef(lang);
  langRef.current = lang;
  const qualityRef = useRef(quality);
  qualityRef.current = quality;
  const activeRef = useRef(false);
  const bufRef = useRef('');
  const nativeRef = useRef<NativeSpeechSession | null>(null);
  const nativeFailedRef = useRef<NativeFailure | null>(null);
  const captureRef = useRef<CaptureHandle | null>(null);
  const chunkerRef = useRef<SpeechChunker | null>(null);
  const cloudRef = useRef<{ recorder: MediaRecorder; stream: MediaStream } | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const inflightRef = useRef(0);

  const pushError = useCallback((code: string, extra?: { isBrave?: boolean }) => {
    const mapped = mapSpeechError(code, { isBrave: extra?.isBrave, cloudOptIn: useSettingsStore.getState().cloudTranscription });
    setError(mapped.message ? mapped : null);
    if (mapped.message) {
      const action = mapped.offerAddKey
        ? { label: 'Add key', run: () => useSettingsStore.getState().openSettings('voice-key') }
        : undefined;
      useUIStore.getState().toast(mapped.message, 'error', 12000, action);
    }
  }, []);

  const flushCommit = useCallback((text?: string) => {
    const value = (text ?? bufRef.current).replace(COMMIT_PHRASES, '').trim();
    bufRef.current = '';
    setBuffer('');
    setInterim('');
    if (value) commitRef.current(value);
    return value;
  }, []);

  const appendTranscript = useCallback((text: string) => {
    const piece = text.trim();
    if (!piece) return;
    bufRef.current = `${bufRef.current} ${piece}`.trim();
    setBuffer(bufRef.current);
    if (COMMIT_PHRASES.test(bufRef.current)) flushCommit();
  }, [flushCommit]);

  const stopCapture = useCallback(() => {
    chunkerRef.current?.flush();
    chunkerRef.current = null;
    captureRef.current?.stop();
    captureRef.current = null;
  }, []);

  const stop = useCallback(async (opts: { commit?: boolean } = {}) => {
    const commit = opts.commit !== false;
    activeRef.current = false;
    const nativeLeftover = nativeRef.current?.stop(false) ?? '';
    nativeRef.current = null;
    if (nativeLeftover && !bufRef.current) {
      bufRef.current = nativeLeftover;
      setBuffer(nativeLeftover);
    }
    if (cloudRef.current) {
      const { recorder, stream } = cloudRef.current;
      cloudRef.current = null;
      try {
        setStatus('transcribing');
        const blob = await stopFallbackRecording(recorder, stream);
        const text = await transcribeFallbackBlob(blob, { language: langRef.current });
        if (text) appendTranscript(text);
      } catch (err) {
        const code = err instanceof Error && /not-allowed|permission/i.test(err.message) ? 'not-allowed' : 'audio-capture';
        pushError(code);
      }
    }
    stopCapture();
    // Wait for in-flight on-device chunks after the flush above has queued them.
    try { await queueRef.current; } catch { /* surfaced via pushError */ }
    setActive(false);
    setStatus('idle');
    setDownloadLabel(null);
    setInterim('');
    if (commit) flushCommit();
    else {
      const leftover = bufRef.current;
      bufRef.current = '';
      setBuffer('');
      return leftover;
    }
    return bufRef.current;
  }, [appendTranscript, flushCommit, pushError, stopCapture]);

  const startOnDeviceRef = useRef<(opts?: { inform?: boolean }) => Promise<void>>(async () => {});

  const startNative = useCallback(() => {
    const session = new NativeSpeechSession((event) => {
      if (event.type === 'interim') setInterim(event.text);
      else if (event.type === 'buffer') {
        bufRef.current = event.text;
        setBuffer(event.text);
      } else if (event.type === 'commit') flushCommit(event.text);
      else if (event.type === 'listening') {
        setActive(event.active);
        setStatus(event.active ? 'listening' : 'idle');
      } else if (event.type === 'unavailable') {
        nativeFailedRef.current = event.reason;
        nativeRef.current = null;
        const brave = isBraveSync();
        useUIStore.getState().toast(
          mapSpeechError(event.reason, { isBrave: brave }).message,
          'info',
          8000,
        );
        // Fall through to on-device. May need a fresh click on strict browsers.
        void startOnDeviceRef.current({ inform: false });
      } else if (event.type === 'error') {
        pushError(event.code);
        activeRef.current = false;
        setActive(false);
        setStatus('idle');
      }
    }, { lang: langRef.current });
    nativeRef.current = session;
    setMode('native');
    setError(null);
    activeRef.current = true;
    session.start();
  }, [flushCommit, pushError]);

  const startOnDevice = useCallback(async (opts: { inform?: boolean } = {}) => {
    const inform = opts.inform !== false;
    const qualityNow = qualityRef.current;
    const langNow = langRef.current;
    const choice = pickVoiceModel(qualityNow, langNow);
    const brave = isBraveSync();
    setMode('ondevice');
    setError(null);
    activeRef.current = true;
    setActive(true);
    setStatus('listening');
    if (inform) {
      const reason = brave ? 'brave' : (!speechSupported() ? 'unsupported' : (nativeFailedRef.current ?? 'unsupported'));
      if (reason === 'brave' || reason === 'network' || reason === 'silent-end' || reason === 'unsupported') {
        useUIStore.getState().toast(mapSpeechError(reason, { isBrave: brave }).message, 'info', 8000);
      }
    }

    const chunker = new SpeechChunker((chunk) => {
      inflightRef.current += 1;
      setStatus('transcribing');
      setInterim('transcribing…');
      queueRef.current = queueRef.current.then(async () => {
        try {
          const text = await transcribeOnDevice(chunk.samples, qualityRef.current, langRef.current);
          if (activeRef.current || inflightRef.current > 0) appendTranscript(text);
        } catch (err) {
          pushError('model-load');
          throw err;
        } finally {
          inflightRef.current = Math.max(0, inflightRef.current - 1);
          if (inflightRef.current === 0 && activeRef.current) {
            setInterim('');
            setStatus('listening');
          }
        }
      }).catch(() => { /* already toasted */ });
    });
    chunkerRef.current = chunker;

    try {
      const handle = await startCapture((samples) => chunkerRef.current?.push(samples));
      if (!activeRef.current) { handle.stop(); return; }
      captureRef.current = handle;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const code = /not-allowed|permission|denied/i.test(msg) ? 'not-allowed' : 'audio-capture';
      pushError(code);
      activeRef.current = false;
      setActive(false);
      setStatus('idle');
      return;
    }

    setStatus('downloading');
    setDownloadLabel(modelDownloadToast(choice.approxMB));
    try {
      const ready = await loadOnDeviceModel(qualityNow, langNow, (p) => {
        const total = p.total && p.total > 0 ? p.total : undefined;
        const loaded = p.loaded ?? 0;
        const pct = typeof p.progress === 'number'
          ? p.progress
          : total ? (loaded / total) * 100 : undefined;
        const mb = total ? Math.max(1, Math.round(total / (1024 * 1024))) : choice.approxMB;
        setDownloadLabel(modelDownloadToast(mb, pct));
        setStatus('downloading');
      });
      if (!activeRef.current) return;
      setDownloadLabel(null);
      setStatus('listening');
      if (!ready.cached) {
        useUIStore.getState().toast(`Voice model ready (${ready.device === 'webgpu' ? 'GPU' : 'on-device'}).`, 'success', 2500);
      }
    } catch {
      pushError('model-load');
      stopCapture();
      activeRef.current = false;
      setActive(false);
      setStatus('idle');
      setDownloadLabel(null);
    }
  }, [appendTranscript, pushError, stopCapture]);

  startOnDeviceRef.current = startOnDevice;

  const startCloud = useCallback(async () => {
    const source = getTranscriptionSource();
    if (!source) {
      pushError('cloud-key');
      return;
    }
    setMode('cloud');
    setError(null);
    try {
      const started = await startFallbackRecording();
      if (!started) return;
      cloudRef.current = started;
      activeRef.current = true;
      setActive(true);
      setStatus('listening');
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const code = /not-allowed|permission|denied/i.test(msg) ? 'not-allowed' : 'audio-capture';
      pushError(code);
    }
  }, [pushError]);

  const start = useCallback(() => {
    if (activeRef.current) return;
    setError(null);
    setDownloadLabel(null);
    const engine = selectVoiceEngine({
      isBrave: isBraveSync(),
      nativeCtor: speechSupported(),
      hasWhisperKey: hasTranscriptionKey(),
      cloudOptIn: useSettingsStore.getState().cloudTranscription,
      nativeFailed: nativeFailedRef.current,
    });
    if (engine === 'prompt') { pushError('cloud-key'); return; }
    if (engine === 'native') { startNative(); return; }
    if (engine === 'cloud') { void startCloud(); return; }
    void startOnDevice({ inform: true });
  }, [pushError, startCloud, startNative, startOnDevice]);

  // Rebind startNative's fallback without a cyclic hook dep: monkey-patch via ref.
  // startNative closes over the first startOnDevice; keep a stable wrapper.
  // (startOnDevice is already in the later version through startOnDeviceRef for safety.)
  useEffect(() => {
    startOnDeviceRef.current = startOnDevice;
  }, [startOnDevice]);

  const toggle = useCallback(() => {
    if (activeRef.current) void stop({ commit: true });
    else start();
  }, [start, stop]);

  useEffect(() => {
    registerTranscriptInjector((text) => appendTranscript(text));
    return () => registerTranscriptInjector(null);
  }, [appendTranscript]);

  useEffect(() => () => { activeRef.current = false; nativeRef.current?.stop(false); stopCapture(); }, [stopCapture]);

  return {
    active,
    buffer,
    interim,
    error,
    mode,
    status,
    downloadLabel,
    start,
    stop,
    toggle,
    openVoiceSettings: () => useSettingsStore.getState().openSettings('voice-key'),
  };
}

