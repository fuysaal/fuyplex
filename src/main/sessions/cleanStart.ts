/**
 * Holds back what a server prints while it logs in (welcome text, the question of su, the
 * folder change), so a terminal starts at its prompt. Anything that needs the user, or that
 * is not understood, is shown at once and in full: hiding must never lose an error.
 */

/** 'clear' = empty the terminal first; 'keep' = a reconnect, its history stays. */
export type CleanStart = 'clear' | 'keep'

/* eslint-disable no-control-regex */
export const ESCAPES =
  /\x1b[\]P][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[()][A-Z0-9]|\x1b[=>78]/g
/** Questions to the terminal that do not depend on the screen; programs wait for the answer. */
const QUERIES =
  /\x1b\[[>=]?0?c|\x1b\[>0?q|\x1b\[\?u|\x1b\[\?\d+\$p|\x1b\]\d+;(?:\d+;)?\?(?:\x07|\x1b\\)|\x1bP[+$]q[^\x07\x1b]*\x1b\\/g
/** Asks for the cursor, or opens the second screen: a full-screen program runs. */
const FULL_SCREEN = /\x1b\[\??6n|\x1b\[\?(?:1049|1047|47)h/
/** Draws at fixed places (Windows servers, tmux): cutting it would shift the rest. */
const PLACED = /\x1b\[2J|\x1b\[\d*(?:;\d*)?H/
const CLEARED = /\x1b\[2J(?:\x1b\[3J)?/g
const LINE_EDITOR = '\x1b[?2004h'
const LINE_EDITOR_OFF = '\x1b[?2004l'
/* eslint-enable no-control-regex */
const PROMPT_END = /[#$%>❯➜»][ \t]*$/

const MAX_HELD = 256 * 1024
/** The prompt is complete once nothing follows it for this long. */
const PROMPT_QUIET_MS = 60
/** Same, when the shell said that it reads a line, or after the clear we typed. */
const SURE_QUIET_MS = 25
/** Something else waits at the end of a line: a question. */
const QUESTION_QUIET_MS = 400
const MAX_MS = 5000
/** Errors of the login that stay on the screen, as shells and sshd word them (no notices). */
const TROUBLE = [
  /^Could not chdir\b/,
  /^-?[a-z0-9_./+~-]+: .*(?:no such file|not found|permission denied|cannot|can't|failed|error|unable)/i,
  /\b(?:password|account)\b.*\bexpire/i,
  /\b(?:read-only file system|no space left|disk quota)\b/i
]
/** Legal notices, and the locale complaint many servers repeat at every login. */
const NO_TROUBLE = /^(?:warning|notice|attention|note|info): (?!.*\bexpire)|\blocale\b/i
const MAX_TROUBLE = 20

export interface Curtain {
  /** Output of the server. */
  output(text: string): void
  /** A line of Fuyplex that must stay readable. */
  note(text: string): void
  /** A line of Fuyplex that matters only until the prompt is there. */
  passing(text: string): void
  /** Keys of the user. */
  typed(data: string): void
  /** A saved password is being fetched: wait for it. */
  wait(): void
  /** What came so far is dealt with; `clears` = a command was typed that ends in `clear`. */
  handled(clears: boolean): void
  /** Show everything held, from now on as it comes. */
  release(): void
  readonly held: boolean
}

/** Where the last prompt starts in `text`, and how sure that is; null when none is there. */
export function findPrompt(text: string): { at: number; sure: boolean } | null {
  let start = text.lastIndexOf('\n') + 1
  const editor = text.lastIndexOf(LINE_EDITOR)
  const reading = editor >= 0 && text.indexOf(LINE_EDITOR_OFF, editor) < 0
  if (reading) start = Math.min(start, text.lastIndexOf('\n', editor) + 1)
  const shown = text.slice(start).replace(ESCAPES, '')
  if (!shown.trim()) return null
  if (!reading && !PROMPT_END.test(shown)) return null
  // The upper half of a two-line prompt.
  if (start > 0) {
    const above = text.lastIndexOf('\n', start - 2) + 1
    if (/^\s*[┌╭]/.test(text.slice(above, start).replace(ESCAPES, ''))) start = above
  }
  return { at: start, sure: reading }
}

/** The lines of hidden login output the user has to know about, as plain text. */
export const troubleIn = (text: string): string =>
  text
    .replace(ESCAPES, '')
    .split(/\r*\n/)
    .map((l) => l.trim())
    .filter((l) => TROUBLE.some((re) => re.test(l)) && !NO_TROUBLE.test(l))
    .slice(0, MAX_TROUBLE)
    .map((l) => l + '\r\n')
    .join('')

export function createCurtain(o: {
  mode: CleanStart
  /** The shell becomes root first. */
  root: () => boolean
  /** Root's prompt is still to be dealt with (see createElevator). */
  busy: () => boolean
  show: (text: string) => void
  /** Held text that is not shown (for the session log). */
  hidden: (text: string) => void
  /** Called once when the curtain opens; false = no prompt yet, or a question seems to wait. */
  opened: (canType: boolean) => void
}): Curtain {
  let held = ''
  // Start of the part that is not dealt with yet.
  let from = 0
  let notesBefore = ''
  let notes = ''
  let clears = false
  let waiting = false
  let open = false
  // 'keep': the last passing line has no line end yet, so the prompt can take its place.
  let replaceable = false
  let quiet: ReturnType<typeof setTimeout> | null = null
  let limit: ReturnType<typeof setTimeout> | null = null

  /** What goes before the next text on the screen: that line stays, or is wiped. */
  const after = (wipe: boolean): string => {
    if (!replaceable) return ''
    replaceable = false
    return wipe ? '\r\x1b[J' : '\r\n'
  }
  const stop = (): void => {
    open = true
    if (quiet) clearTimeout(quiet)
    if (limit) clearTimeout(limit)
  }
  const release = (canType = true): void => {
    if (open) return
    stop()
    const text = after(false) + held + notes
    if (text) o.show(text)
    held = ''
    o.opened(canType)
  }
  const reveal = (at: number): void => {
    stop()
    const top =
      o.mode === 'clear' ? '\x1b[0m\x1b[H\x1b[2J\x1b[3J' + notesBefore : after(true) + '\x1b[0m'
    if (at > 0) o.hidden(held.slice(0, at))
    o.show(top + notes + troubleIn(held.slice(0, at)) + held.slice(at))
    held = ''
    o.opened(true)
  }
  /** End of the last clear our own command made; -1 = not there. */
  const clearedAt = (): number => {
    let end = -1
    for (const m of held.slice(from).matchAll(CLEARED)) end = from + m.index + m[0].length
    return end
  }
  const armLimit = (): void => {
    if (limit) clearTimeout(limit)
    limit = setTimeout(() => release(false), MAX_MS)
  }
  const look = (): void => {
    if (quiet) clearTimeout(quiet)
    quiet = null
    if (open || waiting) return
    const cut = clears ? clearedAt() : -1
    const base = cut >= 0 ? cut : from
    const p = findPrompt(held.slice(base))
    if (p) {
      const go = (): void => {
        if (o.busy()) {
          quiet = setTimeout(go, SURE_QUIET_MS)
          return
        }
        // Our command did not get to its clear: its error is in there.
        if (clears && cut < 0) release()
        else reveal(cut >= 0 ? cut : base + p.at)
      }
      quiet = setTimeout(go, p.sure || cut >= 0 ? SURE_QUIET_MS : PROMPT_QUIET_MS)
      return
    }
    const last = held.slice(Math.max(base, held.lastIndexOf('\n') + 1)).replace(ESCAPES, '')
    if (last.trim()) quiet = setTimeout(() => release(false), QUESTION_QUIET_MS)
  }

  return {
    get held() {
      return !open
    },
    output: (text) => {
      if (open) return o.show(text)
      if (!held) armLimit()
      held += text
      const asked = held.match(QUERIES)
      if (asked) {
        held = held.replace(QUERIES, '')
        from = Math.min(from, held.length)
        o.show(asked.join(''))
      }
      if (held.length > MAX_HELD || FULL_SCREEN.test(held) || (!o.root() && PLACED.test(held)))
        return release()
      look()
    },
    note: (text) => {
      if (!text) return
      if (open) return o.show(text)
      if (held) {
        notes += text
        return
      }
      notesBefore += text
      o.show(after(false) + text)
    },
    passing: (text) => {
      if (!open && held) o.hidden(text)
      else if (open || o.mode === 'clear') o.show(text)
      else {
        o.show(after(true) + text.replace(/\r\n$/, ''))
        replaceable = true
      }
    },
    typed: (d) => {
      // The terminal answers some questions of programs by itself (escape sequences).
      if (!d.startsWith('\x1b')) release()
    },
    wait: () => {
      waiting = true
      if (quiet) clearTimeout(quiet)
      if (limit) clearTimeout(limit)
    },
    handled: (c) => {
      if (open) return
      waiting = false
      clears = c
      from = held.length
      armLimit()
      if (quiet) clearTimeout(quiet)
    },
    release: () => release()
  }
}
