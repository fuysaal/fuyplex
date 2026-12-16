import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { readJsonSafe, writeJsonAtomic } from './jsonFile'
import { isScopeEntry } from '../../shared/scope'
import {
  MAX_EVIDENCE_TEXT,
  MAX_IMAGE,
  MAX_NOTE,
  MAX_PROJECTS,
  isSeverity,
  type Evidence,
  type Project,
  type ProjectInput
} from '../../shared/project'

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max

const isProject = (v: unknown): v is Project => {
  if (typeof v !== 'object' || v === null) return false
  const p = v as Record<string, unknown>
  return (
    str(p.id, 64) &&
    str(p.name, 100) &&
    p.name !== '' &&
    str(p.client, 100) &&
    Array.isArray(p.scope) &&
    p.scope.every((e) => typeof e === 'string' && isScopeEntry(e)) &&
    str(p.notes, MAX_NOTE) &&
    str(p.created, 40) &&
    Array.isArray(p.logs) &&
    p.logs.every((l) => str(l, 255))
  )
}

const isEvidence = (v: unknown): v is Evidence => {
  if (typeof v !== 'object' || v === null) return false
  const e = v as Record<string, unknown>
  return (
    str(e.id, 64) &&
    str(e.at, 40) &&
    str(e.source, 200) &&
    (e.cwd === null || str(e.cwd, 4096)) &&
    str(e.text, MAX_EVIDENCE_TEXT) &&
    (e.image === undefined || str(e.image, MAX_IMAGE)) &&
    str(e.sha256, 64) &&
    str(e.note, MAX_NOTE) &&
    (e.severity === undefined || isSeverity(e.severity))
  )
}

export const sha256 = (s: string): string =>
  crypto.createHash('sha256').update(s, 'utf8').digest('hex')

/** projects.json (list + active id) and projects/<id>.evidence.json per project. */
export class ProjectStore {
  private items: Project[]
  private activeId: string | null

  constructor(private readonly dir: string) {
    const data = readJsonSafe<{ projects?: unknown; active?: unknown }>(this.file, {})
    this.items = (Array.isArray(data.projects) ? data.projects : [])
      .filter(isProject)
      .slice(0, MAX_PROJECTS)
    this.activeId =
      typeof data.active === 'string' && this.items.some((p) => p.id === data.active)
        ? data.active
        : null
  }

  private get file(): string {
    return path.join(this.dir, 'projects.json')
  }

  private evidenceFile(id: string): string {
    if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error('INVALID_ARGS')
    return path.join(this.dir, 'projects', `${id}.evidence.json`)
  }

  private persist(): void {
    writeJsonAtomic(this.file, { version: 1, active: this.activeId, projects: this.items })
  }

  list(): Project[] {
    return structuredClone(this.items)
  }

  active(): Project | null {
    return structuredClone(this.items.find((p) => p.id === this.activeId) ?? null)
  }

  save(p: unknown): Project {
    if (typeof p !== 'object' || p === null) throw new Error('INVALID_ARGS')
    const r = p as Partial<ProjectInput>
    const existing = typeof r.id === 'string' ? this.items.find((x) => x.id === r.id) : undefined
    if (r.id !== undefined && !existing) throw new Error('INVALID_ARGS')
    if (!existing && this.items.length >= MAX_PROJECTS) throw new Error('INVALID_ARGS')
    const scope = Array.isArray(r.scope)
      ? r.scope.map((s) => (typeof s === 'string' ? s.trim() : '')).filter(Boolean)
      : []
    const next: Project = {
      id: existing?.id ?? crypto.randomUUID(),
      name: typeof r.name === 'string' ? r.name.trim() : '',
      client: typeof r.client === 'string' ? r.client.trim() : '',
      scope: [...new Set(scope)].slice(0, 500),
      notes: typeof r.notes === 'string' ? r.notes : '',
      created: existing?.created ?? new Date().toISOString(),
      logs: existing?.logs ?? []
    }
    if (!isProject(next)) throw new Error('INVALID_ARGS')
    this.items = existing
      ? this.items.map((x) => (x.id === next.id ? next : x))
      : [...this.items, next]
    this.persist()
    return structuredClone(next)
  }

  remove(id: string): void {
    if (!this.items.some((p) => p.id === id)) return
    this.items = this.items.filter((p) => p.id !== id)
    if (this.activeId === id) this.activeId = null
    this.persist()
    fs.rmSync(this.evidenceFile(id), { force: true })
  }

  setActive(id: string | null): void {
    if (id !== null && !this.items.some((p) => p.id === id)) throw new Error('INVALID_ARGS')
    this.activeId = id
    this.persist()
  }

  /** Records a session log against the active project. */
  addLog(name: string): void {
    const p = this.items.find((x) => x.id === this.activeId)
    if (!p || p.logs.includes(name) || p.logs.length >= 10_000) return
    p.logs.push(name)
    this.persist()
  }

  evidence(id: string): Evidence[] {
    if (!this.items.some((p) => p.id === id)) throw new Error('INVALID_ARGS')
    const d = readJsonSafe<{ items?: unknown }>(this.evidenceFile(id), {})
    return (Array.isArray(d.items) ? d.items : []).filter(isEvidence)
  }

  private writeEvidence(id: string, items: Evidence[]): void {
    writeJsonAtomic(this.evidenceFile(id), { version: 1, items })
  }

  addEvidence(
    id: string,
    e: { source: unknown; cwd: unknown; text?: unknown; image?: unknown; note?: unknown },
    now = new Date()
  ): Evidence {
    const items = this.evidence(id)
    if (items.length >= 5000) throw new Error('INVALID_ARGS')
    const text = typeof e.text === 'string' ? e.text : ''
    const image = typeof e.image === 'string' && e.image !== '' ? e.image : undefined
    const ev: Evidence = {
      id: crypto.randomUUID(),
      at: now.toISOString(),
      source: typeof e.source === 'string' ? e.source.slice(0, 200) : '',
      cwd: typeof e.cwd === 'string' && e.cwd !== '' ? e.cwd.slice(0, 4096) : null,
      text,
      sha256: sha256(image ?? text),
      note: typeof e.note === 'string' ? e.note.slice(0, MAX_NOTE) : ''
    }
    if (image) ev.image = image
    if ((text.trim() === '' && !image) || !isEvidence(ev)) throw new Error('INVALID_ARGS')
    this.writeEvidence(id, [...items, ev])
    return ev
  }

  /** The note and severity change; the text/image stay, so the SHA-256 still proves them. */
  noteEvidence(id: string, eid: string, note: unknown, severity?: unknown): void {
    if (typeof note !== 'string' || note.length > MAX_NOTE) throw new Error('INVALID_ARGS')
    if (severity !== undefined && severity !== null && !isSeverity(severity))
      throw new Error('INVALID_ARGS')
    const items = this.evidence(id)
    if (!items.some((e) => e.id === eid)) throw new Error('INVALID_ARGS')
    const sev = isSeverity(severity) ? severity : undefined
    this.writeEvidence(
      id,
      items.map((e) => {
        if (e.id !== eid) return e
        const next: Evidence = { ...e, note }
        if (sev) next.severity = sev
        else delete next.severity
        return next
      })
    )
  }

  removeEvidence(id: string, eid: string): void {
    this.writeEvidence(
      id,
      this.evidence(id).filter((e) => e.id !== eid)
    )
  }
}
