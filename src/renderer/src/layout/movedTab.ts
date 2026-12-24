import type { Terminal } from '@xterm/xterm'
import type { HomeState } from '../sshCommand'
import type { Inside } from '../remoteCommand'
import type { PaneSpec } from '../useWorkspace'
import type { PaneId } from './splitTree'
import type { Tab } from './tabs'

/** A terminal on its way to another window: its running session and what it shows. */
export type MovedTerminal = {
  /** Null once the session has ended. */
  sessionId: string | null
  /** Program that was started (decides how wide emoji are). */
  shell?: string
  cols: number
  rows: number
  /** Screen, history and modes as escape codes. */
  screen: string
  cwd: string | null
  /** The shell reports its prompts itself. */
  integrated: boolean
  /** The folder its shell told, and the machine it named ('' = none). */
  told: { host: string; path: string } | null
  promptSeen: boolean
  home: HomeState
  typedLine: string | null
  ahead: boolean
  manyLines: boolean
  /** The shell elsewhere it is in, opened by a typed command. */
  inside: Inside | null
  /** How long the current command has been running (ms), or null at the prompt. */
  runningFor: number | null
  /** That command in the timeline. */
  logged: { command: string; cwd: string | null; start: number } | null
}

/** A tab with its panes; `terminals` by pane id, `<id>:ssh` for one shown over a pane. */
export type MovedTabData = {
  tab: Tab
  specs: Array<[PaneId, PaneSpec]>
  terminals: Array<[string, MovedTerminal]>
}

/** How long a terminal may take to come back after its pane went away before it is given up. */
const UNCLAIMED_MS = 5000

type Arrived = { terminal: MovedTerminal; users: number }
const arrived = new Map<string, Arrived>()

/** Terminals that arrived in this window and wait for their pane. */
export const movedTerminals = {
  add(id: string, terminal: MovedTerminal): void {
    arrived.set(id, { terminal, users: 0 })
  },
  /** The terminal for pane `id`. It stays here until `connected`: React may mount a pane twice. */
  use(id: string): MovedTerminal | null {
    const a = arrived.get(id)
    if (!a) return null
    a.users++
    return a.terminal
  },
  connected(id: string): void {
    arrived.delete(id)
  },
  /** The pane went away before it was connected: end the session unless the pane comes back. */
  dropped(id: string, end: (sessionId: string) => void): void {
    const a = arrived.get(id)
    if (!a) return
    a.users--
    setTimeout(() => {
      if (a.users > 0 || arrived.get(id) !== a) return
      arrived.delete(id)
      if (a.terminal.sessionId) end(a.terminal.sessionId)
    }, UNCLAIMED_MS)
  }
}

type Internals = {
  _core?: {
    coreMouseService?: { activeEncoding?: string }
    coreService?: { isCursorHidden?: boolean }
    buffer?: { scrollTop?: number; scrollBottom?: number }
  }
}

/**
 * State the serialize addon leaves out: how the mouse is reported, a hidden cursor and the
 * scroll region. xterm has no public API for these; without them they keep their defaults.
 */
export function extraState(t: Terminal): string {
  const core = (t as unknown as Internals)._core
  let out = ''
  const top = core?.buffer?.scrollTop
  const bottom = core?.buffer?.scrollBottom
  // In origin mode positions count from the region, so moving the cursor back would miss.
  if (
    typeof top === 'number' &&
    typeof bottom === 'number' &&
    (top > 0 || bottom < t.rows - 1) &&
    !t.modes.originMode
  ) {
    const b = t.buffer.active
    // Setting the region moves the cursor to the top left.
    out += `\x1b[${top + 1};${bottom + 1}r\x1b[${b.cursorY + 1};${Math.min(b.cursorX, t.cols - 1) + 1}H`
  }
  const mouse = core?.coreMouseService?.activeEncoding
  if (mouse === 'SGR') out += '\x1b[?1006h'
  else if (mouse === 'SGR_PIXELS') out += '\x1b[?1016h'
  if (core?.coreService?.isCursorHidden) out += '\x1b[?25l'
  return out
}
