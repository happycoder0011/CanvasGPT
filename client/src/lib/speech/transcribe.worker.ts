/// <reference lib="webworker" />
/**
 * On-device ASR worker. Loads @huggingface/transformers lazily and keeps the
 * pipeline warm. Single-threaded WASM so Cross-Origin Isolation (COOP/COEP)
 * is not required; WebGPU is used when the worker can request an adapter.
 *
 * Models are fetched from the Hugging Face CDN and cached by the browser.
 */
import { env, pipeline, type AutomaticSpeechRecognitionPipeline, type ProgressCallback } from '@huggingface/transformers';
import { dtypeFor } from './models';

env.allowLocalModels = false;
env.useBrowserCache = true;
// Avoid SharedArrayBuffer / COOP-COEP. Slightly slower WASM, doesn't break the app.
const ORT_WASM_CDN = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0-dev.20260914-8d85527a0/dist/';
try {
  const wasm = env.backends?.onnx?.wasm;
  if (wasm) {
    wasm.numThreads = 1;
    wasm.proxy = false;
    wasm.wasmPaths = ORT_WASM_CDN;
  }
} catch {
  /* older typings */
}

type Device = 'webgpu' | 'wasm';

interface LoadMsg {
  type: 'load';
  requestId: number;
  model: string;
  dtype: string | Record<string, string>;
  language?: string;
  family: 'moonshine' | 'whisper';
}
interface TranscribeMsg {
  type: 'transcribe';
  requestId: number;
  audio: Float32Array;
  sampleRate: number;
  language?: string;
  family: 'moonshine' | 'whisper';
}
type InMsg = LoadMsg | TranscribeMsg | { type: 'dispose' };

let transcriber: AutomaticSpeechRecognitionPipeline | null = null;
let loadedKey = '';

async function pickDevice(): Promise<Device> {
  try {
    const gpu = (self as unknown as { navigator?: { gpu?: { requestAdapter?: () => Promise<unknown> } } }).navigator?.gpu;
    if (gpu?.requestAdapter) {
      const adapter = await gpu.requestAdapter();
      if (adapter) return 'webgpu';
    }
  } catch {
    /* WebGPU unavailable or blocked */
  }
  return 'wasm';
}

const onProgress: ProgressCallback = (info) => {
  const rec = info as unknown as {
    status?: string;
    file?: string;
    name?: string;
    progress?: number;
    loaded?: number;
    total?: number;
  };
  self.postMessage({
    type: 'progress',
    status: rec.status,
    file: rec.file || rec.name,
    progress: rec.progress,
    loaded: rec.loaded,
    total: rec.total,
  });
};

async function load(msg: LoadMsg): Promise<void> {
  const device = await pickDevice();
  const key = `${msg.model}:${device}:${JSON.stringify(msg.dtype)}`;
  if (transcriber && loadedKey === key) {
    self.postMessage({ type: 'ready', requestId: msg.requestId, device, model: msg.model, cached: true });
    return;
  }
  if (transcriber) {
    try { await transcriber.dispose(); } catch { /* ignore */ }
    transcriber = null;
  }
  const dtype = dtypeFor(msg.family, device);
  try {
    transcriber = await pipeline('automatic-speech-recognition', msg.model, {
      device,
      dtype: dtype as never,
      progress_callback: onProgress,
    });
    loadedKey = key;
    self.postMessage({ type: 'ready', requestId: msg.requestId, device, model: msg.model, cached: false });
  } catch (err) {
    if (device === 'webgpu') {
      // Fall back to WASM if WebGPU shader/dtype support fails.
      transcriber = await pipeline('automatic-speech-recognition', msg.model, {
        device: 'wasm',
        dtype: msg.family === 'moonshine'
          ? { encoder_model: 'q4', decoder_model_merged: 'q4' }
          : 'q8',
        progress_callback: onProgress,
      });
      loadedKey = `${msg.model}:wasm:fallback`;
      self.postMessage({ type: 'ready', requestId: msg.requestId, device: 'wasm', model: msg.model, cached: false });
      return;
    }
    throw err;
  }
}

async function transcribe(msg: TranscribeMsg): Promise<void> {
  if (!transcriber) throw new Error('Voice model is not loaded yet');
  const audio = msg.audio;
  const opts: Record<string, unknown> = {};
  if (msg.family === 'whisper') {
    if (msg.language) {
      opts.language = msg.language;
      opts.task = 'transcribe';
    }
  }
  const output = await transcriber(audio, opts);
  const text = (Array.isArray(output) ? output[0]?.text : output?.text) ?? '';
  self.postMessage({ type: 'result', requestId: msg.requestId, text: String(text).trim() });
}

self.onmessage = (event: MessageEvent<InMsg>) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  const run = async () => {
    if (msg.type === 'dispose') {
      if (transcriber) {
        try { await transcriber.dispose(); } catch { /* ignore */ }
        transcriber = null;
        loadedKey = '';
      }
      return;
    }
    if (msg.type === 'load') {
      await load(msg);
      return;
    }
    if (msg.type === 'transcribe') {
      await transcribe(msg);
    }
  };
  void run().catch((err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    const requestId = 'requestId' in msg ? msg.requestId : 0;
    self.postMessage({ type: 'error', requestId, message });
  });
};
