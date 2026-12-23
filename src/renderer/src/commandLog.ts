/**
 * Command timeline: every command typed in a terminal, with when it started, how long
 * it took and its exit code when the shell reports one (OSC 133;D). Kept in memory
 * only; export writes a file the user chooses.
 */

export interface CommandEntry {
  id: number
  paneId: string
  /** Where it ran: "PowerShell 7", "ubuntu@10.0.0.5:22". */
  where: string
  command: string
  cwd: string | null
  start: number
  /** ms, or null while it runs. */
  duration: number | null
  exit: number | null
}

const MAX = 2000
let next = 1
const entries: CommandEntry[] = []
const subs = new Set<() => void>()
const changed = (): void => {
  for (const s of subs) s()
}

export const commandLog = {
  list: (): readonly CommandEntry[] => entries,
  subscribe(cb: () => void): () => void {
    subs.add(cb)
    return () => subs.delete(cb)
  },
  start(e: Omit<CommandEntry, 'id' | 'duration' | 'exit'>): number {
    const id = next++
    entries.push({ ...e, id, duration: null, exit: null })
    if (entries.length > MAX) entries.splice(0, entries.length - MAX)
    changed()
    return id
  },
  /** The shell echoes typing a moment later: the text is read again once it has. */
  rename(id: number, command: string): void {
    const e = entries.find((x) => x.id === id)
    if (!e || !command || e.command === command) return
    e.command = command
    changed()
  },
  finish(id: number, end: number, exit: number | null): void {
    const e = entries.find((x) => x.id === id)
    if (!e || e.duration !== null) return
    e.duration = Math.max(0, end - e.start)
    e.exit = exit
    changed()
  },
  /** The command goes on in another window, with an entry of its own there. */
  remove(id: number): void {
    const i = entries.findIndex((x) => x.id === id)
    if (i < 0) return
    entries.splice(i, 1)
    changed()
  },
  clear(): void {
    entries.length = 0
    changed()
  }
}

const PROMPT_SIGN = /(?:PS [^>]*>|[$#%>❯➜λ])\s/

/**
 * The command part of a prompt line. `col` is where the prompt ended (the cursor column
 * when the prompt was seen); without it, everything after the first prompt sign.
 */
export function commandFromLine(line: string, col: number | null = null): string {
  if (col !== null && col > 0 && col <= line.length) return line.slice(col).trim()
  const m = PROMPT_SIGN.exec(line)
  return (m ? line.slice(m.index + m[0].length) : line).trim()
}

/** A line that looks like a shell prompt waiting for input (for servers without OSC 133). */
export const looksLikePrompt = (line: string): boolean =>
  /(?:[$#%>❯➜]|PS [^>]*>)\s?$/.test(line.trimEnd() + ' ')

export function formatDuration(ms: number | null): string {
  if (ms === null) return 'running'
  if (ms < 1000) return `${Math.round(ms)} ms`
  const s = ms / 1000
  if (s < 60) return `${s.toFixed(s < 10 ? 1 : 0)} s`
  return `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`
}

export function toCsv(list: readonly CommandEntry[]): string {
  const q = (v: string): string => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)
  const rows = list.map((e) =>
    [
      new Date(e.start).toISOString(),
      e.where,
      e.cwd ?? '',
      e.command,
      e.duration === null ? '' : String(Math.round(e.duration)),
      e.exit === null ? '' : String(e.exit)
    ]
      .map(q)
      .join(',')
  )
  return ['started,where,folder,command,duration_ms,exit_code', ...rows].join('\n') + '\n'
}
