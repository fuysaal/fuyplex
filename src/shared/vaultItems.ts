import type { VaultKind, VaultRef } from './vault'

/** Where to list entries: KeePassXC needs its file, the others their signed-in account. */
export interface VaultListSource {
  kind: VaultKind
  database?: string
  keyFile?: string | null
}

/** One entry of a password manager as a host to add. Never holds the password. */
export interface VaultItem {
  ref: VaultRef
  title: string
  /** KeePassXC folder. */
  group: string | null
  username: string
  protocol: 'ssh' | 'rdp'
  host: string
  port: number
  /**
   * Why it cannot be added as it is: the URL is a web page, is empty or unreadable, an SSH
   * entry has no user name (or one that no host can have), or two KeePassXC entries share a path (only the first is read).
   */
  problem: 'website' | 'address' | 'username' | 'duplicate' | null
}

export type VaultItemsResult = { ok: true; items: VaultItem[] } | { ok: false; error: string }

export interface ServerAddress {
  protocol: 'ssh' | 'rdp'
  host: string
  port: number
  username: string
}

const URL_PARTS =
  /^(?:([a-z][a-z0-9+.-]*):\/\/)?(?:([^@/\s]+)@)?(\[[0-9a-f:.]+\]|[^\s:/?#[\]@]+)(?::(\d{1,5}))?([/?#].*)?$/i

/**
 * The URL field of an entry as a server: "10.0.0.5:22", "10.0.0.5 22", "web-01",
 * "ssh://ops@web-01:2222", "rdp://dc-01". Port 3389 means Remote Desktop, any other SSH.
 * 'website' for a web address; null when it is empty or not an address.
 */
export function serverAddress(url: string): ServerAddress | 'website' | null {
  const t = url.trim().replace(/[\s,;]+(\d{1,5})$/, ':$1')
  if (t === '' || t.length > 1024) return null
  // A bare IPv6 address has no port.
  if (/^[0-9a-f]*:[0-9a-f]*:[0-9a-f:.]*$/i.test(t))
    return { protocol: 'ssh', host: t, port: 22, username: '' }
  const m = URL_PARTS.exec(t)
  if (!m) return null
  const scheme = (m[1] ?? '').toLowerCase()
  const host = m[3].replace(/^\[(.*)\]$/, '$1')
  const given = m[4] === undefined ? null : Number(m[4])
  if (host.startsWith('-') || host.length > 255 || (given !== null && (given < 1 || given > 65535)))
    return null
  let protocol: 'ssh' | 'rdp'
  if (['ssh', 'sftp', 'scp'].includes(scheme)) protocol = 'ssh'
  else if (scheme === 'rdp') protocol = 'rdp'
  else {
    // Some managers put https:// before any address: the port tells a server apart.
    if (scheme !== '' && given !== 22 && given !== 3389) return 'website'
    if (scheme === '' && (m[5] ?? '/').length > 1) return 'website'
    protocol = given === 3389 ? 'rdp' : 'ssh'
  }
  return {
    protocol,
    host,
    port: given ?? (protocol === 'rdp' ? 3389 : 22),
    username: (m[2] ?? '').split(':')[0]
  }
}

/** An entry's fields as a host, with the reason when something is missing. */
export function toVaultItem(
  ref: VaultRef,
  e: { title: string; username: string; urls: string[]; group?: string | null }
): VaultItem {
  const found = e.urls.map(serverAddress)
  // Several URLs: the first that is a server.
  const at = found.find((a): a is ServerAddress => a !== null && a !== 'website')
  const username = e.username.trim() || at?.username || ''
  const protocol = at?.protocol ?? 'ssh'
  return {
    ref,
    title: e.title.trim().slice(0, 100),
    group: e.group?.trim().slice(0, 60) || null,
    username,
    protocol,
    host: at?.host ?? '',
    port: at?.port ?? 22,
    problem: !at
      ? found.includes('website')
        ? 'website'
        : 'address'
      : (protocol === 'ssh' && username === '') || /^-|\p{Cc}/u.test(username)
        ? 'username'
        : null
  }
}
