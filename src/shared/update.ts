/** Local-file updates: the user picks a newer Fuyplex installer; nothing is downloaded. */

export interface UpdateCandidate {
  /** Opaque id the main process maps to the staged file; the renderer never sends a path back. */
  token: string
  fileName: string
  /** Folder the installer was found in, for display. */
  folder: string
  version: string
  current: string
  /** -1 older, 0 same, 1 newer than the running version. */
  order: -1 | 0 | 1
  size: number
  sha256: string
  /** Windows Authenticode result: Valid, NotSigned, HashMismatch, ... */
  signature: string
  signer: string | null
  /** True when the running Fuyplex is signed and the installer is signed by someone else. */
  signerChanged: boolean
  /** Checksum published next to the installer (latest.yml or .sha256), if any. */
  checksum: { source: string; ok: boolean } | null
  /** Problems that block installing; empty when it can be installed. */
  blockers: string[]
}

const VERSION = /^(\d{1,4})\.(\d{1,4})\.(\d{1,4})(?:-([0-9A-Za-z.-]{1,40}))?$/

export function parseVersion(v: string): [number, number, number, string] | null {
  const m = VERSION.exec(v.trim())
  return m ? [Number(m[1]), Number(m[2]), Number(m[3]), m[4] ?? ''] : null
}

/** Semver order without build metadata: a pre-release sorts before its release. */
export function compareVersions(a: string, b: string): -1 | 0 | 1 {
  const x = parseVersion(a)
  const y = parseVersion(b)
  if (!x || !y) throw new Error('BAD_VERSION')
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1
  if (x[3] === y[3]) return 0
  if (!x[3]) return 1
  if (!y[3]) return -1
  return x[3] < y[3] ? -1 : 1
}

/** Version from an electron-builder installer name: Fuyplex-1.2.3-setup.exe. */
export function versionFromFileName(name: string): string | null {
  const m = /^fuyplex-(\d{1,4}\.\d{1,4}\.\d{1,4}(?:-[0-9A-Za-z.-]{1,40})?)-setup\.exe$/i.exec(name)
  return m ? m[1] : null
}

/**
 * sha512 (base64) that electron-builder's latest.yml lists for `fileName`, or null.
 * Only the tiny subset of YAML that electron-builder writes is understood.
 */
export function sha512FromLatestYml(yml: string, fileName: string): string | null {
  const lines = yml.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const url = /^\s*-?\s*url:\s*['"]?(.+?)['"]?\s*$/.exec(lines[i])
    if (!url || url[1] !== fileName) continue
    for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {
      const sha = /^\s*sha512:\s*['"]?([A-Za-z0-9+/=]{80,100})['"]?\s*$/.exec(lines[j])
      if (sha) return sha[1]
    }
  }
  return null
}

/** SHA-256 hex from a `.sha256` file (`<hex>  name` or just `<hex>`). */
export function sha256FromFile(text: string): string | null {
  const m = /^\s*([a-fA-F0-9]{64})\b/.exec(text)
  return m ? m[1].toLowerCase() : null
}

/**
 * Where "Check for updates" asks for the newest version. The only place to change:
 * a GitHub repository ("owner/name", its latest release) or a JSON file
 * ({ "version": "0.6.0", "url": "https://…", "notes": "…" }) served over https.
 * null until the project picks one: the button then says so and asks nothing.
 */
export const UPDATE_FEED: UpdateFeed | null = null

export type UpdateFeed = { kind: 'github'; repo: string } | { kind: 'json'; url: string }

/** What the check found; nothing is downloaded. */
export type UpdateCheck =
  | { state: 'unconfigured' }
  | { state: 'disabled' }
  | { state: 'failed'; reason: string }
  | {
      state: 'newer' | 'current'
      current: string
      latest: string
      /** https page to download from (opened in the browser by the user). */
      url: string | null
      notes: string | null
      published: string | null
    }

export const feedUrl = (f: UpdateFeed): string =>
  f.kind === 'github' ? `https://api.github.com/repos/${f.repo}/releases/latest` : f.url

const https = (v: unknown): string | null => {
  if (typeof v !== 'string' || v.length > 2048) return null
  try {
    return new URL(v).protocol === 'https:' ? v : null
  } catch {
    return null
  }
}
const text = (v: unknown, max: number): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.slice(0, max) : null

/** Reads the feed's answer; null when it is not a release this check understands. */
export function parseFeed(
  f: UpdateFeed,
  body: unknown
): { latest: string; url: string | null; notes: string | null; published: string | null } | null {
  if (typeof body !== 'object' || body === null) return null
  const b = body as Record<string, unknown>
  if (f.kind === 'github') {
    if (b.draft === true || b.prerelease === true) return null
    const tag = typeof b.tag_name === 'string' ? b.tag_name.replace(/^v/i, '') : ''
    if (!parseVersion(tag)) return null
    return {
      latest: tag,
      url: https(b.html_url),
      notes: text(b.body, 4000),
      published: text(b.published_at, 40)
    }
  }
  const v = typeof b.version === 'string' ? b.version.replace(/^v/i, '') : ''
  if (!parseVersion(v)) return null
  return {
    latest: v,
    url: https(b.url),
    notes: text(b.notes, 4000),
    published: text(b.published, 40)
  }
}

/** The check's verdict from the feed's answer. */
export function checkResult(f: UpdateFeed, body: unknown, current: string): UpdateCheck {
  const r = parseFeed(f, body)
  if (!r) return { state: 'failed', reason: 'the update server sent something unexpected' }
  const order = parseVersion(current) ? compareVersions(r.latest, current) : 1
  return { state: order > 0 ? 'newer' : 'current', current, ...r }
}
