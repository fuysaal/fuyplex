/**
 * More programs' host lists, in and out: mRemoteNG, WinSCP, FileZilla, Remote Desktop
 * files, Ansible inventories and Windows Terminal. Readers never take passwords (those
 * files keep them weakly encrypted or not at all); writers never write any.
 */
import crypto from 'node:crypto'
import path from 'node:path'
import type { Foreign } from './foreign'
import { blankHost, safeForExport, type PortableHost } from './portable'

const MAX_HOSTS = 5000
const clip = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s)
const okHost = (h: string): boolean =>
  h !== '' && h.length <= 255 && !h.startsWith('-') && !/[\s"'`;|&<>\p{Cc}]/u.test(h)
const okUser = (u: string): string =>
  u.length <= 100 && !u.startsWith('-') && !/[\s"'`;|&<>\p{Cc}]/u.test(u) ? u : ''
const portOr = (v: string | undefined, def: number): number => {
  const n = Number(v)
  return Number.isInteger(n) && n >= 1 && n <= 65535 ? n : def
}
const group = (g: string): string | null => {
  const t = g.trim().replace(/\s*[\\/]\s*/g, '/')
  return t === '' ? null : clip(t, 100)
}

/* ---------------- tiny XML reading ---------------- */

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
function unxml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_m, e: string) => {
    if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? ''
    const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))
    return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ''
  })
}
function attrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const m of tag.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
    out[m[1]] = unxml(m[2] ?? m[3] ?? '')
  return out
}

/* ---------------- mRemoteNG (confCons.xml) ---------------- */

const MRNG_PROTOCOLS: Record<string, { protocol: 'ssh' | 'telnet' | 'rdp'; port: number }> = {
  SSH1: { protocol: 'ssh', port: 22 },
  SSH2: { protocol: 'ssh', port: 22 },
  Telnet: { protocol: 'telnet', port: 23 },
  RDP: { protocol: 'rdp', port: 3389 }
}

/** mRemoteNG's connection file: folders become groups; VNC, HTTP and others are skipped. */
export function parseMremoteng(xml: string): Foreign {
  const warnings: string[] = []
  const hosts: PortableHost[] = []
  const root = /<(?:mrng:)?Connections\b[^>]*>/i.exec(xml)
  if (root && /FullFileEncryption\s*=\s*"true"/i.test(root[0])) {
    return {
      kind: 'mRemoteNG',
      hosts: [],
      warnings: [
        'This file is fully encrypted: in mRemoteNG turn off “Encrypt complete connection file” (Options > Security) and save it again.'
      ]
    }
  }
  const folders: string[] = []
  let skipped = 0
  let n = 0
  for (const m of xml.matchAll(/<(\/?)Node\b([^>]*?)(\/?)>/g)) {
    if (m[1] === '/') {
      folders.pop()
      continue
    }
    const a = attrs(m[2])
    const selfClosing = m[3] === '/'
    if (a.Type === 'Container') {
      if (!selfClosing) folders.push(a.Name ?? '')
      continue
    }
    if (!selfClosing) folders.push('') // a connection with children: keep the nesting even
    if (hosts.length >= MAX_HOSTS) continue
    const p = MRNG_PROTOCOLS[a.Protocol ?? '']
    const host = (a.Hostname ?? '').trim()
    if (!p || !okHost(host)) {
      skipped++
      continue
    }
    const dom = (a.Domain ?? '').trim()
    const user = okUser((a.Username ?? '').trim())
    hosts.push(
      blankHost(`mrng-${++n}`, {
        protocol: p.protocol,
        name: clip((a.Name ?? '').trim() || host, 100),
        host,
        port: portOr(a.Port, p.port),
        username:
          p.protocol === 'telnet'
            ? ''
            : p.protocol === 'rdp' && dom && user && okUser(`${dom}\\${user}`)
              ? `${dom}\\${user}`
              : user,
        group: group(folders.filter(Boolean).join('/')),
        auth: p.protocol === 'ssh' ? 'password' : 'interactive'
      })
    )
  }
  if (skipped) warnings.push(`${skipped} connection(s) with another protocol (VNC, HTTP…) skipped`)
  if (/\bPassword="[^"]+"/.test(xml)) warnings.push('Saved passwords are not imported')
  return { kind: 'mRemoteNG', hosts, warnings }
}

/* ---------------- FileZilla (sitemanager.xml) ---------------- */

