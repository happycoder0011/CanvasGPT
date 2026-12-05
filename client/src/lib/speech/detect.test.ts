import { describe, expect, it, vi } from 'vitest';
import {
  getSpeechRecognitionCtor,
  isBrave,
  isBraveSync,
  isNativeUnavailableError,
  isSilentEnd,
  selectVoiceEngine,
  speechSupported,
  SILENT_END_MS,
} from './detect';

describe('speechSupported / ctor', () => {
  it('finds SpeechRecognition or webkitSpeechRecognition', () => {
    expect(speechSupported({})).toBe(false);
    expect(speechSupported(undefined)).toBe(false);
    const Ctor = class {};
    expect(getSpeechRecognitionCtor({ webkitSpeechRecognition: Ctor })).toBe(Ctor);
    expect(speechSupported({ SpeechRecognition: Ctor })).toBe(true);
  });
});

describe('Brave detection', () => {
  it('isBraveSync is true when navigator.brave exists', () => {
    expect(isBraveSync({})).toBe(false);
    expect(isBraveSync({ brave: { isBrave: async () => true } })).toBe(true);
  });

  it('isBrave awaits navigator.brave.isBrave()', async () => {
    const isBraveFn = vi.fn(async () => true);
    await expect(isBrave({ brave: { isBrave: isBraveFn } })).resolves.toBe(true);
    expect(isBraveFn).toHaveBeenCalled();
    await expect(isBrave({ brave: { isBrave: async () => false } })).resolves.toBe(false);
    await expect(isBrave({})).resolves.toBe(false);
  });
});

describe('selectVoiceEngine', () => {
  it('uses native speech when the ctor exists and this is not Brave', () => {
    expect(selectVoiceEngine({ nativeCtor: true, isBrave: false })).toBe('native');
  });

  it('skips native on Brave and uses on-device transcription (no key needed)', () => {
    expect(selectVoiceEngine({ nativeCtor: true, isBrave: true, hasWhisperKey: false })).toBe('ondevice');
    expect(selectVoiceEngine({ nativeCtor: true, isBrave: true, hasWhisperKey: true })).toBe('ondevice');
  });

  it('uses on-device when the ctor is missing or native already failed', () => {
    expect(selectVoiceEngine({ nativeCtor: false })).toBe('ondevice');
    expect(selectVoiceEngine({ nativeCtor: true, nativeFailed: 'network' })).toBe('ondevice');
    expect(selectVoiceEngine({ nativeCtor: true, nativeFailed: 'silent-end' })).toBe('ondevice');
  });

  it('uses cloud Whisper only when the user opted in and an OpenAI/Groq key exists', () => {
    expect(selectVoiceEngine({ nativeCtor: true, isBrave: true, cloudOptIn: true, hasWhisperKey: true })).toBe('cloud');
    expect(selectVoiceEngine({ nativeCtor: true, isBrave: true, cloudOptIn: true, hasWhisperKey: false })).toBe('prompt');
    expect(selectVoiceEngine({ nativeCtor: true, isBrave: false, nativeFailed: 'network', cloudOptIn: true, hasWhisperKey: true })).toBe('cloud');
  });
});

describe('native-unavailable heuristics', () => {
  it('treats a network error as native-unavailable', () => {
    expect(isNativeUnavailableError('network')).toBe(true);
    expect(isNativeUnavailableError('not-allowed')).toBe(false);
  });

  it('treats an end with no result within 1.5s as silent-end', () => {
    expect(isSilentEnd({ startedAt: 0, endedAt: 1400, hadResult: false })).toBe(true);
    expect(isSilentEnd({ startedAt: 0, endedAt: SILENT_END_MS, hadResult: false })).toBe(true);
    expect(isSilentEnd({ startedAt: 0, endedAt: 2000, hadResult: false })).toBe(false);
    expect(isSilentEnd({ startedAt: 0, endedAt: 200, hadResult: true })).toBe(false);
  });
});
