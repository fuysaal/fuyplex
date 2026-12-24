/**
 * Reads the algorithms an SSH server agreed to (and the ones it offers) and
 * points out weak or risky ones, plus a few login settings worth tightening.
 * The checks are advisory; a "weak" item is not proof of a break, but a reason
 * to tighten the server's config.
 *
 * Grade criteria (for the algorithms of this connection):
 *  - weak:   broken or trivially attackable (DSA host key, 1024-bit / SHA-1
 *            group1 key exchange, 3DES / RC4 / Blowfish / CAST, MD5 or 96-bit
 *            MACs, "none").
 *  - dated:  not broken today but deprecated (SHA-1 key exchange, ssh-rsa
 *            SHA-1 signatures, CBC ciphers, hmac-sha1, Terrapin exposure).
 *  - strong: none of the above.
 */

export interface Negotiated {
  kex: string
  hostKey: string
  /** client→server and server→client. */
  cs: { cipher: string; mac: string }
  sc: { cipher: string; mac: string }
}

/** Everything the server listed in its KEXINIT (not only what was chosen). */
export interface ServerOffer {
  kex: string[]
  hostKey: string[]
  cipher: string[]
  mac: string[]
  /** Server listed kex-strict-s-v00@openssh.com (Terrapin countermeasure). */
  strictKex: boolean
}

/** Facts about the login, known once authentication has finished. */
export interface LoginFacts {
  username: string
  /** Auth methods the server allows (from its first USERAUTH_FAILURE), or null if unknown. */
  methods: string[] | null
  /** Method that logged us in, if known. */
  usedMethod?: string
}

export type Severity = 'weak' | 'dated' | 'ok'

export interface AuditItem {
  severity: Severity
  what: string
  detail: string
}

export interface HardeningTip {
  text: string
  /** Short source label; the URL is in SOURCES. */
  source: keyof typeof SOURCES
}

export interface Audit {
  /** 'weak' if anything weak, else 'dated' if anything dated, else 'ok'. */
  grade: Severity
  items: AuditItem[]
  terrapin: boolean
  tips: HardeningTip[]
}

export const SOURCES = {
  sshd_config: 'https://man.openbsd.org/sshd_config',
  mozilla: 'https://infosec.mozilla.org/guidelines/openssh',
  'ssh-audit': 'https://www.ssh-audit.com/hardening_guides.html',
  terrapin: 'https://terrapin-attack.com'
} as const

const has = (s: string, ...parts: string[]): boolean => parts.some((p) => s.includes(p))

type Kind = 'kex' | 'hostKey' | 'cipher' | 'mac'

/** Severity and reason of one algorithm; `null` reason means fine. */
export function classify(kind: Kind, a: string): { severity: Severity; why: string } {
  const ok = { severity: 'ok' as const, why: '' }
  switch (kind) {
    case 'hostKey':
      if (a === 'ssh-dss') return { severity: 'weak', why: 'DSA, broken' }
      if (a === 'ssh-rsa') return { severity: 'dated', why: 'RSA with SHA-1 signatures' }
      return ok
    case 'kex':
      if (has(a, 'group1-sha1', 'group-exchange-sha1', 'gss-group1'))
        return { severity: 'weak', why: 'SHA-1 / 1024-bit group' }
      if (has(a, 'sha1')) return { severity: 'dated', why: 'SHA-1 based' }
      return ok
    case 'cipher':
      if (has(a, 'arcfour', '3des', 'blowfish', 'cast128', 'des-cbc') || a === 'none')
        return { severity: 'weak', why: 'weak cipher' }
      if (a.endsWith('-cbc')) return { severity: 'dated', why: 'CBC mode' }
      return ok
    case 'mac':
      if (has(a, 'md5', 'sha1-96', 'umac-64') || a === 'none')
        return { severity: 'weak', why: 'weak MAC' }
      if (a === 'hmac-sha1' || a === 'hmac-sha1-etm@openssh.com')
        return { severity: 'dated', why: 'SHA-1 MAC' }
      return ok
  }
}

const PREFER: Record<Kind, string> = {
  hostKey: 'prefer ssh-ed25519 or rsa-sha2-512',
  kex: 'prefer curve25519-sha256 or sntrup761x25519-sha512',
  cipher: 'prefer aes256-gcm or chacha20-poly1305 (with strict-kex)',
  mac: 'prefer hmac-sha2-256-etm or hmac-sha2-512-etm'
}

