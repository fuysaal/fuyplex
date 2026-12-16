import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'

export function fingerprint(key: Buffer): string {
  return 'SHA256:' + createHash('sha256').update(key).digest('base64').replace(/=+$/, '')
}

function keyOf(host: string, port: number): string {
  const h = host.toLowerCase()
  return h.includes(':') ? `[${h}]:${port}` : `${h}:${port}`
}

export class KnownHosts {
  private entries = new Map<string, string>()

  constructor(private file: string) {
    let raw: string
    try {
      raw = fs.readFileSync(file, 'utf8')
    } catch {
      return
    }
    for (const line of raw.split(/\r?\n/)) {
      const m = /^(?:\[([^\]\s]+)\]|([^\s:[\]]+)):(\d+)\s+(SHA256:\S+)$/.exec(line.trim())
      if (m) this.entries.set(keyOf(m[1] ?? m[2], Number(m[3])), m[4])
    }
  }

  /** Every trusted key, for backups. */
  list(): Array<{ host: string; port: number; fingerprint: string }> {
    return [...this.entries].map(([k, fingerprint]) => {
      const m = /^(?:\[(.+)\]|(.+)):(\d+)$/.exec(k)!
      return { host: m[1] ?? m[2], port: Number(m[3]), fingerprint }
    })
  }

  get(host: string, port: number): string | null {
    return this.entries.get(keyOf(host, port)) ?? null
  }

  check(host: string, port: number, fp: string): 'match' | 'new' | 'changed' {
    const known = this.get(host, port)
    if (known === null) return 'new'
    return known === fp ? 'match' : 'changed'
  }

  trust(host: string, port: number, fp: string): void {
    const next = new Map(this.entries).set(keyOf(host, port), fp)
    const text = [...next]
      .map(
        ([k, v]) => `${k} ${v}
`
      )
      .join('')
    const tmp = this.file + '.tmp'
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true })
      fs.writeFileSync(tmp, text, 'utf8')
      fs.renameSync(tmp, this.file)
    } catch (e) {
      try {
        fs.rmSync(tmp, { force: true })
      } catch {
        // best effort
      }
      throw e
    }
    this.entries = next
  }
}
