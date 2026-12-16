import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebglAddon } from '@xterm/addon-webgl'
import { licenseMessage } from '../licenseText'
import { commandFromLine, commandLog, looksLikePrompt } from '../commandLog'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { SearchAddon } from '@xterm/addon-search'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { ImageAddon } from '@xterm/addon-image'
import '@xterm/xterm/css/xterm.css'
import { matchAction, normalizeChord, type Action } from '../keys/keybindings'
import { registerSession } from '../sessionRouter'
import { isModalOpen } from '../modal'
import { askPaste } from '../pasteAsk'
import type { HostTag, Settings } from '../../../shared/types'
import type { TerminalSpec } from '../useWorkspace'
import SearchBar from './SearchBar'
import { lookOptions, terminalOptions, windowsPty, xtermTheme } from '../terminalTheme'
import { attachHighlighter } from '../highlight'
import { attachListingColours } from '../listingColours'
import {
  parseOsc52,
  parseOsc7,
  parseOsc777,
  parseOsc9,
  pasteLines,
  sanitizePaste,
  type Osc9
} from '../osc'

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
  /** Current terminal size in cells. */
  size(): { cols: number; rows: number }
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
    'Windows could not start this program. Check that it is still installed, then open the tab again.',
  OPENSSH_MISSING:
    'Windows OpenSSH (ssh.exe) was not found. Add the "OpenSSH Client" optional feature in Windows Settings, or turn off "Connect with Windows OpenSSH" for this host.',
  PROXY_UNSUPPORTED:
    'Windows OpenSSH cannot use a SOCKS or HTTP proxy here. Use a proxy command, or turn off "Connect with Windows OpenSSH" for this host.',
  PROXY_WITH_JUMP:
    'With Windows OpenSSH a SOCKS or HTTP proxy cannot be used together with jump hosts. Remove one of them, or turn off "Connect with Windows OpenSSH" for this host.'
}

