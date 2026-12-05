import { afterEach, describe, expect, it } from 'vitest';
import { loadOnDeviceModel, setMockOnDeviceTranscriber, transcribeOnDevice } from './ondevice';

describe('on-device client (mocked worker)', () => {
  afterEach(() => setMockOnDeviceTranscriber(null));

  it('uses the mock transcriber when one is installed and never talks to a Worker', async () => {
    setMockOnDeviceTranscriber(async (audio, lang) => `heard ${audio.length} @ ${lang}`);
    const ready = await loadOnDeviceModel('fast', 'en-IN');
    expect(ready.model).toBe('mock');
    const text = await transcribeOnDevice(new Float32Array(16), 'fast', 'en-IN');
    expect(text).toBe('heard 16 @ en-IN');
  });
});
