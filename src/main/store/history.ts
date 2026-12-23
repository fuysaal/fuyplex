import fs from 'node:fs'
import path from 'node:path'
import type { Cipher } from './hosts'

/** What terminals showed when Fuyplex was closed: pane id -> text with colours. */
export type History = Record<string, string>

/** Characters kept per terminal and in all. */
export const MAX_PANE = 200_000
export const MAX_ALL = 4_000_000

/** The well-formed part of `v`, within the limits. */
export function cleanHistory(v: unknown): History {
  const out: History = {}
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return out
  let all = 0
  for (const [id, text] of Object.entries(v)) {
    if (!/^[\w-]{1,64}$/.test(id) || id === '__proto__') continue
    if (typeof text !== 'string' || text === '' || text.length > MAX_PANE) continue
    if (all + text.length > MAX_ALL) break
    all += text.length
    out[id] = text
  }
  return out
}

/**
 * One file, always encrypted the way saved passwords are (with the master password too,
 * when one is set): terminal output can hold anything. Without encryption nothing is written.
 */
export class HistoryStore {
  constructor(
    private readonly file: string,
    private readonly cipher: Cipher & { readonly open?: boolean }
  ) {}

  load(): History {
    try {
      const v = JSON.parse(this.cipher.decrypt(fs.readFileSync(this.file))) as {
        version?: unknown
        panes?: unknown
      } | null
      return v?.version === 1 ? cleanHistory(v.panes) : {}
    } catch {
      return {} // none yet, or written with another key
    }
  }

  /** null, or nothing to keep, removes the file. */
  save(history: unknown): void {
    const panes = cleanHistory(history)
    if (Object.keys(panes).length === 0 || !this.cipher.available()) {
      fs.rmSync(this.file, { force: true })
      return
    }
    if (this.cipher.open === false) return // locked: the last saved text stays
    const data = this.cipher.encrypt(JSON.stringify({ version: 1, panes }))
    fs.mkdirSync(path.dirname(this.file), { recursive: true, mode: 0o700 })
    const tmp = this.file + '.tmp'
    fs.writeFileSync(tmp, data, { mode: 0o600 })
    fs.renameSync(tmp, this.file)
  }
}
