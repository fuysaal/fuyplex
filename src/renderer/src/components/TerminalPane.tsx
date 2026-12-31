import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Terminal, type IMarker } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { resizeKeepingHistory } from '../conptyFit'
import { policyMessage } from '../policyText'
import { commandFromLine, commandLog, looksLikePrompt } from '../commandLog'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { SearchAddon } from '@xterm/addon-search'
import { SerializeAddon } from '@xterm/addon-serialize'
import { ImageAddon } from '@xterm/addon-image'
import '@xterm/xterm/css/xterm.css'
import { ctrlHeld, matchAction, normalizeChord, type Action } from '../keys/keybindings'
import { registerSession } from '../sessionRouter'
import { softNewline } from '../softNewline'
import { HomePrompt, osc7Host, runsLine, showsTyped, typedAfter } from '../sshCommand'
import { terminalFolder } from '../terminalFolder'
import { isModalOpen } from '../modal'
import { askPaste } from '../pasteAsk'
import type { HostTag, Settings } from '../../../shared/types'
import type { TerminalSpec } from '../useWorkspace'
import SearchBar from './SearchBar'
import { lookOptions, terminalOptions, windowsPty, xtermTheme } from '../terminalTheme'
import { attachHighlighter } from '../highlight'
import { attachListingColours } from '../listingColours'
import { attachCommandMarks } from '../commandMarks'
import { attachFileLinks } from '../fileLinks'
import { loadEmoji } from '../emoji'
import { historyText, restoredText } from '../layout/restoredText'
import { reopens, type Inside } from '../remoteCommand'
import { extraState, movedTerminals, type MovedTerminal } from '../layout/movedTab'
import { riskyPaste } from '../pasteRisk'
import {
  parseOsc52,
  parseOsc7,
  parseOsc777,
  parseOsc9,
  pasteLines,
  sanitizePaste,
  type Osc9
} from '../osc'
import { pollVisible } from '../pollVisible'

/** Something in the pane wants the user (bell, OSC 9/777) or reports progress (OSC 9;4). */
export type PaneSignal =
  | { kind: 'attention'; title: string; body: string }
  | ({ kind: 'progress' } & Omit<Extract<Osc9, { kind: 'progress' }>, 'kind'>)

/** How long a split waits for the server to tell the folder. */
const CWD_WAIT_MS = 3500

export interface PaneHandle {
  /** Copy and clear the selection; false (nothing done) when there is no selection. */
  copy(): boolean
  paste(): void
  openSearch(): void
  selectAll(): void
  scrollPages(n: number): void
  scrollToTop(): void
  scrollToBottom(): void
  /** Moves to the previous or next command; false while a full-screen program runs. */
  jumpCommand(dir: -1 | 1): boolean
  /** A full-screen program (tmux, vim) has the terminal. */
  fullScreen(): boolean
  /** Selects the output of the command jumped to, else of the last one. */
  selectOutput(): void
  /** Sends input to the session as if typed (broadcast, snippets). */
  write(data: string): void
  /** Output from the session as it arrives (macros wait on it); returns the unsubscribe. */
  onOutput(cb: (data: string) => void): () => void
  /** Whole buffer as plain text (scrollback included). */
  text(): string
  /** Selected text, '' when nothing is selected. */
  selection(): string
  /** Clears the screen and the scrollback. */
  clear(): void
  /** Resets the emulator (fixes a screen left messed up by stray escape codes). */
  reset(): void
  /** The shell's current folder (reported by the shell, or looked up), else null. */
  cwd(): Promise<string | null>
  /** Main-process session id once started, else null. */
  sessionId(): string | null
  /** Can go to another window now (not while it connects). */
  movable(): boolean
  /** Everything another window needs to continue here; call once the output is held. */
  snapshot(): Promise<MovedTerminal>
  /** What to show here again after a restart ('' = nothing worth keeping). */
  history(): string
  /** Another window has the session: closing this pane must not end it. */
  release(): void
  /** Current terminal size in cells. */
  size(): { cols: number; rows: number }
  /** The shell elsewhere that was opened by a command typed here (`docker exec`, `ssh`). */
  inside(): Inside | null
  /** Folder the shell last reported (no lookup), else null. */
  knownCwd(): string | null
  /** Lines (buffer row, column of the match, text) containing `q`, case-insensitive. */
  findLines(q: string, max: number): Array<{ line: number; col: number; text: string }>
  /** Scrolls to `line` and selects `len` cells from `col`. */
  reveal(line: number, col: number, len: number): void
}

interface Props {
  id: string
  spec: TerminalSpec
  settings: Settings
  fontSize: number
  bindings: Record<string, Action>
  focused: boolean
  /** Covered by a zoomed sibling: stays mounted but is not fitted. */
  hidden: boolean
  /** Another terminal is shown over this one (`ssh <saved host>`); its shell keeps running. */
  covered?: boolean
  /** Enter was pressed on this command at the local prompt; true = handled, do not run it. */
  onCommand?(command: string): boolean
  /** Goes back to the terminal below, offered when the connection fails or drops. */
  onBack?(): void
  /** Shown in the command timeline ("PowerShell 7", "me@srv:22"). */
  label?: string
  /** Environment tag of the host (prod: red frame, multi-line paste always asks). */
  tag?: HostTag | null
  onFocus(): void
  onExit(code: number | null): void
  /** A disconnected SSH pane connects again (Enter was pressed). */
  onReconnect?(): void
  onShell?(shell: string): void
  onHandle(id: string, h: PaneHandle | null): void
  /** Input typed here, while the tab broadcasts to all its panes. */
  onBroadcast?(data: string): void
  /** Bell, notifications and progress from the program. */
  onSignal?(s: PaneSignal): void
  /** Something to tell the user that does not belong in the terminal. */
  onNotice?(text: string): void
  /** Ring the pane orange while its tab broadcasts. */
  broadcasting?: boolean
}