export default function TerminalPane(props: Props): React.JSX.Element {
  const { id, spec, settings, fontSize, focused } = props
  const host = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal | null>(null)
  const listingRef = useRef<{ refresh(): void } | null>(null)
  const fit = useRef<FitAddon | null>(null)
  const [searchTick, setSearchTick] = useState(0) // 0 = closed
  const [latency, setLatency] = useState<number | null>(null)
  const liveSession = useRef<string | null>(null)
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
        if (e.ctrlKey && latest.current.settings.clickableLinks) window.fuyplex.openExternal(uri)
      },
      allowNonHttpProtocols: false
    }
    const fitAddon = new FitAddon()
    t.loadAddon(fitAddon)
    // Emoji and wide characters take the width modern programs expect.
    t.loadAddon(new Unicode11Addon())
    t.unicode.activeVersion = '11'
    // Sixel and iTerm2 inline images (image previews, plots, logos).
    if (settings.inlineImages) {
      t.loadAddon(new ImageAddon({ sixelSizeLimit: 25_000_000, storageLimit: 64 }))
    }
    const searchAddon = new SearchAddon()
    t.loadAddon(searchAddon)
    search.current = searchAddon
    t.loadAddon(
      new WebLinksAddon((e, uri) => {
        if (e.ctrlKey && latest.current.settings.clickableLinks) window.fuyplex.openExternal(uri)
      })
    )
    t.open(el)
    term.current = t
    fit.current = fitAddon
    const terms = window.fuyplex.isE2E ? (window.__fuyplexTerms ??= new Map()) : null
    terms?.set(id, t)

    // Broadcast repeats what the user types or pastes, never the terminal's own
    // replies (DA, focus, mouse, colour queries) that also come through onData.
    let userInputUntil = 0
    let pasting = false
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
      return !action
    })

    const doFit = (): void => {
      if (latest.current.hidden) return
      if (el.clientWidth > 0 && el.clientHeight > 0) {
        try {
          fitAddon.fit()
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

    const signal = (sg: PaneSignal): void => latest.current.onSignal?.(sg)
    // Folder the shell last reported (OSC 7 or 9;9 on every prompt).
    let cwd: string | null = null
    // Long-command notice: a prompt was seen, Enter started a command, the next
    // prompt ends it. Prompts are known from the folder reports and OSC 133.
    let promptSeen = false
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
    const prompt = (exit: number | null = null): void => {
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
          prompt()
        }
        return true
      }),
      // Shell integration marks (FinalTerm / VS Code / iTerm2): A prompt, D;code done.
      t.parser.registerOscHandler(133, (data) => {
        const d = /^D(?:;(-?\d+))?/.exec(data)
        integrated = true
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
    const bellSub = t.onBell(() => signal({ kind: 'attention', title: '', body: 'Bell' }))
    const selSub = t.onSelectionChange(() => {
      if (latest.current.settings.copyOnSelect && t.hasSelection()) {
        void navigator.clipboard.writeText(t.getSelection())
      }
    })

    /** Pastes `text`, asking first when it has several lines (each would run as a command). */
    const guardedPaste = async (raw: string): Promise<void> => {
      const text = sanitizePaste(raw)
      if (!text) return
      const lines = pasteLines(text)
      const prod = latest.current.tag === 'prod' && latest.current.settings.productionGuard
      if (lines > 0 && (latest.current.settings.pasteWarning || prod)) {
        const a = await askPaste({
          lines,
          text,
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
      paste: () => {
        void navigator.clipboard.readText().then(guardedPaste)
      },
      write: (d) => {
        if (sessionId) window.fuyplex.write(sessionId, d)
      },
      clear: () => t.clear(),
      reset: () => {
        t.reset()
        t.write('\x1b[2m[fuyplex] terminal reset — press Enter to redraw the prompt\x1b[0m\r\n')
      },
      sessionId: () => sessionId,
      size: () => ({ cols: t.cols, rows: t.rows }),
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
    const dataSub = t.onData((d) => {
      if (sessionId) window.fuyplex.write(sessionId, d)
      // Enter typed at a prompt starts timing a command.
      const typed = pasting || performance.now() < userInputUntil
      const b = t.buffer.active
      if (
        typed &&
        promptSeen &&
        cmdStart === null &&
        b.type === 'normal' &&
        promptAt === null &&
        d !== '\r'
      )
        promptAt = { row: b.baseY + b.cursorY, col: b.cursorX }
      if (typed && promptSeen && cmdStart === null && d.includes('\r') && b.type === 'normal') {
        cmdStart = performance.now()
        const at = promptAt ?? { row: b.baseY + b.cursorY, col: b.cursorX }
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
    const resizeSub = t.onResize(({ cols, rows }) => {
      if (sessionId) window.fuyplex.resize(sessionId, cols, rows)
    })
    const ro = new ResizeObserver(doFit)
    ro.observe(el)

    // SSH only: an unexpected drop (code null) after a stable connection reconnects.
    let connectedAt = Infinity
    let retries = 0
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    const MAX_RETRIES = 5

    /** A failed or dropped SSH pane stays open: say how to go on from here. */
    const offerReconnect = (code: number | null): void => {
      if (spec.kind !== 'ssh' || code !== null) return
      t.write('\x1b[2m[fuyplex] press Enter to connect again, Ctrl+W to close\x1b[0m\r\n')
      const sub = t.onData((d) => {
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

    const start = (): void => {
      const created: Promise<{ id: string; shell?: string }> =
        spec.kind === 'attach'
          ? window.fuyplex.attachListener(spec.connId, t.cols, t.rows)
          : spec.kind === 'container'
            ? window.fuyplex.createContainer(spec.target, t.cols, t.rows)
            : spec.kind === 'local'
              ? window.fuyplex.createLocal(t.cols, t.rows, spec.shell, spec.startIn, spec.admin)
              : window.fuyplex.createSsh(spec.spec, t.cols, t.rows, spec.startIn)
      created.then(
        (res) => {
          const sid = res.id
          if (disposed) {
            window.fuyplex.close(sid)
            return
          }
          sessionId = sid
          liveSession.current = sid
          connectedAt = performance.now()
          unregister = registerSession(sid, {
            data: (d) => {
              t.write(d)
              for (const cb of outputs) cb(d)
              if (!integrated) {
                if (idleTimer) clearTimeout(idleTimer)
                idleTimer = setTimeout(() => {
                  const b = t.buffer.active
                  if (b.type !== 'normal') return
                  const line = b.getLine(b.baseY + b.cursorY)?.translateToString(true) ?? ''
                  if (looksLikePrompt(line) && (cmdStart !== null || !promptSeen)) prompt(null)
                }, 250)
              }
            },
            exit: (code) => {
              sessionId = null
              liveSession.current = null
              unregister = null
              handleExit(code)
            }
          })
          if (res.shell) latest.current.onShell?.(res.shell)
          window.fuyplex.resize(sid, t.cols, t.rows)
          // A workspace pane's command, typed as if by the user (first connect only).
          if (
            retries === 0 &&
            latest.current.spec.kind !== 'attach' &&
            latest.current.spec.kind !== 'container'
          ) {
            const run = latest.current.spec.run
            if (run) window.fuyplex.write(sid, run.replace(/\r?\n/g, '\r') + '\r')
            const typed = 'typed' in latest.current.spec ? latest.current.spec.typed : undefined
            if (typed) window.fuyplex.write(sid, typed.replace(/[\r\n]/g, ' '))
          }
        },
        (err: unknown) => {
          if (disposed) return
          const code = err instanceof Error ? err.message : 'ERROR'
          t.write(
            `\r\n\x1b[31m[fuyplex] could not start session: ${licenseMessage(code) ?? START_ERRORS[code] ?? code}\x1b[0m\r\n`
          )
          handleExit(null)
        }
      )
    }
    start()

    return () => {
      disposed = true
      if (idleTimer) clearTimeout(idleTimer)
      if (reconnectTimer) clearTimeout(reconnectTimer)
      ro.disconnect()
      el.removeEventListener('paste', onNativePaste, true)
      el.removeEventListener('compositionend', markUser, true)
      dataSub.dispose()
      bellSub.dispose()
      highlighter.dispose()
      listing.dispose()
      listingRef.current = null
      selSub.dispose()
      oscs.forEach((o) => o.dispose())
      resizeSub.dispose()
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
    if (!latest.current.hidden && host.current && host.current.clientWidth > 0) fit.current?.fit()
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
    if (!props.hidden && el && el.clientWidth > 0 && el.clientHeight > 0) fit.current?.fit()
  }, [props.hidden])

  useEffect(() => {
    if (focused) term.current?.focus()
  }, [focused])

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
    probe()
    const t = setInterval(probe, 5000)
    return () => {
      stop = true
      clearInterval(t)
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
          (props.tag === 'prod' ? ' tag-prod' : '')
        }
        ref={host}
        style={{ background: xtermTheme(settings.colorScheme, settings.theme).background }}
        onMouseDown={props.onFocus}
      />
      {searchTick > 0 && <SearchBar search={search} focusTick={searchTick} onClose={closeSearch} />}
    </>
  )
}
