import { describe, expect, it } from 'vitest';
import { defaultDictationLang, dtypeFor, pickVoiceModel, whisperLanguage } from './models';

describe('pickVoiceModel', () => {
  it('uses Moonshine Base for Fast English and Whisper Small for Accurate English', () => {
    const fast = pickVoiceModel('fast', 'en-IN');
    expect(fast.id).toBe('onnx-community/moonshine-base-ONNX');
    expect(fast.approxMB).toBeGreaterThanOrEqual(60);
    expect(fast.family).toBe('moonshine');
    const accurate = pickVoiceModel('accurate', 'en-US');
    expect(accurate.id).toBe('onnx-community/whisper-small.en');
    expect(accurate.approxMB).toBeGreaterThan(200);
  });

  it('uses multilingual Whisper for Hindi', () => {
    expect(pickVoiceModel('fast', 'hi-IN').id).toBe('onnx-community/whisper-tiny');
    expect(pickVoiceModel('accurate', 'hi-IN').id).toBe('onnx-community/whisper-small');
    expect(whisperLanguage('hi-IN', true)).toBe('hindi');
    expect(whisperLanguage('en-IN', false)).toBeUndefined();
  });
});

describe('defaultDictationLang', () => {
  it('maps browser languages onto en-IN, en-US, or hi-IN', () => {
    expect(defaultDictationLang('en-IN')).toBe('en-IN');
    expect(defaultDictationLang('hi')).toBe('hi-IN');
    expect(defaultDictationLang('en-GB')).toBe('en-US');
    expect(defaultDictationLang('fr-FR')).toBe('fr-FR');
  });
});

describe('dtypeFor', () => {
  it('avoids the q8 Moonshine encoder that can yield empty transcripts', () => {
    const wasm = dtypeFor('moonshine', 'wasm') as Record<string, string>;
    expect(wasm.encoder_model).toBe('q4');
    expect(dtypeFor('whisper', 'wasm')).toBe('q8');
  });
});