declare global {
  interface Window {
    /** Read-only debug handle (used by e2e tests to read terminal buffers). */
    __fuyplexTerms?: Map<string, Terminal>
  }
}

/** Start failures that need words, not a code. */
const START_ERRORS: Record<string, string> = {
  SPAWN_FAILED:
    'The program could not be started. Check that it is still installed, then open the tab again.',
  FEATURE_OFF: 'This feature is switched off. Turn it on in Settings > Features.',
  OPENSSH_MISSING:
    'Windows OpenSSH (ssh.exe) was not found. Add the "OpenSSH Client" optional feature in Windows Settings, or turn off "Connect with Windows OpenSSH" for this host.',
  PROXY_UNSUPPORTED:
    'Windows OpenSSH cannot use a SOCKS or HTTP proxy here. Use a proxy command, or turn off "Connect with Windows OpenSSH" for this host.',
  PROXY_WITH_JUMP:
    'With Windows OpenSSH a SOCKS or HTTP proxy cannot be used together with jump hosts. Remove one of them, or turn off "Connect with Windows OpenSSH" for this host.'
}

/** Lines of history from which a resize waits until dragging pauses. */
const LONG_HISTORY = 20_000

export default function TerminalPane(props: Props): React.JSX.Element {
  const { id, spec, settings, fontSize, focused } = props
  const host = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const listingRef = useRef<{ refresh(): void } | null>(null)
  const fit = useRef<FitAddon | null>(null)
  const [searchTick, setSearchTick] = useState(0) // 0 = closed
  const [latency, setLatency] = useState<number | null>(null)
  const liveSession = useRef<string | null>(null)
  /** The screen from another window is being drawn at the size it had there. */
  const restoring = useRef(false)
  // Created inside the terminal effect so StrictMode's double-mount gets a fresh addon.
  const search = useRef<SearchAddon | null>(null)
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  })

  useEffect(() => {
    const el = host.current!
    const t = new Terminal(
      terminalOptions(settings, fontSize, windowsPty(spec.kind, window.fuyplex.windowsBuild))
    )
    // OSC 8 hyperlinks from programs (or a hostile server): Ctrl+click only, and main opens
    // http(s) only, so javascript:, file: or ms-* links never run.
    t.options.linkHandler = {
      activate: (e, uri) => {
        if (ctrlHeld(e) && latest.current.settings.clickableLinks) window.fuyplex.openExternal(uri)
      },
      allowNonHttpProtocols: false
    }
    const fitAddon = new FitAddon()
    t.loadAddon(fitAddon)
    // Emoji and wide characters take the width modern programs expect.
    const widthsFor = loadEmoji(t)
    // Sixel and iTerm2 inline images (image previews, plots, logos).
    if (settings.inlineImages) {
      t.loadAddon(new ImageAddon({ sixelSizeLimit: 25_000_000, storageLimit: 64 }))
    }
    const searchAddon = new SearchAddon()
    t.loadAddon(searchAddon)
    search.current = searchAddon
    t.loadAddon(
      new WebLinksAddon((e, uri) => {
        if (ctrlHeld(e) && latest.current.settings.clickableLinks) window.fuyplex.openExternal(uri)
      })
    )
    t.open(el)
    term.current = t
    // A newly created terminal has no ref during the layout effect.
    if (latest.current.focused && !latest.current.hidden && !isModalOpen()) t.focus()
    fit.current = fitAddon
    const terms = window.fuyplex.isE2E ? (window.__fuyplexTerms ??= new Map()) : null
    terms?.set(id, t)

    // Broadcast repeats what the user types or pastes, never the terminal's own
    // replies (DA, focus, mouse, colour queries) that also come through onData.
    let userInputUntil = 0
    let pasting = false
    /** The line break being sent does not run a command (Shift+Enter). */
    let softLine = false
    const markUser = (): void => {
      userInputUntil = performance.now() + 100
    }
    el.addEventListener('compositionend', markUser, true)
    t.attachCustomKeyEventHandler((e) => {
      if (isModalOpen()) return false
      if (e.type === 'keydown' || e.type === 'keypress') markUser()
      if (e.type !== 'keydown') return true
      const action = matchAction(latest.current.bindings, e)
      // Smart copy: only a bare Ctrl+C passes through as ^C without a selection;
      // other copy chords (e.g. Ctrl+Shift+C) are swallowed.
      if (action === 'term.copy' && !t.hasSelection()) return normalizeChord(e) === 'ctrl+c'
      // Full-screen programs have their own use for these keys.
      if (
        (action === 'term.prevCommand' ||
          action === 'term.nextCommand' ||
          normalizeChord(e) === 'ctrl+b') &&
        t.buffer.active.type !== 'normal'
      )
        return true
      if (action) return false
      // Shift+Enter starts a new line instead of running the text. While the tab
      // broadcasts it stays Enter: the other panes may run different programs.
      if (normalizeChord(e) === 'shift+enter' && sessionId && !latest.current.broadcasting) {
        const seq = softNewline({
          bracketedPaste: t.modes.bracketedPasteMode,
          conpty: spec.kind === 'local' && window.fuyplex.windowsBuild !== null
        })
        if (seq !== null) {
          e.preventDefault() // no keypress: xterm would send Enter for it
          softLine = true
          t.input(seq, true)
          softLine = false
          return false
        }
      }
      return true
    })

    const doFit = (): void => {
      if (latest.current.hidden || restoring.current) return
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        try {
          resizeKeepingHistory(t, () => fitAddon.fit())
        } catch {
          /* not laid out yet */
        }
      }
    }
    doFit()

    let sessionId: string | null = null
    let unregister: (() => void) | null = null
    let disposed = false
    let idleTimer: ReturnType<typeof setTimeout> | null = null

    const signal = (sg: PaneSignal): void => {
      if (!restoring.current) latest.current.onSignal?.(sg)
    }
    // Folder the shell last reported (OSC 7 or 9;9 on every prompt).
    let cwd: string | null = null
    // Long-command notice: a prompt was seen, Enter started a command, the next
    // prompt ends it. Prompts are known from the folder reports and OSC 133.
    let promptSeen = false
    // For `ssh <saved host>`: whose prompt this is and what was typed at it.
    const home = new HomePrompt()
    let typedLine: string | null = ''
    // The command that opened a shell somewhere else from this one, while it runs.
    let inside: Inside | null = null
    /** For a split of such a terminal: the command for the first prompt, until a key is used. */
    let again: { command: string; run: boolean } | null = null
    // For the next start: text of the last run, and whether anything was run since. An
    // unused terminal keeps the old text as it was, so prompts do not pile up.
    let old = restoredText.get(id)
    const continued = old !== ''
    let used = false
    let kept: string | null = null
    const parsedSub = t.onWriteParsed(() => {
      kept = null
    })
    /** Keys were typed before the prompt came: they are on its line too. */
    let ahead = false
    let lastKeyAt = 0
    /** The shell of this terminal may be back at its prompt. */
    const atHome = (): void => {
      if (!home.at) return
      inside = null
      const next = again
      again = null
      // Keys typed meanwhile are on that line: leave it to the user.
      if (next === null || ahead || !sessionId) return
      const text = next.run ? next.command + '\r' : next.command
      sentFor(text)
      if (next.run) inside = { command: next.command, cwd, typed: true }
      window.fuyplex.write(sessionId, text)
    }
    /** The text at the prompt has several lines. */
    let manyLines = false
    /** Keeps track of text that did not come from this pane's keyboard (snippet, broadcast). */
    const sentFor = (d: string): void => {
      again = null
      if (runsLine(d)) {
        used = true
        home.ran(d)
        ahead = !/[\r\n]$/.test(d)
        if (sessionId) terminalFolder.ran(sessionId)
      } else if (home.at) typedLine = typedAfter(typedLine, d)
      else ahead = true
      lastKeyAt = performance.now()
    }
    let cmdStart: number | null = null
    // Command timeline: where the prompt ended (first key after a prompt) and the entry.
    let promptAt: { row: number; col: number } | null = null
    let logged: number | null = null
    // Shells that report their prompts (OSC 7 / 9;9 / 133); others are guessed from output.
    let integrated = false
    /** The command typed at `at`: that line and the lines it wrapped onto. */
    const commandAt = (at: { row: number; col: number }): string => {
      const b = t.buffer.active
      let text = b.getLine(at.row)?.translateToString(true) ?? ''
      for (let r = at.row + 1; b.getLine(r)?.isWrapped; r++)
        text += b.getLine(r)!.translateToString(true)
      return commandFromLine(text, at.col)
    }
    let loggedAt: { row: number; col: number } | null = null
    const marks = attachCommandMarks(t)
    const prompt = (exit: number | null = null, guessed = false): void => {
      marks.finished(guessed)
      promptSeen = true
      promptAt = null
      if (logged !== null) {
        if (loggedAt) commandLog.rename(logged, commandAt(loggedAt))
        commandLog.finish(logged, Date.now(), exit)
      }
      logged = null
      loggedAt = null
      const started = cmdStart
      cmdStart = null
      const st = latest.current.settings
      if (started === null || !st.commandNotify) return
      const sec = Math.round((performance.now() - started) / 1000)
      if (sec < st.commandNotifySeconds) return
      const took = sec >= 60 ? `${Math.floor(sec / 60)} min ${sec % 60} s` : `${sec} s`
      signal({
        kind: 'attention',
        title: exit !== null && exit !== 0 ? 'Command failed' : 'Command finished',
        body: `After ${took}${exit !== null ? ` (exit code ${exit})` : ''}`
      })
    }
    /** Where typing starts at the local prompt; null: not known (the tab came from a window). */
    let homeMark: IMarker | null = null
    /** That line up to there: a server's prompt on the same line is not taken for it. */
    let homeText = ''
    const rowNow = (): number => t.buffer.active.baseY + t.buffer.active.cursorY
    const homeMoved = (): void => {
      if (home.at && homeMark?.line !== rowNow()) home.moved()
    }
    const beforeCursor = (): string => {
      const b = t.buffer.active
      return b.getLine(rowNow())?.translateToString(false, 0, b.cursorX) ?? ''
    }
    const markHome = (): void => {
      homeMark?.dispose()
      homeMark = t.registerMarker(0) ?? null
      homeText = beforeCursor()
    }
    /** What was typed since the prompt stands before the cursor: the shell has read it. */
    const typedShows = (): boolean => {
      if (!typedLine) return false
      const before = beforeCursor()
      return before.startsWith(homeText) && showsTyped(before.slice(homeText.length), typedLine)
    }
    /** A line from history or completion stands at the prompt: the shell has read the key. */
    const recalledShows = (): boolean => {
      if (ahead || typedLine !== null) return false // typed ahead: it may run by itself
      const before = beforeCursor()
      return before.startsWith(homeText) && before.slice(homeText.length).trim() !== ''
    }
    /** The local shell itself shows its prompt: nothing a server prints gets here. */
    const homePrompt = (): void => {
      typedLine = ahead ? null : ''
      manyLines = false
      atHome()
    }
    const oscs = [
      t.parser.registerOscHandler(9, (data) => {
        const m = parseOsc9(data)
        if (m?.kind === 'notify') signal({ kind: 'attention', title: '', body: m.body })
        else if (m?.kind === 'cwd') {
          cwd = m.path
          integrated = true
          prompt()
        } else if (m) signal({ kind: 'progress', state: m.state, value: m.value })
        return true
      }),
      t.parser.registerOscHandler(7, (data) => {
        const p = parseOsc7(data)
        if (p !== null) {
          cwd = p
          integrated = true
          if (sessionId) terminalFolder.report(sessionId, osc7Host(data), p)
          prompt()
        }
        return true
      }),
      // Shell integration marks (FinalTerm / VS Code / iTerm2): A prompt, D;code done.
      t.parser.registerOscHandler(133, (data) => {
        const d = /^D(?:;(-?\d+))?/.exec(data)
        integrated = true
        if (home.mark(data)) homePrompt()
        if (home.end(data)) markHome()
        home.runs(data)
        if (d) home.leave()
        if (d) prompt(d[1] !== undefined ? Number(d[1]) : null)
        else if (data.startsWith('A')) promptSeen = true
        return true
      }),
      t.parser.registerOscHandler(777, (data) => {
        const m = parseOsc777(data)
        if (m) signal({ kind: 'attention', title: m.title, body: m.body })
        return true
      }),
      // Write-only clipboard for tmux, vim and agents over SSH.
      t.parser.registerOscHandler(52, (data) => {
        const text = latest.current.settings.osc52Enabled ? parseOsc52(data) : null
        if (text !== null) navigator.clipboard.writeText(text).catch(() => {})
        return true
      })
    ]
    const highlighter = attachHighlighter(
      t,
      () => ({
        enabled: latest.current.settings.highlightEnabled,
        rules: latest.current.settings.highlightRules
      }),
      (rule, line) =>
        signal({
          kind: 'attention',
          title: `Matched ${rule.regex ? 'pattern' : `"${rule.pattern}"`}`,
          body: line.slice(0, 200)
        })
    )
    const listing = attachListingColours(t, () => {
      const st = latest.current.settings
      return {
        enabled: st.listingColors,
        palette: st.listingPalette,
        scheme: st.colorScheme,
        theme: st.theme
      }
    })
    listingRef.current = listing
    // Paths of this computer only: one printed by a server means a file over there.
    const fileLinks =
      spec.kind === 'local'
        ? attachFileLinks(
            t,
            () => latest.current.settings.clickableLinks,
            (path) => {
              if (!sessionId) return
              window.fuyplex.revealPath(sessionId, path, cwd).then(
                (ok) => {
                  if (!ok) latest.current.onNotice?.(`Not found on this computer: ${path}`)
                },
                () => latest.current.onNotice?.(`Could not show ${path}`)
              )
            }
          )
        : null
    const bellSub = t.onBell(() => signal({ kind: 'attention', title: '', body: 'Bell' }))
    const selSub = t.onSelectionChange(() => {
      if (latest.current.settings.copyOnSelect && t.hasSelection()) {
        void navigator.clipboard.writeText(t.getSelection())
      }
    })

    /** Pastes `text`, asking first when it has several lines (each would run) or looks risky. */
    const guardedPaste = async (raw: string): Promise<void> => {
      const text = sanitizePaste(raw)
      if (!text) return
      const lines = pasteLines(text)
      const prod = latest.current.tag === 'prod' && latest.current.settings.productionGuard
      // One line in an editor is only text; at a prompt it is the next command.
      const risk = lines > 0 || t.buffer.active.type === 'normal' ? riskyPaste(text) : null
      if ((lines > 0 || risk) && (latest.current.settings.pasteWarning || prod)) {
        const a = await askPaste({
          lines,
          text,
          risk,
          production: prod,
          broadcast: latest.current.broadcasting === true
        })
        if (!a.ok || disposed) return
      }
      pasting = true
      try {
        t.paste(text)
      } finally {
        pasting = false
      }
    }
    // Shift+Insert and the browser's own paste go to xterm directly; route them here too.
    const onNativePaste = (e: ClipboardEvent): void => {
      e.preventDefault()
      e.stopImmediatePropagation()
      void guardedPaste(e.clipboardData?.getData('text/plain') ?? '')
    }
    el.addEventListener('paste', onNativePaste, true)

    const outputs = new Set<(d: string) => void>()
    latest.current.onHandle(id, {
      selection: () => t.getSelection(),
      onOutput: (cb) => {
        outputs.add(cb)
        return () => outputs.delete(cb)
      },
      openSearch: () => setSearchTick((n) => n + 1),
      copy: () => {
        if (!t.hasSelection()) return false
        void navigator.clipboard.writeText(t.getSelection())
        t.clearSelection()
        return true
      },
      selectAll: () => t.selectAll(),
      scrollPages: (n) => t.scrollPages(n),
      scrollToTop: () => t.scrollToTop(),
      scrollToBottom: () => t.scrollToBottom(),
      fullScreen: () => t.buffer.active.type !== 'normal',
      jumpCommand: (dir) => {
        if (t.buffer.active.type !== 'normal') return false
        marks.jump(dir)
        return true
      },
      selectOutput: () => void marks.selectOutput(),
      paste: () => {
        void navigator.clipboard.readText().then(guardedPaste)
      },
      write: (d) => {
        if (!sessionId) return
        sentFor(d)
        window.fuyplex.write(sessionId, d)
      },
      clear: () => {
        old = ''
        kept = null
        const known = home.at && homeMark?.line === rowNow()
        t.clear() // removes the markers too
        if (known) markHome()
      },
      reset: () => {
        old = ''
        t.reset()
        t.write('\x1b[2m[fuyplex] terminal reset — press Enter to redraw the prompt\x1b[0m\r\n')
      },
      sessionId: () => sessionId,
      movable: () => !starting && !restoring.current && reconnectTimer === null,
      snapshot: () =>
        new Promise((resolve) => {
          // Behind everything that was already written.
          t.write('', () => {
            const addon = new SerializeAddon()
            t.loadAddon(addon)
            const screen = addon.serialize() + extraState(t)
            addon.dispose()
            const entry = commandLog.list().find((e) => e.id === logged)
            resolve({
              sessionId,
              shell,
              cols: t.cols,
              rows: t.rows,
              screen,
              cwd,
              integrated,
              told: sessionId ? terminalFolder.told(sessionId) : null,
              promptSeen,
              home: home.save(),
              typedLine,
              ahead,
              manyLines,
              inside,
              runningFor: cmdStart === null ? null : performance.now() - cmdStart,
              logged: entry ? { command: entry.command, cwd: entry.cwd, start: entry.start } : null
            })
          })
        }),
      history: () => (used ? (kept ??= historyText(t)) : old),
      release: () => {
        unregister?.()
        unregister = null
        sessionId = null
        if (logged !== null) commandLog.remove(logged)
        logged = null
        loggedAt = null
        liveSession.current = null
      },
      size: () => ({ cols: t.cols, rows: t.rows }),
      inside: () => inside,
      knownCwd: () => cwd,
      findLines: (q, max) => {
        const b = t.buffer.active
        const needle = q.toLowerCase()
        const out: Array<{ line: number; col: number; text: string }> = []
        for (let i = 0; i < b.length && out.length < max; i++) {
          const text = b.getLine(i)?.translateToString(true) ?? ''
          const col = text.toLowerCase().indexOf(needle)
          if (col >= 0) out.push({ line: i, col, text })
        }
        return out
      },
      reveal: (line, col, len) => {
        t.scrollToLine(Math.max(0, line - Math.floor(t.rows / 2)))
        t.select(col, line, len)
      },
      cwd: () => {
        if (cwd !== null || !sessionId) return Promise.resolve(cwd)
        // No report from the shell: ask the session (SSH looks it up on the server).
        return Promise.race([
          window.fuyplex.sessionCwd(sessionId).catch(() => null),
          new Promise<null>((r) => setTimeout(() => r(null), CWD_WAIT_MS))
        ])
      },
      text: () => {
        const b = t.buffer.active
        const out: string[] = []
        for (let i = 0; i < b.length; i++) out.push(b.getLine(i)?.translateToString(true) ?? '')
        while (out.length > 0 && out[out.length - 1] === '') out.pop()
        return out.join('\r\n') + '\r\n'
      }
    })

    // Modal state is enforced by the key handler above; gating here would also drop
    // terminal auto-replies (DSR/DA) that xterm emits on its own.
    /** The command on the local shell's prompt line, or null when that is not certain. */
    const localCommand = (): string | null => {
      const b = t.buffer.active
      if (spec.kind !== 'local' || !home.at || cmdStart !== null || b.type !== 'normal') return null
      if (manyLines) return null
      if (typedLine !== null) return typedLine
      // From history or completion: read the screen, once the last key has been echoed.
      if (performance.now() - lastKeyAt < 80) return null
      const row = b.baseY + b.cursorY
      const at = promptAt ?? { row, col: 0 }
      // Text after the cursor may be a suggestion, and a cursor further down means several
      // lines: neither is certain to be the command.
      if (b.getLine(row)?.translateToString(true, b.cursorX).trim()) return null
      if (b.getLine(row + 1)?.isWrapped) return null
      for (let r = at.row + 1; r <= row; r++) if (!b.getLine(r)?.isWrapped) return null
      return commandAt(ahead ? { row: at.row, col: 0 } : at)
    }
    /** Where the text at the prompt starts; some may be there already (`again`). */
    const lineStart = (): { row: number; col: number } => {
      const b = t.buffer.active
      const at = b.baseY + b.cursorY
      const cell = Math.max(0, at * t.cols + b.cursorX - (home.at ? (typedLine ?? '').length : 0))
      return { row: Math.floor(cell / t.cols), col: cell % t.cols }
    }
    const dataSub = t.onData((d) => {
      const typed = pasting || performance.now() < userInputUntil
      const first = lineStart()
      if (typed && home.at && typedShows()) home.echoed()
      if (d === '\r' && typed && !pasting && !softLine && sessionId) {
        const command = localCommand()
        if (command && recalledShows()) home.echoed()
        if (
          command &&
          home.sure &&
          !latest.current.broadcasting &&
          latest.current.onCommand?.(command)
        ) {
          window.fuyplex.write(sessionId, '\x03') // drops the line; the prompt comes back
          home.leave()
          ahead = false
          return
        }
        const opens = command === null ? null : reopens(command)
        if (opens !== null) inside = { command: opens, cwd, typed: typedLine !== null && home.sure }
      }
      if (typed) {
        again = null
        if (softLine || (d !== '\r' && /[\r\n]/.test(d))) manyLines = true
        // Also when the shell may take it as text only: its next prompt tells.
        if (softLine || runsLine(d)) {
          home.ran(softLine ? '\r' : d)
          ahead = softLine || !/[\r\n]$/.test(d)
        } else if (home.at) typedLine = typedAfter(typedLine, d)
        else ahead = true
        lastKeyAt = performance.now()
      }
      if (sessionId) window.fuyplex.write(sessionId, d)
      if (sessionId && d.includes('\r')) {
        used = true
        terminalFolder.ran(sessionId)
      }
      // Enter typed at a prompt starts timing a command.
      const b = t.buffer.active
      if (
        typed &&
        promptSeen &&
        cmdStart === null &&
        b.type === 'normal' &&
        promptAt === null &&
        d !== '\r'
      )
        promptAt = first
      if (
        typed &&
        promptSeen &&
        cmdStart === null &&
        !softLine &&
        d.includes('\r') &&
        b.type === 'normal'
      ) {
        cmdStart = performance.now()
        const at = promptAt ?? first
        marks.started(at.row)
        if (latest.current.settings.commandTimeline) {
          const entry = commandLog.start({
            paneId: id,
            where: latest.current.label ?? '',
            command: commandAt(at) || '…',
            cwd,
            start: Date.now()
          })
          logged = entry
          loggedAt = at
          // Read it again once the shell has echoed what was typed.
          setTimeout(() => {
            if (logged === entry) commandLog.rename(entry, commandAt(at))
          }, 200)
        }
        promptAt = null
      }
      // Keys in a disconnected pane (Enter to connect again) are not for the other panes.
      if (
        sessionId &&
        latest.current.broadcasting &&
        (pasting || performance.now() < userInputUntil)
      ) {
        latest.current.onBroadcast?.(d)
      }
    })
    // Both: a command can start and come back up before the cursor is looked at again.
    const moveSubs = [t.onLineFeed(homeMoved), t.onCursorMove(homeMoved)]
    const resizeSub = t.onResize(({ cols, rows }) => {
      if (sessionId) window.fuyplex.resize(sessionId, cols, rows)
    })
    // A new width rewraps the whole history. With a long one that takes a noticeable
    // moment, so while a divider or the window is dragged it waits for a pause.
    let fitTimer: ReturnType<typeof setTimeout> | null = null
    const ro = new ResizeObserver(() => {
      if (fitTimer) clearTimeout(fitTimer)
      fitTimer = null
      if (t.buffer.normal.length < LONG_HISTORY) return doFit()
      fitTimer = setTimeout(doFit, 120)
    })
    ro.observe(el)

    // SSH only: an unexpected drop (code null) after a stable connection reconnects.
    let connectedAt = Infinity
    let retries = 0
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    const MAX_RETRIES = 5

    /** A failed or dropped SSH pane stays open: say how to go on from here. */
    const offerReconnect = (code: number | null, quiet = false): void => {
      if (spec.kind !== 'ssh' || code !== null) return
      if (!quiet)
        t.write(
          `\x1b[2m[fuyplex] press Enter to connect again, ${latest.current.onBack ? 'Esc to go back to the local terminal' : 'Ctrl+W to close'}\x1b[0m\r\n`
        )
      const sub = t.onData((d) => {
        // Asked now: the terminal below may have ended since.
        const back = latest.current.onBack
        if (d === '\x1b' && back) {
          sub.dispose()
          return back()
        }
        if (d !== '\r') return
        sub.dispose()
        // Not the first connect any more: a workspace pane's command is not typed again.
        retries = 1
        latest.current.onReconnect?.()
        start()
      })
    }

    const handleExit = (code: number | null): void => {
      if (disposed) return
      const canReconnect =
        spec.kind === 'ssh' &&
        latest.current.settings.autoReconnect &&
        code === null &&
        performance.now() - connectedAt > 4000 &&
        retries < MAX_RETRIES
      if (!canReconnect) {
        latest.current.onExit(code)
        offerReconnect(code)
        return
      }
      retries++
      const delay = Math.min(2 + retries, 8)
      t.write(
        `\r\n\x1b[33m[fuyplex] connection lost — reconnecting in ${delay}s (attempt ${retries}/${MAX_RETRIES}; press a key to cancel)\x1b[0m\r\n`
      )
      const keySub = t.onData(() => stop(true))
      const stop = (cancelled: boolean): void => {
        keySub.dispose()
        if (reconnectTimer) clearTimeout(reconnectTimer)
        reconnectTimer = null
        if (cancelled) {
          t.write('\x1b[2m[fuyplex] reconnect cancelled\x1b[0m\r\n')
          latest.current.onExit(null)
          offerReconnect(null)
        }
      }
      reconnectTimer = setTimeout(() => {
        keySub.dispose()
        reconnectTimer = null
        t.write('\x1b[2m[fuyplex] reconnecting…\x1b[0m\r\n')
        start()
      }, delay * 1000)
    }

    let started = false
    /** A session was asked for and has not answered yet. */
    let starting = false
    let shell: string | undefined

    /** Shows session `sid` in this terminal. */
    const attach = (sid: string): void => {
      sessionId = sid
      liveSession.current = sid
      connectedAt = performance.now()
      unregister = registerSession(sid, {
        data: (d, shown) => {
          t.write(d, shown)
          for (const cb of outputs) cb(d)
          if (!integrated) {
            if (idleTimer) clearTimeout(idleTimer)
            idleTimer = setTimeout(() => {
              const b = t.buffer.active
              if (b.type !== 'normal') return
              const line = b.getLine(b.baseY + b.cursorY)?.translateToString(true) ?? ''
              if (looksLikePrompt(line) && (cmdStart !== null || !promptSeen)) prompt(null, true)
            }, 250)
          }
        },
        exit: (code) => {
          terminalFolder.forget(sid)
          sessionId = null
          liveSession.current = null
          unregister = null
          handleExit(code)
        }
      })
    }

    /** Continues a terminal from another window: its screen first, then its session. */
    const resume = (m: MovedTerminal): void => {
      started = true
      used = true
      shell = m.shell
      if (spec.kind === 'local' && window.fuyplex.windowsBuild !== null && shell) widthsFor(shell)
      restoring.current = true
      t.resize(m.cols, m.rows)
      t.write(m.screen, () => {
        if (disposed) return
        highlighter.markRead()
        restoring.current = false
        movedTerminals.connected(id)
        cwd = m.cwd
        integrated = m.integrated
        promptSeen = m.promptSeen
        home.restore(m.home)
        typedLine = m.typedLine
        ahead = m.ahead
        manyLines = m.manyLines
        inside = m.inside
        cmdStart = m.runningFor === null ? null : performance.now() - m.runningFor
        if (m.logged)
          logged = commandLog.start({
            ...m.logged,
            paneId: id,
            where: latest.current.label ?? ''
          })
        if (m.sessionId) {
          attach(m.sessionId)
          if (m.told) terminalFolder.report(m.sessionId, m.told.host, m.told.path)
          window.fuyplex.tabClaim([m.sessionId])
        } else offerReconnect(null, true)
        doFit()
        if (m.sessionId) window.fuyplex.resize(m.sessionId, t.cols, t.rows)
      })
    }

    const start = (): void => {
      starting = true
      const created: Promise<{ id: string; shell?: string; promptKey?: string }> =
        spec.kind === 'attach'
          ? window.fuyplex.attachListener(spec.connId, t.cols, t.rows)
          : spec.kind === 'container'
            ? window.fuyplex.createContainer(spec.target, t.cols, t.rows, spec.startIn)
            : spec.kind === 'local'
              ? window.fuyplex.createLocal(
                  t.cols,
                  t.rows,
                  spec.shell,
                  spec.startIn,
                  spec.admin,
                  continued
                )
              : window.fuyplex.createSsh(
                  spec.spec,
                  t.cols,
                  t.rows,
                  spec.startIn,
                  // Only the first time: a reconnect is a connection of its own.
                  started ? undefined : spec.from,
                  started || continued
                )
      started = true
      created.then(
        (res) => {
          starting = false
          const sid = res.id
          if (disposed) {
            window.fuyplex.close(sid)
            return
          }
          restoredText.done(id)
          shell = res.shell
          home.start(res.promptKey)
          if (spec.kind === 'local' && window.fuyplex.windowsBuild !== null) widthsFor(res.shell)
          attach(sid)
          if (res.shell) latest.current.onShell?.(res.shell)
          window.fuyplex.resize(sid, t.cols, t.rows)
          // A workspace pane's command, typed as if by the user (first connect only).
          if (
            retries === 0 &&
            latest.current.spec.kind !== 'attach' &&
            latest.current.spec.kind !== 'container'
          ) {
            const run = latest.current.spec.run
            const send = (d: string): void => {
              sentFor(d)
              window.fuyplex.write(sid, d)
            }
            if (run) send(run.replace(/\r?\n/g, '\r') + '\r')
            if (latest.current.spec.kind === 'local') again = latest.current.spec.again ?? null
            const typed = 'typed' in latest.current.spec ? latest.current.spec.typed : undefined
            if (typed) send(typed.replace(/[\r\n]/g, ' '))
          }
        },
        (err: unknown) => {
          starting = false
          if (disposed) return
          const code = err instanceof Error ? err.message : 'ERROR'
          t.write(
            `\r\n\x1b[31m[fuyplex] could not start session: ${policyMessage(code) ?? START_ERRORS[code] ?? code}\x1b[0m\r\n`
          )
          handleExit(null)
        }
      )
    }
    const moved = movedTerminals.use(id)
    if (moved) resume(moved)
    else {
      if (continued)
        t.write(`${old}\x1b[0m\r\n\x1b[2m[fuyplex] restored from the last run\x1b[0m\r\n`, () => {
          if (!disposed) highlighter.markRead()
        })
      start()
    }

    return () => {
      disposed = true
      restoring.current = false
      if (moved) movedTerminals.dropped(id, (sid) => window.fuyplex.close(sid))
      if (idleTimer) clearTimeout(idleTimer)
      if (reconnectTimer) clearTimeout(reconnectTimer)
      ro.disconnect()
      if (fitTimer) clearTimeout(fitTimer)
      el.removeEventListener('paste', onNativePaste, true)
      el.removeEventListener('compositionend', markUser, true)
      dataSub.dispose()
      parsedSub.dispose()
      bellSub.dispose()
      highlighter.dispose()
      listing.dispose()
      marks.dispose()
      fileLinks?.dispose()
      listingRef.current = null
      selSub.dispose()
      oscs.forEach((o) => o.dispose())
      resizeSub.dispose()
      moveSubs.forEach((s) => s.dispose())
      unregister?.()
      if (sessionId) window.fuyplex.close(sessionId)
      latest.current.onHandle(id, null)
      terms?.delete(id)
      t.dispose()
      term.current = null
      search.current = null
      fit.current = null
    }
    // Session is bound to the pane's lifetime; settings changes are applied below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id])

  useEffect(() => {
    const t = term.current
    if (!t) return
    Object.assign(t.options, lookOptions(settings, fontSize))
    listingRef.current?.refresh()
    if (latest.current.hidden || restoring.current) return
    if (host.current && host.current.clientWidth > 0)
      resizeKeepingHistory(t, () => fit.current?.fit())
  }, [fontSize, settings])

  // GPU (WebGL) renderer; switched live. Falls back to the DOM renderer when WebGL fails.
  const gpu = settings.gpuAcceleration
  useEffect(() => {
    const t = term.current
    if (!t || !gpu) return
    let gl: WebglAddon | null = null
    try {
      gl = new WebglAddon()
      gl.onContextLoss(() => {
        gl?.dispose()
        gl = null
      })
      t.loadAddon(gl)
    } catch {
      gl = null // DOM renderer fallback
    }
    return () => {
      try {
        gl?.dispose()
      } catch {
        /* already disposed with the terminal */
      }
    }
  }, [gpu, id])

  // Refit when a zoomed sibling is restored (its size may have changed meanwhile).
  useEffect(() => {
    const el = host.current
    const t = term.current
    if (!t || props.hidden || restoring.current) return
    if (el && el.clientWidth > 0 && el.clientHeight > 0)
      resizeKeepingHistory(t, () => fit.current?.fit())
  }, [props.hidden])

  // Returning from an SSH overlay must restore input before the uncovered pane
  // can receive its first key, rather than waiting for a passive effect.
  useLayoutEffect(() => {
    if (focused && !props.hidden && !isModalOpen()) term.current?.focus()
  }, [focused, props.hidden])

  const closeSearch = (): void => {
    setSearchTick(0)
    term.current?.focus()
  }

  // SSH round trip, shown in the corner while the pane is visible (Settings > Features).
  const showLatency = spec.kind === 'ssh' && settings.latencyIndicator && !props.hidden
  useEffect(() => {
    if (!showLatency) return
    let stop = false
    const probe = (): void => {
      const id = liveSession.current
      if (!id) return setLatency(null)
      window.fuyplex.sessionLatency(id).then(
        (ms) => !stop && setLatency(ms),
        () => !stop && setLatency(null)
      )
    }
    const end = pollVisible(probe, 5000)
    return () => {
      stop = true
      end()
    }
  }, [showLatency])

  return (
    <>
      {showLatency && latency !== null && (
        <div
          className={'latency-badge ' + (latency < 80 ? 'good' : latency < 200 ? 'fair' : 'poor')}
          role="status"
          aria-label={`Round trip ${latency} ms`}
          title="Round trip to the server (SSH keepalive)"
        >
          <span className="latency-dot" />
          {latency} ms
        </div>
      )}
      <div
        className={
          'terminal-host' +
          (props.broadcasting ? ' broadcasting' : '') +
          (props.tag === 'prod' ? ' tag-prod' : '') +
          (props.covered ? ' covered' : '')
        }
        ref={host}
        style={{ background: xtermTheme(settings.colorScheme, settings.theme).background }}
        onMouseDown={props.onFocus}
      />
      {searchTick > 0 && !props.covered && (
        <SearchBar search={search} focusTick={searchTick} onClose={closeSearch} />
      )}
    </>
  )
}