/** FileZilla's Site Manager: SFTP sites become SSH hosts (SFTP works on them); FTP is skipped. */
export function parseFileZilla(xml: string): Foreign {
  const hosts: PortableHost[] = []
  const folders: string[] = []
  let ftp = 0
  let n = 0
  const re = /<Folder\b[^>]*>([^<]*)|<\/Folder>|<Server\b[^>]*>([\s\S]*?)<\/Server>/g
  for (const m of xml.matchAll(re)) {
    if (m[0].startsWith('</')) {
      folders.pop()
      continue
    }
    if (m[0].startsWith('<Folder')) {
      folders.push(unxml((m[1] ?? '').trim()))
      continue
    }
    const body = m[2] ?? ''
    const field = (t: string): string =>
      unxml((new RegExp(`<${t}\\b[^>]*>([^<]*)</${t}>`).exec(body)?.[1] ?? '').trim())
    if (field('Protocol') !== '1') {
      ftp++
      continue
    }
    const host = field('Host')
    if (!okHost(host) || hosts.length >= MAX_HOSTS) continue
    // The site's name is the last text inside <Server>, outside any child element.
    const name = unxml(body.replace(/<(\w+)\b[^>]*>[\s\S]*?<\/\1>|<[^>]+\/>/g, '').trim())
    hosts.push(
      blankHost(`fz-${++n}`, {
        name: clip(field('Name') || name || host, 100),
        host,
        port: portOr(field('Port'), 22),
        username: okUser(field('User')),
        group: group(folders.filter(Boolean).join('/'))
      })
    )
  }
  const warnings = ftp ? [`${ftp} FTP / FTPS site(s) skipped: Fuyplex speaks SFTP only`] : []
  if (/<Pass\b/.test(xml)) warnings.push('Saved passwords are not imported')
  return { kind: 'FileZilla', hosts, warnings }
}

/* ---------------- WinSCP (WinSCP.ini) ---------------- */

const decodeWinScp = (s: string): string => {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** WinSCP's portable settings file: [Sessions\Folder/Site] sections; FTP and WebDAV skipped. */
export function parseWinScpIni(text: string): Foreign {
  const hosts: PortableHost[] = []
  const sessions = new Map<string, Record<string, string>>()
  let cur: Record<string, string> | null = null
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    const sec = /^\[Sessions\\(.+)\]$/i.exec(line)
    if (sec) {
      cur = {}
      sessions.set(decodeWinScp(sec[1]), cur)
      continue
    }
    if (line.startsWith('[')) cur = null
    else if (cur) {
      const eq = line.indexOf('=')
      if (eq > 0) cur[line.slice(0, eq).trim()] = decodeWinScp(line.slice(eq + 1).trim())
    }
  }
  let other = 0
  let n = 0
  for (const [full, s] of sessions) {
    if (full === 'Default Settings') continue
    // FSProtocol: 0 SCP, 1 SFTP with SCP fallback, 2 SFTP (default), 5 FTP, 6 WebDAV, 7 S3.
    const fs = s.FSProtocol ?? '2'
    if (!['0', '1', '2'].includes(fs)) {
      other++
      continue
    }
    const host = (s.HostName ?? '').trim()
    if (!okHost(host) || hosts.length >= MAX_HOSTS) continue
    const slash = full.lastIndexOf('/')
    const key = (s.PublicKeyFile ?? '').trim()
    hosts.push(
      blankHost(`winscp-${++n}`, {
        name: clip(slash >= 0 ? full.slice(slash + 1) : full, 100),
        host,
        port: portOr(s.PortNumber, 22),
        username: okUser((s.UserName ?? '').trim()),
        group: slash >= 0 ? group(full.slice(0, slash)) : null,
        // WinSCP keys are PuTTY .ppk files; OpenSSH keys work as they are.
        ...(key && !/\.ppk$/i.test(key) && path.win32.isAbsolute(key)
          ? { auth: 'key' as const, keyPath: key }
          : {})
      })
    )
  }
  const warnings = other ? [`${other} FTP / WebDAV / S3 site(s) skipped`] : []
  if (/\.ppk\b/i.test(text))
    warnings.push('PuTTY .ppk keys are not used: convert them with PuTTYgen (Export OpenSSH key)')
  return { kind: 'WinSCP', hosts, warnings }
}

/* ---------------- Remote Desktop (.rdp) ---------------- */

