import { describe, expect, it } from 'vitest';
import { UrlError, isBrowserDirectUrl, isPrivateHost, validateBaseUrl } from './security';
import { ALLOWED_HOSTS } from './registry';

const server = (u: string) => validateBaseUrl(u, { mode: 'server' });
const browser = (u: string) => validateBaseUrl(u, { mode: 'browser' });

describe('server-side base URL validation (SSRF)', () => {
  it('accepts public https URLs and normalises them', () => {
    expect(server('https://llm.example.com/v1/')).toBe('https://llm.example.com/v1');
    expect(server('https://api.example.com:8443/openai/v1')).toBe('https://api.example.com:8443/openai/v1');
  });

  const blocked = [
    'http://llm.example.com/v1',                 // not https
    'https://localhost/v1', 'https://localhost:3000', 'https://foo.localhost',
    'https://127.0.0.1/v1', 'https://127.1.2.3', 'https://0.0.0.0',
    'https://10.0.0.5', 'https://172.16.0.1', 'https://172.31.255.255', 'https://192.168.1.1',
    'https://169.254.169.254/latest/meta-data',  // cloud metadata
    'https://100.64.0.1',                        // CGNAT
    'https://198.18.0.1', 'https://224.0.0.1', 'https://255.255.255.255',
    'https://2130706433',                        // 127.0.0.1 as a decimal integer
    'https://0x7f000001', 'https://0177.0.0.1', 'https://127.1',
    'https://[::1]/v1', 'https://[::]/', 'https://[fd00::1]', 'https://[fe80::1]', 'https://[fc00::1]',
    'https://[::ffff:127.0.0.1]', 'https://[::ffff:7f00:1]', 'https://[::ffff:10.0.0.1]', 'https://[::ffff:a9fe:a9fe]',
    'https://[64:ff9b::7f00:1]',                 // NAT64 → 127.0.0.1
    'https://metadata.google.internal', 'https://db.internal', 'https://printer.local', 'https://router.lan', 'https://intranet',
    'https://user:pass@llm.example.com',          // credentials
    'https://llm.example.com/v1?x=1', 'https://llm.example.com/v1#frag',
    'ftp://llm.example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'not a url', '',
  ];
  for (const u of blocked) it(`rejects ${JSON.stringify(u)}`, () => expect(() => server(u)).toThrow(UrlError));

  it('does not mistake public lookalikes for private hosts', () => {
    for (const h of ['api.example.com', '8.8.8.8', '1.1.1.1', 'localhost.example.com', '172.32.0.1', '100.63.0.1', '[2606:4700::1111]']) expect(isPrivateHost(h)).toBe(false);
    for (const h of ['172.31.0.1', '100.127.255.255', '192.168.0.1', '[::1]', 'localhost', 'a.local']) expect(isPrivateHost(h)).toBe(true);
  });
});

describe('browser-side base URL validation', () => {
  it('allows http only for localhost', () => {
    expect(browser('http://localhost:11434/v1')).toBe('http://localhost:11434/v1');
    expect(browser('http://127.0.0.1:1234/v1/')).toBe('http://127.0.0.1:1234/v1');
    expect(browser('http://[::1]:8080/v1')).toBe('http://[::1]:8080/v1');
    expect(browser('https://llm.example.com/v1')).toBe('https://llm.example.com/v1');
    expect(() => browser('http://llm.example.com/v1')).toThrow(UrlError);
    expect(() => browser('http://192.168.1.10:11434/v1')).toThrow(UrlError);
    expect(() => browser('https://169.254.169.254')).toThrow(UrlError);
    expect(() => browser('https://10.1.1.1/v1')).toThrow(UrlError);
  });
  it('knows which URLs the browser must call directly', () => {
    expect(isBrowserDirectUrl('http://localhost:8000/v1')).toBe(true);
    expect(isBrowserDirectUrl('http://127.0.0.1:8000')).toBe(true);
    expect(isBrowserDirectUrl('https://llm.example.com/v1')).toBe(false);
    expect(isBrowserDirectUrl('nonsense')).toBe(false);
  });
});

describe('host allowlist', () => {
  it('contains exactly the known cloud providers', () => {
    expect([...ALLOWED_HOSTS].sort()).toEqual([
      'api.anthropic.com', 'api.deepseek.com', 'api.groq.com', 'api.mistral.ai', 'api.openai.com', 'api.x.ai',
      'generativelanguage.googleapis.com', 'openrouter.ai',
    ]);
  });
});
