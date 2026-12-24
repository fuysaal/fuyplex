/**
 * `ssh <saved host name>` typed at the prompt of a local terminal connects that host
 * with its saved sign-in, in the same pane.
 */

/** Enter, and Ctrl+O: bash, zsh and PowerShell run the line with it and show the next one. */
// eslint-disable-next-line no-control-regex
const RUNS = /[\r\x0f]/
export const runsLine = (data: string): boolean => RUNS.test(data)

/** What the user typed since the prompt, or null once a key edited it in an unknown way. */
export function typedAfter(line: string | null, data: string): string | null {
  if (line === null) return null
  // Not \b (Ctrl+Backspace): PowerShell deletes a word with it, other shells a letter.
  if (data === '\x7f') return [...line].slice(0, -1).join('')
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
export type HomeState = {
  key: string | null
  seen: boolean
  early: number
  away: boolean
  echoes: boolean
  moved: boolean
  reads: boolean
  at: boolean
}

/**
 * Knows whether the prompt is the local shell's own: with every prompt that shell shows the
 * key of this terminal (OSC 133;P;fuyplex=<key>). A server or container never gets the key,
 * so whatever it prints is not taken for the local prompt.
 */
export class HomePrompt {
  private key: string | null = null
  private seen = false
  /** Lines sent before the first prompt: their prompts still have to come. */
  private early = 0
  /**
   * Lines were sent while a command ran: the shell may still read them, each after a prompt.
   * True until the shell is seen to read what is typed now.
   */
  private away = false
  /** The shell (cmd) also shows its prompt before each command of a script. */
  private echoes = false
  /** The cursor left the line of the prompt: a command may have started there. */
  private moved = false
  /** The shell showed what was typed at this prompt: it had nothing else to read. */
  private reads = false
  /** The last thing seen is a prompt of the shell this terminal started. */
  at = false

  /** A new shell, with the key it was given (none: it does not report its prompts). */
  start(key: string | undefined): void {
    this.key = key || null
    this.seen = false
    this.early = 0
    this.away = this.echoes = this.moved = this.reads = false
    this.at = false
  }

  /** At the prompt, and nothing can have started a command there since. */
  get sure(): boolean {
    return this.at && (this.reads || !(this.away || (this.echoes && this.moved)))
  }

  /** The cursor went to another line. */
  move(): void {
    if (this.at) this.moved = true
  }

  /**
   * What was typed now shows at the cursor. Lines sent earlier are read first, and a command
   * they start ends the line of the prompt before it can print anything.
   */
  echoed(): void {
    if (this.at && !this.moved) {
      this.reads = true
      this.away = false
    }
  }

  save(): HomeState {
    return {
      key: this.key,
      seen: this.seen,
      early: this.early,
      away: this.away,
      echoes: this.echoes,
      moved: this.moved,
      reads: this.reads,
      at: this.at
    }
  }

  restore(s: HomeState): void {
    this.key = s.key
    this.seen = s.seen
    this.early = s.early
    this.away = s.away
    this.echoes = s.echoes
    this.moved = s.moved
    this.reads = s.reads
    this.at = s.at
  }

  /** An OSC 133 report; true when it is a prompt of the local shell. */
  mark(data: string): boolean {
    if (this.key === null) return false
    const own = `P;fuyplex=${this.key}`
    if (data !== own && data !== `${own};echo`) return false
    this.echoes = data !== own
    this.moved = this.reads = false
    this.seen = true
    this.at = this.early === 0
    if (this.early > 0) this.early--
    return true
  }

  /** Text that runs lines (`runsLine`) went to the shell: what it starts may be another machine's shell. */
  ran(text: string): void {
    const lines = text.split(RUNS).length - 1
    if (!this.at || lines > 1) this.away = true
    this.at = false
    if (!this.seen) this.early += lines
  }

  /** A command started or ended; the key says whose prompt comes next. */
  leave(): void {
    this.at = false
  }
}

/** The host part of an OSC 7 report. */
export const osc7Host = (data: string): string =>
  (/^[a-z-]+:\/\/([^/]*)\//.exec(data)?.[1] ?? '').toLowerCase()
