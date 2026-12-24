import fs from 'node:fs'
import crypto from 'node:crypto'
import { readJsonSafe, writeJsonAtomic } from './jsonFile'
import {
  MAX_WORKSPACES,
  MAX_WORKSPACE_NAME,
  isSnapshot,
  isWorkspace,
  type Snapshot,
  type Workspace
} from '../../shared/snapshot'

/** Largest snapshot accepted (JSON characters). */
const MAX_SNAPSHOT = 1_000_000

const fits = (v: unknown): boolean => JSON.stringify(v).length <= MAX_SNAPSHOT

/** The tabs of the last run (session.json): restored at start-up when enabled. */
export class SessionStore {
  /** What this run last wrote: the same tabs again are not written again. */
  private written: string | null = null

  constructor(private readonly file: string) {}

  load(): Snapshot | null {
    const v = readJsonSafe<unknown>(this.file, null)
    return isSnapshot(v) ? v : null
  }

  /** null forgets the session (restore switched off). */
  save(s: unknown): void {
    if (s === null) {
      this.written = null
      fs.rmSync(this.file, { force: true })
      return
    }
    if (!isSnapshot(s) || !fits(s)) throw new Error('INVALID_ARGS')
    const text = JSON.stringify(s)
    if (text === this.written && fs.existsSync(this.file)) return
    writeJsonAtomic(this.file, s)
    this.written = text
  }
}

/** Saved layouts (workspaces.json) opened from the palette or Settings. */
export class WorkspaceStore {
  private items: Workspace[]

  constructor(private readonly file: string) {
    const data = readJsonSafe<{ workspaces?: unknown }>(file, {})
    const list = Array.isArray(data?.workspaces) ? data.workspaces : []
    this.items = list.filter(isWorkspace).slice(0, MAX_WORKSPACES)
  }

  list(): Workspace[] {
    return structuredClone(this.items)
  }

  /** Adds (no id) or replaces (known id) a workspace. */
  save(p: unknown): Workspace {
    if (typeof p !== 'object' || p === null) throw new Error('INVALID_ARGS')
    const r = p as Record<string, unknown>
    const name = typeof r.name === 'string' ? r.name.trim() : ''
    if (name === '' || name.length > MAX_WORKSPACE_NAME) throw new Error('INVALID_ARGS')
    const existing = typeof r.id === 'string' ? this.items.find((w) => w.id === r.id) : undefined
    if (r.id !== undefined && !existing) throw new Error('INVALID_ARGS')
    if (!existing && this.items.length >= MAX_WORKSPACES) throw new Error('INVALID_ARGS')
    const ws: Workspace = {
      id: existing?.id ?? crypto.randomUUID(),
      name,
      snapshot: r.snapshot as Snapshot
    }
    if (!isWorkspace(ws) || !fits(ws)) throw new Error('INVALID_ARGS')
    this.items = existing ? this.items.map((w) => (w.id === ws.id ? ws : w)) : [...this.items, ws]
    writeJsonAtomic(this.file, { version: 1, workspaces: this.items })
    return structuredClone(ws)
  }

  remove(id: string): void {
    this.items = this.items.filter((w) => w.id !== id)
    writeJsonAtomic(this.file, { version: 1, workspaces: this.items })
  }
}
