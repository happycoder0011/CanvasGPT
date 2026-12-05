/** 16 kHz mono capture with simple energy-based chunking. */

export const SAMPLE_RATE = 16000;
/** Emit a chunk after this much trailing silence. */
export const SILENCE_MS = 700;
/** Flush a long utterance even if the speaker hasn't paused. */
export const MAX_CHUNK_MS = 6000;
/** Ignore blips shorter than this. */
export const MIN_SPEECH_MS = 400;
const FRAME_SAMPLES = 512;
/** Absolute RMS floor; also compared against an adaptive noise estimate. */
const RMS_FLOOR = 0.012;

export function rms(frame: Float32Array): number {
  if (frame.length === 0) return 0;
  let s = 0;
  for (let i = 0; i < frame.length; i++) s += frame[i]! * frame[i]!;
  return Math.sqrt(s / frame.length);
}

export function downsample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input;
  if (fromRate <= 0 || toRate <= 0) return input;
  const ratio = fromRate / toRate;
  const outLen = Math.floor(input.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    let n = 0;
    for (let j = start; j < end && j < input.length; j++) {
      sum += input[j]!;
      n++;
    }
    out[i] = n ? sum / n : 0;
  }
  return out;
}

export interface AudioChunk {
  samples: Float32Array;
  durationMs: number;
}

/**
 * Accumulates 16 kHz mono samples and emits a chunk after ~700 ms of silence
 * or every ~6 s of continuous speech.
 */
export class SpeechChunker {
  private pending: number[] = [];
  private speechSamples = 0;
  private silenceSamples = 0;
  private inSpeech = false;
  private noise = RMS_FLOOR;
  private readonly silenceSamplesMax: number;
  private readonly maxSamples: number;
  private readonly minSamples: number;

  constructor(
    private readonly onChunk: (chunk: AudioChunk) => void,
    opts: { silenceMs?: number; maxChunkMs?: number; minSpeechMs?: number } = {},
  ) {
    this.silenceSamplesMax = Math.round(SAMPLE_RATE * (opts.silenceMs ?? SILENCE_MS) / 1000);
    this.maxSamples = Math.round(SAMPLE_RATE * (opts.maxChunkMs ?? MAX_CHUNK_MS) / 1000);
    this.minSamples = Math.round(SAMPLE_RATE * (opts.minSpeechMs ?? MIN_SPEECH_MS) / 1000);
  }

  push(samples: Float32Array): void {
    for (let off = 0; off < samples.length; off += FRAME_SAMPLES) {
      const frame = samples.subarray(off, Math.min(off + FRAME_SAMPLES, samples.length));
      const level = rms(frame);
      const threshold = Math.max(RMS_FLOOR, this.noise * 3.5);
      const voiced = level >= threshold;
      if (!voiced) this.noise = this.noise * 0.95 + level * 0.05;
      if (voiced) {
        this.inSpeech = true;
        this.speechSamples += frame.length;
        this.silenceSamples = 0;
      } else if (this.inSpeech) {
        this.silenceSamples += frame.length;
      }
      if (this.inSpeech) {
        for (let i = 0; i < frame.length; i++) this.pending.push(frame[i]!);
      }
      if (this.inSpeech && this.silenceSamples >= this.silenceSamplesMax && this.speechSamples >= this.minSamples) {
        this.emit();
      } else if (this.inSpeech && this.pending.length >= this.maxSamples) {
        this.emit();
      }
    }
  }

  /** Flush any remaining captured audio (e.g. on stop / Enter). */
  flush(): boolean {
    if (this.pending.length > 0) {
      this.emit();
      return true;
    }
    this.reset();
    return false;
  }

  private emit(): void {
    const samples = Float32Array.from(this.pending);
    const durationMs = Math.round((samples.length / SAMPLE_RATE) * 1000);
    this.reset();
    if (samples.length) this.onChunk({ samples, durationMs });
  }

  private reset(): void {
    this.pending = [];
    this.speechSamples = 0;
    this.silenceSamples = 0;
    this.inSpeech = false;
  }
}

const WORKLET_SOURCE = `
class CaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length) {
      const copy = new Float32Array(input[0]);
      this.port.postMessage(copy, [copy.buffer]);
    }
    return true;
  }
}
registerProcessor('canvasgpt-capture', CaptureProcessor);
`;

export interface CaptureHandle {
  stop(): void;
}

export async function startCapture(
  onSamples: (samples16k: Float32Array) => void,
  opts: {
    getUserMedia?: (c: MediaStreamConstraints) => Promise<MediaStream>;
    AudioContext?: typeof AudioContext;
  } = {},
): Promise<CaptureHandle> {
  const gum = opts.getUserMedia
    ?? ((c: MediaStreamConstraints) => navigator.mediaDevices.getUserMedia(c));
  const AC = opts.AudioContext ?? (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext);
  const stream = await gum({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const ctx = new AC();
  const source = ctx.createMediaStreamSource(stream);
  const rate = ctx.sampleRate;
  let stopped = false;

  const deliver = (raw: Float32Array) => {
    if (stopped) return;
    onSamples(downsample(raw, rate, SAMPLE_RATE));
  };

  let node: AudioNode | null = null;
  if (ctx.audioWorklet) {
    const url = URL.createObjectURL(new Blob([WORKLET_SOURCE], { type: 'application/javascript' }));
    try {
      await ctx.audioWorklet.addModule(url);
      const worklet = new AudioWorkletNode(ctx, 'canvasgpt-capture');
      worklet.port.onmessage = (e) => deliver(e.data as Float32Array);
      source.connect(worklet);
      // Worklet has no meaningful output; connect to a mute gain so the graph runs.
      const mute = ctx.createGain();
      mute.gain.value = 0;
      worklet.connect(mute);
      mute.connect(ctx.destination);
      node = worklet;
    } finally {
      URL.revokeObjectURL(url);
    }
  } else {
    const bufferSize = 4096;
    const proc = ctx.createScriptProcessor(bufferSize, 1, 1);
    proc.onaudioprocess = (e) => deliver(e.inputBuffer.getChannelData(0).slice());
    const mute = ctx.createGain();
    mute.gain.value = 0;
    source.connect(proc);
    proc.connect(mute);
    mute.connect(ctx.destination);
    node = proc;
  }

  if (ctx.state === 'suspended') await ctx.resume();

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      try { node?.disconnect(); } catch { /* ignore */ }
      try { source.disconnect(); } catch { /* ignore */ }
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}
