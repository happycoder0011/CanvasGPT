import { describe, expect, it } from 'vitest';
import {
  BRAVE_ONDEVICE_TOAST,
  CLOUD_KEY_REQUIRED_MESSAGE,
  NETWORK_ONDEVICE_TOAST,
  mapSpeechError,
  modelDownloadToast,
} from './errors';

describe('mapSpeechError', () => {
  it('explains Brave / network / silent-end as a free on-device fallback, with no Add key prompt', () => {
    const brave = mapSpeechError('network', { isBrave: true });
    expect(brave.message).toBe(BRAVE_ONDEVICE_TOAST);
    expect(brave.offerAddKey).toBe(false);
    expect(mapSpeechError('brave').message).toBe(BRAVE_ONDEVICE_TOAST);
    expect(mapSpeechError('silent-end', { isBrave: true }).message).toBe(BRAVE_ONDEVICE_TOAST);
    expect(mapSpeechError('network', { isBrave: false }).message).toBe(NETWORK_ONDEVICE_TOAST);
  });

  it('explains not-allowed (mic permission) and service-not-allowed (Safari / Siri)', () => {
    const denied = mapSpeechError('not-allowed');
    expect(denied.message).toMatch(/padlock/i);
    expect(denied.offerAddKey).toBe(false);
    const safari = mapSpeechError('service-not-allowed');
    expect(safari.message).toMatch(/Siri|Dictation/i);
  });

  it('offers Add key only when cloud transcription is on but no key is set', () => {
    const missing = mapSpeechError('cloud-key');
    expect(missing.message).toBe(CLOUD_KEY_REQUIRED_MESSAGE);
    expect(missing.offerAddKey).toBe(true);
  });

  it('formats a one-time model download toast', () => {
    expect(modelDownloadToast(90)).toBe('Downloading voice model, 90 MB, one time…');
    expect(modelDownloadToast(90, 40)).toBe('Downloading voice model, 90 MB, one time (40%)…');
  });
});
