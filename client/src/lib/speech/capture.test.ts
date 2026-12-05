import { describe, expect, it } from 'vitest';
import { SpeechChunker, downsample, rms, SAMPLE_RATE } from './capture';

describe('downsample / rms', () => {
  it('downsamples 48 kHz to 16 kHz and measures energy', () => {
    const input = new Float32Array(4800);
    for (let i = 0; i < input.length; i++) input[i] = i % 2 === 0 ? 0.5 : -0.5;
    const out = downsample(input, 48000, SAMPLE_RATE);
    expect(out.length).toBe(1600);
    expect(rms(new Float32Array(16).fill(0))).toBe(0);
    expect(rms(new Float32Array(16).fill(1))).toBe(1);
  });
});

describe('SpeechChunker', () => {
  it('emits a chunk after ~700ms of silence following speech', () => {
    const chunks: { durationMs: number; len: number }[] = [];
    const c = new SpeechChunker((ch) => chunks.push({ durationMs: ch.durationMs, len: ch.samples.length }), {
      silenceMs: 700,
      minSpeechMs: 400,
      maxChunkMs: 6000,
    });
    const speech = new Float32Array(SAMPLE_RATE); // 1s of loud audio
    speech.fill(0.2);
    c.push(speech);
    expect(chunks.length).toBe(0);
    const silence = new Float32Array(Math.round(SAMPLE_RATE * 0.75));
    c.push(silence);
    expect(chunks.length).toBe(1);
    expect(chunks[0]!.len).toBeGreaterThan(SAMPLE_RATE * 0.4);
  });

  it('flushes a long utterance at max chunk length and flush() emits leftovers', () => {
    const chunks: number[] = [];
    const c = new SpeechChunker((ch) => chunks.push(ch.samples.length), {
      silenceMs: 700,
      minSpeechMs: 200,
      maxChunkMs: 1000,
    });
    c.push(new Float32Array(SAMPLE_RATE * 2).fill(0.3));
    expect(chunks.length).toBeGreaterThanOrEqual(1);
    c.push(new Float32Array(SAMPLE_RATE * 0.5).fill(0.3));
    expect(c.flush()).toBe(true);
    expect(chunks.length).toBeGreaterThanOrEqual(2);
  });
});
