import path from 'node:path'
import { DEFAULT_SERIAL, type Forward } from '../../shared/types'
import { blankHost, type PortableHost } from './portable'

/** Hosts read from another program's file, and what could not come along. */
export interface Foreign {
  kind: string
  hosts: PortableHost[]
  warnings: string[]
}

const MAX_HOSTS = 5000
const clip = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s)

/* ---------------- OpenSSH config ---------------- */

/** OpenSSH Host pattern match: * and ?, ! negates (a negated match excludes). */
function hostMatches(patterns: string[], alias: string): boolean {
  let hit = false
  for (const raw of patterns) {
    const neg = raw.startsWith('!')
    const pat = neg ? raw.slice(1) : raw
    const re = new RegExp(
      '^' +
        pat
          .replace(/[.+^${}()|[\]\\]/g, '\\$&')
          .replace(/\*/g, '.*')
          .replace(/\?/g, '.') +
        '$',
      'i'
    )
    if (re.test(alias)) {
      if (neg) return false
      hit = true
    }
  }
  return hit
}

const isPattern = (s: string): boolean => /[*?!]/.test(s)

/** "8080", "127.0.0.1:8080", "[::1]:8080" → 8080 */
function bindPort(s: string): number | null {
  const m = /(?:^|:)(\d{1,5})$/.exec(s)
  const n = m ? Number(m[1]) : NaN
  return n >= 1 && n <= 65535 ? n : null
}

function targetOf(s: string): { host: string; port: number } | null {
  const m = /^\[?([^\]\s]+?)\]?:(\d{1,5})$/.exec(s)
  if (!m) return null
  const port = Number(m[2])
  return port >= 1 && port <= 65535 ? { host: m[1], port } : null
}

/**
 * ~/.ssh/config → hosts. Each concrete alias collects options from every Host
 * block that matches it, first value winning (as ssh does). Match blocks and
 * Include are skipped with a warning.
 */
