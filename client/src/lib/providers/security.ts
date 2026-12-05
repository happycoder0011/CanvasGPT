/**
 * URL validation for the proxy and the browser. The server must never be pointed at
 * private networks (SSRF); the browser may talk to localhost directly.
 */
export class UrlError extends Error {
  constructor(message: string) { super(message); this.name = 'UrlError'; }
}

const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.lan', '.home', '.home.arpa', '.corp', '.intranet', '.private'];
const BLOCKED_HOSTS = new Set(['localhost', 'metadata', 'metadata.google.internal', 'instance-data']);

function parseIPv4(host: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  return parts.every((n) => n >= 0 && n <= 255) ? parts : null;
}

export function isPrivateIPv4(p: number[]): boolean {
  const [a, b, c] = p as [number, number, number, number];
  return a === 0 || a === 10 || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 0 && c === 0)
    || (a === 192 && b === 168)
    || (a === 198 && (b === 18 || b === 19))
    || a >= 224;
}

/** Expand an IPv6 literal (without brackets) into eight 16-bit groups, or null if malformed. */
function parseIPv6(host: string): number[] | null {
  if (!host.includes(':')) return null;
  let h = host.toLowerCase();
  const zone = h.indexOf('%');
  if (zone >= 0) h = h.slice(0, zone);
  // Embedded dotted IPv4 tail.
  const tail = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(h);
  if (tail) {
    const v4 = parseIPv4(tail[1]!);
    if (!v4) return null;
    h = h.slice(0, -tail[1]!.length) + ((v4[0]! << 8) | v4[1]!).toString(16) + ':' + ((v4[2]! << 8) | v4[3]!).toString(16);
  }
  const halves = h.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - head.length - rest.length;
  if (halves.length === 1 ? head.length !== 8 : missing < 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...rest];
  if (groups.length !== 8) return null;
  const nums = groups.map((g) => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN));
  return nums.some(Number.isNaN) ? null : nums;
}

export function isPrivateIPv6(g: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = g as [number, number, number, number, number, number, number, number];
  if (g.every((x) => x === 0)) return true; // ::
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) return true; // ::1
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((g0 & 0xff00) === 0xff00) return true; // multicast
  // IPv4-mapped (::ffff:a.b.c.d) and IPv4-compatible (::a.b.c.d) addresses.
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) {
    return isPrivateIPv4([g6 >> 8, g6 & 255, g7 >> 8, g7 & 255]);
  }
  if (g0 === 0x64 && g1 === 0xff9b) return isPrivateIPv4([g6 >> 8, g6 & 255, g7 >> 8, g7 & 255]); // NAT64
  if (g0 === 0x2002) return isPrivateIPv4([g1 >> 8, g1 & 255, g2 >> 8, g2 & 255]); // 6to4
  return false;
}

/** Hostname → is it loopback/private/internal? (WHATWG URL already normalises 2130706433, 0x7f.1 etc. to dotted form.) */
export function isPrivateHost(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (!host) return true;
  const v4 = parseIPv4(host);
  if (v4) return isPrivateIPv4(v4);
  const v6 = parseIPv6(host);
  if (v6) return isPrivateIPv6(v6);
  if (host.includes(':')) return true; // malformed IPv6: refuse
  if (BLOCKED_HOSTS.has(host)) return true;
  if (BLOCKED_SUFFIXES.some((s) => host.endsWith(s))) return true;
  if (!host.includes('.')) return true; // single-label names resolve inside private networks
  if (/^[\d.]+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return true; // odd numeric forms that slipped through
  return false;
}

export function isLoopbackHost(rawHost: string): boolean {
  const host = rawHost.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  const v4 = parseIPv4(host);
  if (v4) return v4[0] === 127;
  const v6 = parseIPv6(host);
  return !!v6 && v6.slice(0, 7).every((x) => x === 0) && v6[7] === 1;
}

export interface ValidateOptions {
  /** 'server': https only, public hosts only. 'browser': https, or http to loopback. */
  mode: 'server' | 'browser';
}

/** Parse and validate a user-supplied base URL. Returns a normalised URL string without a trailing slash. */
export function validateBaseUrl(input: string | undefined | null, { mode }: ValidateOptions): string {
  const raw = (input ?? '').trim();
  if (!raw) throw new UrlError('Base URL is required');
  let u: URL;
  try { u = new URL(raw); } catch { throw new UrlError('Base URL is not a valid URL'); }
  if (u.username || u.password) throw new UrlError('Base URL must not contain credentials');
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new UrlError('Base URL must use https');
  if (u.search || u.hash) throw new UrlError('Base URL must not include a query or fragment');
  const loopback = isLoopbackHost(u.hostname);
  if (mode === 'browser') {
    if (u.protocol === 'http:' && !loopback) throw new UrlError('Use https, or http only for localhost');
    if (u.protocol === 'https:' && !loopback && isPrivateHost(u.hostname)) throw new UrlError('Private and internal addresses are not allowed');
  } else {
    if (u.protocol !== 'https:') throw new UrlError('Base URL must use https');
    if (isPrivateHost(u.hostname)) throw new UrlError('Private, loopback and internal addresses are not allowed');
  }
  return (u.origin + u.pathname).replace(/\/+$/, '');
}

/** True when a custom base URL points at this machine, so the browser (not the server) must call it. */
export function isBrowserDirectUrl(input: string | undefined | null): boolean {
  try { return isLoopbackHost(new URL((input ?? '').trim()).hostname); } catch { return false; }
}