/** One .rdp file: “full address:s:host:port”, “username:s:DOMAIN\user”. */
export function parseRdpFile(text: string, fileName: string): Foreign {
  const field = (k: string): string =>
    (new RegExp(`^${k}:s:(.*)$`, 'mi').exec(text)?.[1] ?? '').trim()
  const addr = field('full address')
  const m = /^\[?([^\]\s]+?)\]?(?::(\d{1,5}))?$/.exec(addr)
  if (!m || !okHost(m[1]))
    return { kind: 'Remote Desktop file', hosts: [], warnings: ['No “full address” in the file'] }
  // .rdp files are a Windows artefact; the name may carry a Windows path even
  // when we import on Linux/macOS, so split on both separators, not path.basename.
  const base = fileName.split(/[\\/]/).pop() ?? fileName
  const name = base.replace(/\.rdp$/i, '') || m[1]
  return {
    kind: 'Remote Desktop file',
    hosts: [
      blankHost('rdp-1', {
        protocol: 'rdp',
        name: clip(name, 100),
        host: m[1],
        port: portOr(m[2], 3389),
        username: okUser(field('username')),
        auth: 'interactive'
      })
    ],
    warnings: field('gatewayhostname') ? ['The Remote Desktop gateway is not imported'] : []
  }
}

/* ---------------- Ansible inventory (INI) ---------------- */

/** Does this look like an Ansible INI inventory rather than an OpenSSH config? */
export function looksLikeAnsible(text: string): boolean {
  return (
    /^\s*\[[\w.-]+(:(vars|children))?\]\s*$/m.test(text) && !/^\s*(Host|Match)\s+\S/im.test(text)
  )
}

/** Ansible INI inventory: [group] sections of “alias ansible_host=… ansible_user=…”. */
export function parseAnsibleIni(text: string): Foreign {
  const warnings: string[] = []
  const hosts: PortableHost[] = []
  const seen = new Set<string>()
  let grp: string | null = null
  let skipSection = false
  let ranges = 0
  let n = 0
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s[#;].*$/, '').trim()
    if (line === '' || line.startsWith('#') || line.startsWith(';')) continue
    const sec = /^\[([^\]]+)\]$/.exec(line)
    if (sec) {
      skipSection = sec[1].includes(':')
      grp = sec[1] === 'all' || sec[1] === 'ungrouped' ? null : sec[1]
      continue
    }
    if (skipSection) continue
    const [alias, ...rest] = line.split(/\s+/)
    if (/\[[^\]]*:[^\]]*\]/.test(alias)) {
      ranges++
      continue
    }
    const vars: Record<string, string> = {}
    for (const kv of rest) {
      const eq = kv.indexOf('=')
      if (eq > 0) vars[kv.slice(0, eq)] = kv.slice(eq + 1).replace(/^(['"])(.*)\1$/, '$2')
    }
    if (vars.ansible_connection && !/^(ssh|paramiko|smart)$/.test(vars.ansible_connection)) continue
    const host = vars.ansible_host ?? vars.ansible_ssh_host ?? alias
    if (seen.has(alias) || !okHost(host) || hosts.length >= MAX_HOSTS) continue
    seen.add(alias)
    const key = vars.ansible_ssh_private_key_file ?? vars.ansible_private_key_file ?? ''
    hosts.push(
      blankHost(`ansible-${++n}`, {
        name: clip(alias, 100),
        host,
        port: portOr(vars.ansible_port ?? vars.ansible_ssh_port, 22),
        username: okUser(vars.ansible_user ?? vars.ansible_ssh_user ?? ''),
        group: grp ? group(grp) : null,
        ...(key && (path.win32.isAbsolute(key) || key.startsWith('~/'))
          ? { auth: 'key' as const, keyPath: key }
          : {})
      })
    )
  }
  if (ranges) warnings.push(`${ranges} host range(s) like web[01:20] skipped`)
  return { kind: 'Ansible inventory', hosts, warnings }
}

/* ---------------- Windows Terminal (settings.json) ---------------- */

/** JSON with // and /* comments and trailing commas, as Windows Terminal writes it. */
export function parseJsonc(text: string): unknown {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      const start = i
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++
      out += text.slice(start, i + 1)
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2)
      if (i < 0) break
      i++
    } else out += c
  }
  return JSON.parse(out.replace(/,(\s*[}\]])/g, '$1'))
}