export function parseSshConfig(text: string, home: string, localUser: string): Foreign {
  const warnings: string[] = []
  const blocks: Array<{ patterns: string[]; opts: Array<[string, string]> }> = []
  let cur: { patterns: string[]; opts: Array<[string, string]> } | null = {
    patterns: ['*'],
    opts: []
  }
  blocks.push(cur)
  let sawMatch = false
  let sawInclude = false
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim()
    if (t === '' || t.startsWith('#')) continue
    const m = /^(\S+?)\s*(?:=\s*|\s+)(.*)$/.exec(t)
    if (!m) continue
    const k = m[1].toLowerCase()
    const v = m[2].trim().replace(/^"(.*)"$/, '$1')
    if (k === 'host') {
      cur = { patterns: v.split(/\s+/).filter(Boolean), opts: [] }
      blocks.push(cur)
    } else if (k === 'match') {
      sawMatch = true
      cur = null
    } else if (k === 'include') {
      sawInclude = true
    } else if (cur) cur.opts.push([k, v])
  }
  if (sawMatch) warnings.push('“Match” blocks were skipped')
  if (sawInclude) warnings.push('“Include” lines were not followed: import those files separately')

  const aliases: string[] = []
  for (const b of blocks.slice(1))
    for (const p of b.patterns) if (!isPattern(p) && !aliases.includes(p)) aliases.push(p)

  const expand = (p: string): string =>
    /^~[\\/]/.test(p) ? path.win32.join(home, p.slice(2)) : p.replace(/\//g, '\\')

  const hosts: PortableHost[] = []
  for (const alias of aliases.slice(0, MAX_HOSTS)) {
    const get = (key: string): string | undefined => {
      for (const b of blocks)
        if (hostMatches(b.patterns, alias)) for (const [k, v] of b.opts) if (k === key) return v
      return undefined
    }
    // Set in a block that names this host itself, not one it matches by a wildcard.
    const own = (key: string): string | undefined => {
      for (const b of blocks)
        if (b.patterns.includes(alias)) for (const [k, v] of b.opts) if (k === key) return v
      return undefined
    }
    const all = (key: string): string[] => {
      const out: string[] = []
      for (const b of blocks)
        if (hostMatches(b.patterns, alias)) for (const [k, v] of b.opts) if (k === key) out.push(v)
      return out
    }
    const port = Number(get('port') ?? 22)
    const identity = get('identityfile')
    const forwards: Forward[] = []
    for (const v of all('localforward')) {
      const [b, t] = v.split(/\s+/)
      const bp = bindPort(b ?? '')
      const tg = targetOf(t ?? '')
      if (bp && tg) forwards.push({ type: 'L', bindPort: bp, ...tg })
    }
    for (const v of all('remoteforward')) {
      const [b, t] = v.split(/\s+/)
      const bp = bindPort(b ?? '')
      const tg = targetOf(t ?? '')
      if (bp && tg) forwards.push({ type: 'R', bindPort: bp, ...tg })
    }
    for (const v of all('dynamicforward')) {
      const bp = bindPort(v)
      if (bp) forwards.push({ type: 'D', bindPort: bp, host: '', port: 0 })
    }
    const jump = get('proxyjump')
    let jumpRef: string | null = null
    if (jump && jump.toLowerCase() !== 'none') {
      const first = jump.split(',')[0].trim()
      if (aliases.includes(first)) jumpRef = first
      else warnings.push(`${alias}: jump host “${first}” is not a Host entry; set it in Edit host`)
    }
    if (get('proxycommand')) warnings.push(`${alias}: ProxyCommand is not supported`)
    hosts.push(
      blankHost(alias, {
        name: clip(alias, 100),
        host: get('hostname') ?? alias,
        port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : 22,
        username: get('user') ?? localUser,
        // A key file wins; otherwise GSSAPI set for this host itself means Kerberos (a
        // "Host *" GSSAPIAuthentication yes, as Debian ships, only allows it).
        auth: identity
          ? 'key'
          : (own('gssapiauthentication') ?? '').toLowerCase() === 'yes'
            ? 'kerberos'
            : 'password',
        keyPath: identity ? expand(identity) : null,
        jumpRef,
        forwards: forwards.slice(0, 20),
        x11: (get('forwardx11') ?? '').toLowerCase() === 'yes',
        agentForward: (get('forwardagent') ?? '').toLowerCase() === 'yes',
        // Certificates need Windows OpenSSH; the built-in client cannot offer them.
        systemSsh: get('certificatefile') !== undefined
      })
    )
  }
  return { kind: 'OpenSSH config', hosts, warnings }
}

/* ---------------- PuTTY ---------------- */

type RegSessions = Map<string, Map<string, string | number>>

/** Output of `reg query HKCU\Software\SimonTatham\PuTTY\Sessions /s`. */
export function parseRegQuery(text: string): RegSessions {
  const out: RegSessions = new Map()
  let cur: Map<string, string | number> | null = null
  for (const line of text.split(/\r?\n/)) {
    const key = /\\Sessions\\(.+)$/i.exec(line.trim())
    if (/^HKEY_/i.test(line.trim())) {
      cur = key ? new Map() : null
      if (key && cur) out.set(key[1], cur)
      continue
    }
    const v = /^\s+(\S+)\s+(REG_SZ|REG_DWORD|REG_EXPAND_SZ)\s*(.*)$/.exec(line)
    if (v && cur) cur.set(v[1], v[2] === 'REG_DWORD' ? Number(v[3]) : v[3])
  }
  return out
}

/** A .reg file exported from regedit (UTF-16 or UTF-8 text). */
export function parseRegFile(text: string): RegSessions {
  const out: RegSessions = new Map()
  let cur: Map<string, string | number> | null = null
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim()
    const sec = /^\[(.+)\]$/.exec(t)
    if (sec) {
      const key = /\\Sessions\\(.+)$/i.exec(sec[1])
      cur = key ? new Map() : null
      if (key && cur) out.set(key[1], cur)
      continue
    }
    const v = /^"([^"]+)"=(?:"((?:[^"\\]|\\.)*)"|dword:([0-9a-f]{8}))$/i.exec(t)
    if (v && cur)
      cur.set(v[1], v[3] !== undefined ? parseInt(v[3], 16) : v[2].replace(/\\(.)/g, '$1'))
  }
  return out
}

