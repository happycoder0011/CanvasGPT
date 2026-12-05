import { dtypeFor, pickVoiceModel, whisperLanguage, type VoiceQuality } from './models';
import { SAMPLE_RATE } from './capture';

export interface LoadProgress {
  status?: string;
  file?: string;
  progress?: number;
  loaded?: number;
  total?: number;
}

export interface OnDeviceReady {
  device: 'webgpu' | 'wasm';
  model: string;
  cached: boolean;
}

type MockTranscribe = (audio: Float32Array, lang: string) => Promise<string>;

/** Test hook: when set, the worker is not started and this function is used instead. */
let mockTranscribe: MockTranscribe | null = null;
let mockReady: OnDeviceReady | null = { device: 'wasm', model: 'mock', cached: true };

export function setMockOnDeviceTranscriber(fn: MockTranscribe | null, ready: OnDeviceReady | null = null): void {
  mockTranscribe = fn;
  mockReady = fn ? (ready ?? { device: 'wasm', model: 'mock', cached: true }) : null;
}

export function isOnDeviceMocked(): boolean {
  return mockTranscribe !== null;
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
}

class OnDeviceClient {
  private worker: Worker | null = null;
  private seq = 1;
  private pending = new Map<number, Pending>();
  private onProgress: ((p: LoadProgress) => void) | null = null;
  private ready: OnDeviceReady | null = null;
  private loadedKey = '';

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('./transcribe.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent) => {
      const data = event.data as {
        type: string;
        requestId?: number;
        message?: string;
        device?: 'webgpu' | 'wasm';
        model?: string;
        cached?: boolean;
        status?: string;
        file?: string;
        progress?: number;
        loaded?: number;
        total?: number;
        text?: string;
      };
      if (data.type === 'progress') {
        this.onProgress?.({
          status: data.status,
          file: data.file,
          progress: data.progress,
          loaded: data.loaded,
          total: data.total,
        });
        return;
      }
      const id = data.requestId ?? 0;
      const slot = this.pending.get(id);
      if (data.type === 'error') {
        if (slot) {
          this.pending.delete(id);
          slot.reject(new Error(data.message || 'On-device transcription failed'));
        }
        return;
      }
      if (data.type === 'ready') {
        this.ready = { device: data.device ?? 'wasm', model: data.model ?? '', cached: !!data.cached };
        if (slot) {
          this.pending.delete(id);
          slot.resolve(this.ready);
        }
        return;
      }
      if (data.type === 'result') {
        if (slot) {
          this.pending.delete(id);
          slot.resolve(data.text ?? '');
        }
      }
    };
    worker.onerror = (err) => {
      for (const [id, slot] of this.pending) {
        slot.reject(new Error(err.message || 'Voice worker failed'));
        this.pending.delete(id);
      }
    };
    this.worker = worker;
    return worker;
  }

  private request<T>(payload: Record<string, unknown>, transfer: Transferable[] = []): Promise<T> {
    const requestId = this.seq++;
    const worker = this.ensureWorker();
    return new Promise<T>((resolve, reject) => {
      this.pending.set(requestId, { resolve: resolve as (v: unknown) => void, reject });
      worker.postMessage({ ...payload, requestId }, transfer);
    });
  }

  async load(
    quality: VoiceQuality,
    lang: string,
    onProgress?: (p: LoadProgress) => void,
  ): Promise<OnDeviceReady> {
    if (mockTranscribe) return mockReady ?? { device: 'wasm', model: 'mock', cached: true };
    const choice = pickVoiceModel(quality, lang);
    const key = `${choice.id}:${quality}:${lang}`;
    if (this.ready && this.loadedKey === key) return this.ready;
    this.onProgress = onProgress ?? null;
    // Device is picked inside the worker; send a wasm dtype first. The worker
    // uses the dtype we send for the first attempt, and a safe wasm dtype if
    // it has to fall back. We send moonshine/whisper q4/q8-safe dtypes that
    // work on both backends (moonshine q4/q4 is valid on webgpu and wasm).
    const dtype = dtypeFor(choice.family, 'wasm');
    const ready = await this.request<OnDeviceReady>({
      type: 'load',
      model: choice.id,
      dtype,
      family: choice.family,
      language: whisperLanguage(lang, choice.multilingual),
    });
    this.loadedKey = key;
    this.onProgress = null;
    return ready;
  }

  async transcribe(audio: Float32Array, quality: VoiceQuality, lang: string): Promise<string> {
    if (mockTranscribe) return mockTranscribe(audio, lang);
    const choice = pickVoiceModel(quality, lang);
    const copy = audio.slice();
    return this.request<string>({
      type: 'transcribe',
      audio: copy,
      sampleRate: SAMPLE_RATE,
      language: whisperLanguage(lang, choice.multilingual),
      family: choice.family,
    }, [copy.buffer]);
  }
}

const client = new OnDeviceClient();

export function getOnDeviceClient(): OnDeviceClient {
  return client;
}

export async function loadOnDeviceModel(
  quality: VoiceQuality,
  lang: string,
  onProgress?: (p: LoadProgress) => void,
): Promise<OnDeviceReady> {
  return getOnDeviceClient().load(quality, lang, onProgress);
}

export async function transcribeOnDevice(
  audio: Float32Array,
  quality: VoiceQuality,
  lang: string,
): Promise<string> {
  return getOnDeviceClient().transcribe(audio, quality, lang);
}