function item(kind: Kind, what: string, a: string): AuditItem {
  const c = classify(kind, a)
  return {
    severity: c.severity,
    what,
    detail: c.severity === 'ok' ? a : `${a}: ${c.why}; ${PREFER[kind]}`
  }
}

function macItem(dir: string, cipher: string, m: string): AuditItem {
  // AEAD ciphers (GCM, chacha20-poly1305) carry their own integrity check.
  if (!m) return { severity: 'ok', what: `MAC${dir}`, detail: `implicit (${cipher} is AEAD)` }
  return item('mac', `MAC${dir}`, m)
}

/** CVE-2023-48795: chacha20-poly1305, or a CBC cipher with an Encrypt-then-MAC MAC. */
function terrapinProne(n: Negotiated): boolean {
  const risky = (c: string, m: string): boolean =>
    c === 'chacha20-poly1305@openssh.com' || (c.endsWith('-cbc') && m.endsWith('-etm@openssh.com'))
  return risky(n.cs.cipher, n.cs.mac) || risky(n.sc.cipher, n.sc.mac)
}

const KIND_LABEL: Record<Kind, string> = {
  kex: 'KexAlgorithms',
  hostKey: 'HostKeyAlgorithms',
  cipher: 'Ciphers',
  mac: 'MACs'
}

export function auditNegotiation(n: Negotiated, offer?: ServerOffer, login?: LoginFacts): Audit {
  const same = n.cs.cipher === n.sc.cipher && n.cs.mac === n.sc.mac
  const items: AuditItem[] = [
    item('kex', 'Key exchange', n.kex),
    item('hostKey', 'Host key', n.hostKey)
  ]
  if (same) {
    items.push(item('cipher', 'Cipher', n.cs.cipher), macItem('', n.cs.cipher, n.cs.mac))
  } else {
    items.push(
      item('cipher', 'Cipher c→s', n.cs.cipher),
      item('cipher', 'Cipher s→c', n.sc.cipher),
      macItem(' c→s', n.cs.cipher, n.cs.mac),
      macItem(' s→c', n.sc.cipher, n.sc.mac)
    )
  }

  // ssh2 always offers kex-strict-c, so the server's offer decides strict mode.
  const prone = terrapinProne(n)
  const terrapin = prone && !offer?.strictKex
  if (prone)
    items.push(
      terrapin
        ? {
            severity: 'dated',
            what: 'Terrapin',
            detail: offer
              ? 'CVE-2023-48795: affected cipher and no strict-kex; update OpenSSH (9.6+)'
              : 'CVE-2023-48795: affected cipher; strict-kex unknown, update OpenSSH (9.6+)'
          }
        : { severity: 'ok', what: 'Terrapin', detail: 'strict-kex on, not affected' }
    )
  else items.push({ severity: 'ok', what: 'Terrapin', detail: 'cipher/MAC not affected' })

  const grade: Severity = items.some((i) => i.severity === 'weak')
    ? 'weak'
    : items.some((i) => i.severity === 'dated')
      ? 'dated'
      : 'ok'

  const tips: HardeningTip[] = []
  if (login?.username === 'root') {
    tips.push(
      login.usedMethod === 'password' || login.usedMethod === 'keyboard-interactive'
        ? {
            text: 'Root logs in with a password: set "PermitRootLogin no" (or prohibit-password) and use a normal user + sudo',
            source: 'sshd_config'
          }
        : {
            text: 'Logged in as root: consider "PermitRootLogin no" and a normal user + sudo',
            source: 'mozilla'
          }
    )
  }
  if (
    login?.methods &&
    login.methods.some((m) => m === 'password' || m === 'keyboard-interactive')
  ) {
    tips.push({
      text: 'Password login is allowed: once keys work, set "PasswordAuthentication no" and "KbdInteractiveAuthentication no"',
      source: 'mozilla'
    })
  }
  if (offer) {
    const lists: [Kind, string[]][] = [
      ['kex', offer.kex],
      ['hostKey', offer.hostKey],
      ['cipher', offer.cipher],
      ['mac', offer.mac]
    ]
    for (const [kind, list] of lists) {
      const bad = list.filter((a) => classify(kind, a).severity !== 'ok')
      if (bad.length)
        tips.push({
          text: `Server still offers ${bad.join(', ')}: remove them from ${KIND_LABEL[kind]}`,
          source: 'ssh-audit'
        })
    }
    if (!offer.strictKex)
      tips.push({
        text: 'No strict-kex (Terrapin countermeasure): update OpenSSH to 9.6 or later',
        source: 'terrapin'
      })
  }
  return { grade, items, terrapin, tips }
}

