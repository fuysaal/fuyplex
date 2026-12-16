/**
 * Engagement scope: entries are host names (`db.example.com`), wildcards
 * (`*.example.com`), IPv4 addresses, ranges (`10.0.0.10-10.0.0.20`) or CIDR
 * blocks (`10.0.0.0/24`). Names are compared as typed: a name is not looked
 * up, so an address in scope reached through a name is reported as outside.
 */

const ipv4 = (s: string): number | null => {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s)
  if (!m) return null
  const p = m.slice(1).map(Number)
  if (p.some((x) => x > 255)) return null
  return ((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]
}

export function isScopeEntry(e: string): boolean {
  const t = e.trim()
  if (t === '' || t.length > 255 || /\s/.test(t)) return false
  const cidr = /^(.+)\/(\d{1,2})$/.exec(t)
  if (cidr) return ipv4(cidr[1]) !== null && Number(cidr[2]) <= 32
  const range = /^(.+)-(.+)$/.exec(t)
  if (range && ipv4(range[1]) !== null) return ipv4(range[2]) !== null
  return ipv4(t) !== null || /^(\*\.)?[A-Za-z0-9_.:-]+$/.test(t)
}

function matches(host: string, entry: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '')
  const e = entry.trim().toLowerCase()
  const ip = ipv4(h)
  const cidr = /^(.+)\/(\d{1,2})$/.exec(e)
  if (cidr) {
    const base = ipv4(cidr[1])
    const bits = Number(cidr[2])
    if (ip === null || base === null) return false
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0
    return (ip & mask) >>> 0 === (base & mask) >>> 0
  }
  const range = /^(.+)-(.+)$/.exec(e)
  if (range && ipv4(range[1]) !== null) {
    const a = ipv4(range[1])!
    const b = ipv4(range[2])
    return ip !== null && b !== null && ip >= Math.min(a, b) && ip <= Math.max(a, b)
  }
  if (e.startsWith('*.')) return h.endsWith(e.slice(1)) && h.length > e.length - 1
  return h === e
}

/** True when the scope is empty (no check) or `host` matches an entry. */
export const inScope = (host: string, scope: readonly string[]): boolean =>
  scope.length === 0 || scope.some((e) => matches(host, e))