/** PuTTY sessions → hosts. Names are %-encoded in the registry. */
export function puttyHosts(sessions: RegSessions): Foreign {
  const warnings: string[] = []
  const hosts: PortableHost[] = []
  let n = 0
  for (const [rawName, v] of sessions) {
    if (hosts.length >= MAX_HOSTS) break
    let name: string
    try {
      name = decodeURIComponent(rawName)
    } catch {
      name = rawName
    }
    if (name === 'Default Settings') continue
    const s = (k: string): string => (typeof v.get(k) === 'string' ? (v.get(k) as string) : '')
    const num = (k: string): number => (typeof v.get(k) === 'number' ? (v.get(k) as number) : 0)
    const proto = s('Protocol') || 'ssh'
    let host = s('HostName')
    let user = s('UserName')
    const at = host.lastIndexOf('@')
    if (at > 0) {
      user ||= host.slice(0, at)
      host = host.slice(at + 1)
    }
    const ref = `putty-${++n}`
    if (proto === 'serial') {
      const line = s('SerialLine').toUpperCase()
      if (!/^COM\d{1,3}$/.test(line)) {
        warnings.push(`${name}: serial line “${line}” skipped`)
        continue
      }
      hosts.push(
        blankHost(ref, {
          protocol: 'serial',
          name: clip(name, 100),
          host: line,
          port: 0,
          auth: 'interactive',
          serial: { ...DEFAULT_SERIAL, baudRate: num('SerialSpeed') || DEFAULT_SERIAL.baudRate }
        })
      )
      continue
    }
    if (proto !== 'ssh' && proto !== 'telnet') {
      warnings.push(`${name}: ${proto} sessions are not supported`)
      continue
    }
    if (!host) continue
    const key = s('PublicKeyFile')
    hosts.push(
      blankHost(ref, {
        protocol: proto,
        name: clip(name, 100),
        host,
        port: num('PortNumber') || (proto === 'ssh' ? 22 : 23),
        username: user,
        auth: proto === 'telnet' ? 'interactive' : key ? 'key' : 'password',
        keyPath: proto === 'ssh' && key ? key : null,
        x11: proto === 'ssh' && num('X11Forward') === 1,
        agentForward: proto === 'ssh' && num('AgentFwd') === 1
      })
    )
  }
  return { kind: 'PuTTY', hosts, warnings }
}

/* ---------------- MobaXterm ---------------- */

/**
 * MobaXterm.ini or .mxtsessions: [Bookmarks…] sections, SubRep = folder,
 * each other line `name=#icon#type%host%port%user%…`. SSH (0), Telnet (1)
 * and RDP (4) come along; key files and passwords do not.
 */