/** “ssh -p 2222 -l bob host”, “ssh.exe bob@host”: the parts Fuyplex keeps. */
export function sshCommandLine(
  cmd: string
): { host: string; port: number; username: string; keyPath: string | null } | null {
  const words = cmd.match(/"[^"]*"|\S+/g)?.map((w) => w.replace(/^"(.*)"$/, '$1')) ?? []
  const at = words.findIndex((w) => /(^|[\\/])ssh(\.exe)?$/i.test(w))
  if (at < 0) return null
  let port = 22
  let user = ''
  let key: string | null = null
  let target = ''
  for (let i = at + 1; i < words.length; i++) {
    const w = words[i]
    if (w === '-p') port = portOr(words[++i], 22)
    else if (w === '-l') user = words[++i] ?? ''
    else if (w === '-i') key = words[++i] ?? null
    else if (/^-[46AaCfGgKkMNnqsTtVvXxYy]+$/.test(w)) continue
    else if (/^-p\d+$/.test(w)) port = portOr(w.slice(2), 22)
    else if (/^-l./.test(w)) user = w.slice(2)
    else if (/^-i./.test(w)) key = w.slice(2)
    // -oName=value, -Fconfig: the value is attached
    else if (/^-[A-Za-z]./.test(w)) continue
    else if (w.startsWith('-'))
      i++ // an option with a value Fuyplex does not keep
    else {
      target = w
      break
    }
  }
  const m = /^(?:([^@]+)@)?(.+)$/.exec(target.replace(/^ssh:\/\//, ''))
  if (!m) return null
  let host = m[2]
  const pm = /^(.+):(\d{1,5})$/.exec(host)
  if (pm && target.startsWith('ssh://')) {
    host = pm[1]
    port = portOr(pm[2], port)
  }
  if (!okHost(host)) return null
  return { host, port, username: okUser(m[1] ?? user), keyPath: key }
}

/** Windows Terminal profiles that start ssh become SSH hosts. */
export function parseWindowsTerminal(json: unknown): Foreign {
  const p = (json as { profiles?: unknown })?.profiles
  const list: unknown[] = Array.isArray(p)
    ? p
    : Array.isArray((p as { list?: unknown })?.list)
      ? (p as { list: unknown[] }).list
      : []
  const hosts: PortableHost[] = []
  let n = 0
  for (const e of list) {
    const r = e as { name?: unknown; commandline?: unknown }
    if (typeof r.commandline !== 'string' || hosts.length >= MAX_HOSTS) continue
    const ssh = sshCommandLine(r.commandline)
    if (!ssh) continue
    hosts.push(
      blankHost(`wt-${++n}`, {
        name: clip(typeof r.name === 'string' && r.name.trim() ? r.name.trim() : ssh.host, 100),
        host: ssh.host,
        port: ssh.port,
        username: ssh.username,
        ...(ssh.keyPath ? { auth: 'key' as const, keyPath: ssh.keyPath } : {})
      })
    )
  }
  return {
    kind: 'Windows Terminal',
    hosts,
    warnings: hosts.length ? [] : ['No profile in this file starts ssh']
  }
}

/** Is this parsed JSON a Windows Terminal settings file or fragment? */
export const isWindowsTerminal = (j: unknown): boolean =>
  typeof j === 'object' &&
  j !== null &&
  'profiles' in j &&
  !('format' in j && (j as { format?: unknown }).format === 'fuyplex-backup')

/* ================= writers ================= */

/** PuTTY's session-name escaping: space, \\ * ? %, controls and non-ASCII as %XX. */
const puttyName = (s: string): string =>
  [...s]
    .map((c, i) => {
      const code = c.codePointAt(0)!
      if (code > 0x7e) return encodeURIComponent(c)
      return code < 0x20 || ' \\*?%'.includes(c) || (i === 0 && c === '.')
        ? `%${code.toString(16).toUpperCase().padStart(2, '0')}`
        : c
    })
    .join('')

const regStr = (s: string): string => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
const dword = (n: number): string => `dword:${n.toString(16).padStart(8, '0')}`

/**
 * PuTTY sessions as a .reg file (double-click to import). SSH, Telnet and serial;
 * Remote Desktop hosts are left out. Keys: PuTTY wants .ppk, so key paths are not set.
 */
export function toPuttyReg(hosts: PortableHost[]): { text: string; skipped: number } {
  const lines = ['Windows Registry Editor Version 5.00', '']
  const used = new Set<string>()
  let skipped = 0
  for (const h of hosts) {
    if (h.protocol === 'rdp' || !safeForExport(h)) {
      skipped++
      continue
    }
    let name = (h.group ? `${h.group}/` : '') + h.name
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${h.name} (${i})`
    used.add(name.toLowerCase())
    lines.push(`[HKEY_CURRENT_USER\\Software\\SimonTatham\\PuTTY\\Sessions\\${puttyName(name)}]`)
    if (h.protocol === 'serial' && h.serial) {
      lines.push('"Protocol"="serial"')
      lines.push(`"SerialLine"="${regStr(h.host)}"`)
      lines.push(`"SerialSpeed"=${dword(h.serial.baudRate)}`)
      lines.push(`"SerialDataBits"=${dword(h.serial.dataBits)}`)
    } else {
      lines.push(`"HostName"="${regStr(h.host)}"`)
      lines.push(`"PortNumber"=${dword(h.port)}`)
      lines.push(`"Protocol"="${h.protocol === 'telnet' ? 'telnet' : 'ssh'}"`)
      if (h.username) lines.push(`"UserName"="${regStr(h.username)}"`)
      if (h.protocol === 'ssh' && h.x11) lines.push(`"X11Forward"=${dword(1)}`)
    }
    lines.push('')
  }
  return { text: lines.join('\r\n'), skipped }
}

const ansibleName = (s: string): string =>
  s.replace(/[^\w.-]+/g, '_').replace(/^_+|_+$/g, '') || 'host'

/** SSH hosts as an Ansible INI inventory, one section per Fuyplex group. */
export function toAnsibleIni(hosts: PortableHost[], now: Date): string {
  const byGroup = new Map<string, string[]>()
  const used = new Set<string>()
  for (const h of hosts) {
    if (h.protocol !== 'ssh' || !safeForExport(h)) continue
    let alias = ansibleName(h.name)
    for (let i = 2; used.has(alias); i++) alias = `${ansibleName(h.name)}_${i}`
    used.add(alias)
    const parts = [alias]
    if (h.host !== alias) parts.push(`ansible_host=${h.host}`)
    if (h.port !== 22) parts.push(`ansible_port=${h.port}`)
    if (h.username) parts.push(`ansible_user=${h.username}`)
    if (h.auth === 'key' && h.keyPath && !/\s/.test(h.keyPath))
      parts.push(`ansible_ssh_private_key_file=${h.keyPath.replace(/\\/g, '/')}`)
    const g = h.group ? ansibleName(h.group.toLowerCase()) : 'ungrouped'
    byGroup.set(g, [...(byGroup.get(g) ?? []), parts.join(' ')])
  }
  const out = [`# Ansible inventory written by Fuyplex on ${now.toISOString().slice(0, 10)}`, '']
  const names = [...byGroup.keys()].sort((a, b) =>
    a === 'ungrouped' ? -1 : b === 'ungrouped' ? 1 : a.localeCompare(b)
  )
  for (const g of names) out.push(`[${g}]`, ...byGroup.get(g)!, '')
  return out.join('\n')
}

/** A stable GUID for a host, so exporting again updates the same profile. */
function guidFor(h: PortableHost): string {
  const b = crypto.createHash('sha256').update(`fuyplex:${h.name}:${h.host}:${h.port}`).digest()
  b[6] = (b[6] & 0x0f) | 0x50
  b[8] = (b[8] & 0x3f) | 0x80
  const x = b.subarray(0, 16).toString('hex')
  return `{${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20)}}`
}

const quoteArg = (s: string): string => (/[\s"]/.test(s) ? `"${s.replace(/"/g, '')}"` : s)

/**
 * SSH hosts as a Windows Terminal fragment: saved in
 * %LOCALAPPDATA%\Microsoft\Windows Terminal\Fragments\Fuyplex, each host shows up as a
 * profile that runs Windows OpenSSH.
 */
export function toWindowsTerminal(hosts: PortableHost[]): string {
  const profiles = hosts
    .filter((h) => h.protocol === 'ssh' && safeForExport(h))
    .map((h) => {
      const args = ['ssh.exe']
      if (h.port !== 22) args.push('-p', String(h.port))
      if (h.auth === 'key' && h.keyPath) args.push('-i', quoteArg(h.keyPath))
      args.push(h.username ? `${h.username}@${h.host}` : h.host)
      return {
        guid: guidFor(h),
        name: h.group ? `${h.group} / ${h.name}` : h.name,
        commandline: args.join(' ')
      }
    })
  return JSON.stringify({ profiles }, null, 2) + '\n'
}
