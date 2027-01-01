import crypto from 'node:crypto'
import { readJsonSafe, writeJsonAtomic } from './jsonFile'
import type { Snippet, SnippetInput } from '../../shared/types'
import { parseMacro } from '../../shared/macro'

/** Only known fields; flags stored only when set. */
const pick = (s: Snippet): Snippet => ({
  id: s.id,
  name: s.name,
  command: s.command,
  run: s.run,
  ...(s.macro ? { macro: true } : {}),
  ...(s.bar ? { bar: true } : {})
})

const MAX_NAME = 80
const MAX_COMMAND = 10_000
const MAX_SNIPPETS = 1000

const valid = (s: unknown): s is Snippet => {
  if (typeof s !== 'object' || s === null) return false
  const r = s as Record<string, unknown>
  return (
    typeof r.id === 'string' &&
    typeof r.name === 'string' &&
    r.name.trim() !== '' &&
    r.name.length <= MAX_NAME &&
    typeof r.command === 'string' &&
    r.command !== '' &&
    r.command.length <= MAX_COMMAND &&
    typeof r.run === 'boolean' &&
    (r.macro === undefined || typeof r.macro === 'boolean') &&
    (r.bar === undefined || typeof r.bar === 'boolean') &&
    (r.macro !== true || parseMacro(r.command as string).ok)
  )
}

/** Saved commands (snippets) in snippets.json; typed into a terminal from the palette. */
export class SnippetStore {
  private items: Snippet[]

  constructor(private readonly file: string) {
    const data = readJsonSafe<{ snippets?: unknown }>(file, {})
    const list = Array.isArray(data?.snippets) ? data.snippets : []
    this.items = list.filter(valid).map((s) => pick(s))
  }

  list(): Snippet[] {
    return this.items.map((s) => ({ ...s }))
  }

  save(input: SnippetInput): Snippet {
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    const candidate = { ...input, id: input.id ?? crypto.randomUUID(), name }
    if (!valid(candidate)) throw new Error('INVALID_ARGS')
    const next = pick(candidate)
    const exists = this.items.some((s) => s.id === next.id)
    if (input.id !== undefined && !exists) throw new Error('INVALID_ARGS')
    if (!exists && this.items.length >= MAX_SNIPPETS) throw new Error('INVALID_ARGS')
    this.persist(
      exists ? this.items.map((s) => (s.id === next.id ? next : s)) : [...this.items, next]
    )
    return { ...next }
  }

  remove(id: string): void {
    this.persist(this.items.filter((s) => s.id !== id))
  }

  private persist(next: Snippet[]): void {
    writeJsonAtomic(this.file, { version: 1, snippets: next })
    this.items = next
  }
}
