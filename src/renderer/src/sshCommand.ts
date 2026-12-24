/**
 * `ssh <saved host name>` typed at the prompt of a local terminal connects that host
 * with its saved sign-in, in the same pane.
 */

/** What the user typed since the prompt, or null once a key edited it in an unknown way. */
export function typedAfter(line: string | null, data: string): string | null {
  if (line === null) return null
  if (data === '\x7f' || data === '\b') return [...line].slice(0, -1).join('')
  // eslint-disable-next-line no-control-regex
  return /[\x00-\x1f\x7f-\x9f]/.test(data) ? null : line + data
}

/**
 * The saved host that `command` names, or null. Only `ssh` and the whole name: with options,
 * a user or a remote command, or when two hosts share the name, the real ssh runs.
 */
export function savedHostOf<T extends { name: string }>(
  command: string,
  hosts: readonly T[]
): T | null {
  const m = /^ssh(?:\.exe)?\s+(?:"([^"]+)"|'([^']+)'|(.+))$/.exec(command.trim())
  const name = (m?.[1] ?? m?.[2] ?? m?.[3])?.trim()
  if (!name || name.startsWith('-')) return null
  const same = hosts.filter((h) => h.name.trim() === name)
  if (same.length > 0) return same.length === 1 ? same[0] : null
  // Both ways, so that a Turkish I matches on a Turkish and an English keyboard.
  const lower = name.toLowerCase()
  const tr = name.toLocaleLowerCase('tr')
  const near = hosts.filter((h) => {
    const n = h.name.trim()
    return n.toLowerCase() === lower || n.toLocaleLowerCase('tr') === tr
  })
  return near.length === 1 ? near[0] : null
}

/** What a HomePrompt knows, to continue in another window. */
export type HomeState = { home: string | null; early: number; ranEarly: boolean; at: boolean }

/** Follows folder reports to know whether the prompt is the local shell's own. */
export class HomePrompt {
  private home: string | null = null
  /** Lines sent before the first report: their prompts still have to come. */
  private early = 0
  private ranEarly = false
  /** The last thing seen is a prompt of the shell this terminal started. */
  at = false

  save(): HomeState {
    return { home: this.home, early: this.early, ranEarly: this.ranEarly, at: this.at }
  }

  restore(s: HomeState): void {
    this.home = s.home
    this.early = s.early
    this.ranEarly = s.ranEarly
    this.at = s.at
  }

  /** `from`: host of an OSC 7 report, or 'windows' for OSC 9;9. */
  folder(from: string): void {
    if (this.home === null) {
      // A shell that reports nothing, then ssh: this first report may be the server's.
      if (this.ranEarly && from !== 'windows') return
      this.home = from
    }
    this.at = from === this.home && this.early === 0
    if (this.early > 0) this.early--
  }

  /** Text with line breaks went to the shell: what it starts may be another machine's shell. */
  ran(text: string): void {
    this.at = false
    if (this.home !== null) return
    this.ranEarly = true
    this.early += text.split('\r').length - 1
  }

  /** A command started or ended; the shell's folder report says whose prompt comes next. */
  leave(): void {
    this.at = false
  }
}

/** The host part of an OSC 7 report. */
export const osc7Host = (data: string): string =>
  (/^[a-z-]+:\/\/([^/]*)\//.exec(data)?.[1] ?? '').toLowerCase()