const MARK: Record<Severity, string> = {
  ok: '\x1b[32m✓\x1b[0m',
  dated: '\x1b[33m!\x1b[0m',
  weak: '\x1b[31m✗\x1b[0m'
}

/** One line for a terminal that starts clean: only what is weak; '' = nothing is. */
export function auditWarning(a: Audit): string {
  if (a.grade !== 'weak') return ''
  const weak = a.items.filter((i) => i.severity === 'weak').map((i) => `${i.what}: ${i.detail}`)
  return `\x1b[31m[fuyplex] SSH security: weak\x1b[0m\x1b[2m · ${weak.join(' · ')}\x1b[0m\r\n`
}

/** Report for a terminal, with SGR colours: grade, every check, criteria, tips. */
export function auditBanner(a: Audit): string {
  const head =
    a.grade === 'ok'
      ? '\x1b[32m[fuyplex] SSH security: strong\x1b[0m'
      : a.grade === 'dated'
        ? '\x1b[33m[fuyplex] SSH security: dated\x1b[0m'
        : '\x1b[31m[fuyplex] SSH security: weak\x1b[0m'
  const width = Math.max(...a.items.map((i) => i.what.length))
  const lines = a.items.map((i) => `  ${MARK[i.severity]} ${i.what.padEnd(width)}  ${i.detail}`)
  const dim = (s: string): string => `\x1b[2m${s}\x1b[0m`
  lines.push(
    dim(
      '  strong = no weak/dated item · dated = SHA-1, CBC, ssh-rsa, Terrapin · weak = DSA, group1, 3DES/RC4, MD5'
    )
  )
  if (a.tips.length) {
    lines.push(`\x1b[36m[fuyplex] Hardening tips (${a.tips.length}):\x1b[0m`)
    for (const t of a.tips) lines.push(`  - ${t.text} ${dim(`[${t.source}]`)}`)
    const used = [...new Set(a.tips.map((t) => t.source))]
    lines.push(dim(`  Sources: ${used.map((s) => SOURCES[s]).join(' · ')}`))
  }
  return [head, ...lines].join('\r\n') + '\r\n'
}

/**
 * Collects the server's algorithm lists from ssh2's `debug` lines, e.g.
 * "Handshake: (remote) KEX method: curve25519-sha256,…". Only the first
 * handshake counts; later re-keys are ignored.
 */
export function offerCollector(): { feed(line: string): void; offer(): ServerOffer | undefined } {
  const lists: Partial<Record<'kex' | 'hostKey' | 'cs' | 'sc' | 'csMac' | 'scMac', string[]>> = {}
  let done = false
  const KEYS: [string, keyof typeof lists][] = [
    ['Handshake: (remote) KEX method: ', 'kex'],
    ['Handshake: (remote) Host key format: ', 'hostKey'],
    ['Handshake: (remote) C->S cipher: ', 'cs'],
    ['Handshake: (remote) S->C cipher: ', 'sc'],
    ['Handshake: (remote) C->S MAC: ', 'csMac'],
    ['Handshake: (remote) S->C MAC: ', 'scMac']
  ]
  return {
    feed(line) {
      if (done) return
      if (line === 'Handshake completed') {
        done = true
        return
      }
      for (const [prefix, key] of KEYS)
        if (line.startsWith(prefix) && !lists[key])
          lists[key] = line.slice(prefix.length).split(',').filter(Boolean)
    },
    offer() {
      if (!lists.kex || !lists.hostKey || !lists.cs) return undefined
      const uniq = (...xs: (string[] | undefined)[]): string[] => [
        ...new Set(xs.flatMap((x) => x ?? []))
      ]
      return {
        kex: lists.kex.filter((k) => !k.startsWith('kex-strict-') && !k.startsWith('ext-info-')),
        hostKey: lists.hostKey,
        cipher: uniq(lists.cs, lists.sc),
        mac: uniq(lists.csMac, lists.scMac),
        strictKex: lists.kex.includes('kex-strict-s-v00@openssh.com')
      }
    }
  }
}
