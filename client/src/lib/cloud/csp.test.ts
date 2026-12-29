import { readFileSync } from 'fs';
import { resolve } from 'path';
import { describe, expect, it } from 'vitest';

describe('CSP headers for Turnstile', () => {
  const headers = readFileSync(resolve(__dirname, '../../../public/_headers'), 'utf8');

  it('allows Turnstile scripts and iframes', () => {
    expect(headers).toMatch(/Content-Security-Policy:/);
    expect(headers).toMatch(/script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
    expect(headers).toMatch(/frame-src[^;]*https:\/\/challenges\.cloudflare\.com/);
  });

  it('allows Cloudflare Web Analytics beacons', () => {
    expect(headers).toMatch(/connect-src[^;]*https:\/\/cloudflareinsights\.com/);
    expect(headers).toMatch(/script-src[^;]*https:\/\/static\.cloudflareinsights\.com/);
  });
});