export function parseMobaXterm(text: string): Foreign {
  const warnings: string[] = []
  const hosts: PortableHost[] = []
  let inBookmarks = false
  let group: string | null = null
  let n = 0
  const skipped = new Set<string>()
  for (const line of text.split(/\r?\n/)) {
    const t = line.trim()
    const sec = /^\[(.+)\]$/.exec(t)
    if (sec) {
      inBookmarks = /^Bookmarks(_\d+)?$/i.test(sec[1])
      group = null
      continue
    }
    if (!inBookmarks) continue
    const eq = t.indexOf('=')
    if (eq < 1) continue
    const k = t.slice(0, eq).trim()
    const v = t.slice(eq + 1).trim()
    if (k === 'SubRep') {
      group = v ? clip(v.replace(/\\/g, ' / '), 100) : null
      continue
    }
    if (k === 'ImgNum') continue
    const m = /^#\d+#(\d+)%(.*)$/.exec(v)
    if (!m || hosts.length >= MAX_HOSTS) continue
    const type = Number(m[1])
    const f = m[2].split('%')
    const host = f[0] ?? ''
    const port = Number(f[1])
    const user = f[2] ?? ''
    const ref = `moba-${++n}`
    const common = { name: clip(k, 100), host, group, username: user }
    if (!host || /\s/.test(host)) continue
    if (type === 0) {
      hosts.push(
        blankHost(ref, {
          ...common,
          port: port >= 1 && port <= 65535 ? port : 22,
          auth: 'password'
        })
      )
    } else if (type === 1) {
      hosts.push(
        blankHost(ref, {
          ...common,
          protocol: 'telnet',
          username: '',
          port: port >= 1 && port <= 65535 ? port : 23,
          auth: 'interactive'
        })
      )
    } else if (type === 4) {
      hosts.push(
        blankHost(ref, {
          ...common,
          protocol: 'rdp',
          port: port >= 1 && port <= 65535 ? port : 3389,
          auth: 'interactive'
        })
      )
    } else skipped.add(k)
  }
  if (skipped.size) warnings.push(`${skipped.size} session(s) of other types (VNC, FTP, …) skipped`)
  if (hosts.length)
    warnings.push('MobaXterm does not export passwords or key files: set them in Edit host')
  return { kind: 'MobaXterm', hosts, warnings }
}

/* ---------------- CSV ---------------- */

export function csvRows(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let q = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (q) {
      if (c === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (c === '"') q = false
      else cell += c
    } else if (c === '"') q = true
    else if (c === ',' || c === ';') {
      row.push(cell)
      cell = ''
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      if (row.some((x) => x.trim() !== '')) rows.push(row)
      row = []
      cell = ''
    } else cell += c
  }
  row.push(cell)
  if (row.some((x) => x.trim() !== '')) rows.push(row)
  return rows
}

/**
 * Spreadsheet of servers. A header row names the columns: name, host
 * (hostname, address, ip), port, user (username), group (folder), protocol.
 */
export function parseCsv(text: string): Foreign {
  const warnings: string[] = []
  const rows = csvRows(text.replace(/^\ufeff/, ''))
  const head = (rows.shift() ?? []).map((h) => h.trim().toLowerCase())
  const col = (...names: string[]): number => head.findIndex((h) => names.includes(h))
  const ci = {
    name: col('name', 'label', 'title'),
    host: col('host', 'hostname', 'address', 'ip', 'server'),
    port: col('port'),
    user: col('user', 'username', 'login'),
    group: col('group', 'folder'),
    proto: col('protocol', 'type')
  }
  if (ci.host < 0)
    return { kind: 'CSV', hosts: [], warnings: ['No “host” column in the first row'] }
  const hosts: PortableHost[] = []
  rows.slice(0, MAX_HOSTS).forEach((r, i) => {
    const get = (c: number): string => (c >= 0 ? (r[c] ?? '').trim() : '')
    const host = get(ci.host)
    if (!host || /\s/.test(host)) return
    const p = get(ci.proto).toLowerCase() || 'ssh'
    if (p !== 'ssh' && p !== 'telnet' && p !== 'rdp') {
      warnings.push(`Row ${i + 2}: protocol “${p}” skipped`)
      return
    }
    const def = p === 'ssh' ? 22 : p === 'telnet' ? 23 : 3389
    const port = Number(get(ci.port) || def)
    hosts.push(
      blankHost(`csv-${i + 1}`, {
        protocol: p,
        name: clip(get(ci.name) || host, 100),
        host,
        port: Number.isInteger(port) && port >= 1 && port <= 65535 ? port : def,
        username: p === 'telnet' ? '' : get(ci.user),
        group: get(ci.group) ? clip(get(ci.group), 100) : null,
        auth: p === 'ssh' ? 'password' : 'interactive'
      })
    )
  })
  return { kind: 'CSV', hosts, warnings }
}
