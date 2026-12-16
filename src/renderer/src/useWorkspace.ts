import { containerTitle, type ContainerTarget } from '../../shared/containers'
import { useCallback, useEffect, useReducer, useRef, useState } from 'react'
import type { Dispatch } from 'react'
import { MAX_TAB_TITLE, tabsReducer, type TabsAction, type TabsState } from './layout/tabs'
import { leaves, type PaneId } from './layout/splitTree'
import { DISCONNECTED } from './layout/tabIcon'
import { matchAction, type Action } from './keys/keybindings'
import { focusActiveTerminal, isModalOpen, isRecording } from './modal'
import type { PaneHandle, PaneSignal } from './components/TerminalPane'
import {
  ADMIN_ACTIONS,
  ADMIN_DECLINED_EXIT,
  SHELL_ACTIONS,
  shellForAction,
  shellForAdminAction
} from '../../shared/shells'
import type { Settings, ShellId, ShellInfo } from '../../shared/types'
import type { Source } from './components/sftp/source'
import { withFreshIds, type Snapshot } from '../../shared/snapshot'
import { fromSaved, takeSnapshot } from './layout/saved'

/** `shell` omitted = the default shell from Settings. */
/** `startIn`: folder a split inherits from the pane it was split from. */
/** `run`: typed into the terminal once it starts (workspace templates). */
export type PaneSpec =
  | {
      kind: 'local'
      shell?: ShellId
      startIn?: string
      run?: string
      typed?: string
      /** As administrator inside the tab (after UAC); never saved or restored. */
      admin?: boolean
    }
  | { kind: 'ssh'; spec: { hostId: string } | { target: string }; startIn?: string; run?: string }
  | { kind: 'sftp'; source: Exclude<Source, { kind: 'local' }> }
  | { kind: 'logs' }
  | { kind: 'project' }
  | { kind: 'attach'; connId: string; title: string }
  /** A shell in a Docker container or Kubernetes pod (not restored: containers come and go). */
  | { kind: 'container'; target: ContainerTarget }

/** Panes that run a terminal session. */
export type TerminalSpec = Exclude<
  PaneSpec,
  { kind: 'sftp' } | { kind: 'logs' } | { kind: 'project' }
>
/** A caught reverse shell: open it as a tab (not restorable). */
export interface AttachSpec {
  kind: 'attach'
  connId: string
  title: string
}

export type OpenWhere = 'tab' | 'splitRight'

export interface FoundLine {
  tabId: string
  tabTitle: string
  paneId: PaneId
  line: number
  col: number
  text: string
}

/** Most matches listed by "Find in all terminals". */
const MAX_FOUND = 500

const RESIZE_STEP = 0.05
/** A tab shows at most one desktop notification this often. */
const TOAST_EVERY_MS = 5000
const MIN_FONT = 8
const MAX_FONT = 32
/** Destructive or toggling actions that must not fire on key auto-repeat. */
const NO_REPEAT = new Set<Action>([
  'pane.openSftp',
  'host.new',
  'logs.open',
  'project.open',
  'evidence.add',
  'tab.new',
  ...(Object.keys(SHELL_ACTIONS) as Action[]),
  ...(Object.keys(ADMIN_ACTIONS) as Action[]),
  'pane.close',
  'tab.close',
  'tab.rename',
  'window.toggleFullscreen',
  'pane.toggleZoom'
])

const EMPTY: TabsState = { tabs: [], active: null }

export function shellTitle(shell: string | null): string {
  if (!shell) return 'PowerShell'
  const parts = shell.split(/[\\/]/)
  const name = (parts.pop() ?? '').replace(/\.exe$/i, '')
  const lower = name.toLowerCase()
  if (!name || lower === 'powershell') return 'PowerShell'
  if (lower === 'pwsh') return 'PowerShell 7'
  if (lower === 'wsl') return 'WSL'
  if (lower === 'bash' && parts.some((p) => p.toLowerCase() === 'git')) return 'Git Bash'
  return name
}

export interface Workspace {
  state: TabsState
  specs: Map<PaneId, PaneSpec>
  fontSize: number
  dispatch: Dispatch<TabsAction>
  /** Open a pane in a new tab or split the focused pane to the right. `title` overrides the tab title. */
  openPane(spec: PaneSpec, where: OpenWhere, title?: string): void
  onPaneExit(paneId: PaneId, code: number | null): void
  /** Takes the disconnected mark off the pane's tab. */
  onPaneReconnect(paneId: PaneId): void
  /** The shell a local pane actually started; retitles a single-pane tab to match. */
  onPaneShell(paneId: PaneId, shell: string): void
  setHandle(id: PaneId, h: PaneHandle | null): void
  /** Tabs typing into all their panes at once. */
  broadcast: ReadonlySet<string>
  /** Tabs that rang the bell or sent a notification while not looked at. */
  attention: ReadonlySet<string>
  /** OSC 9;4 progress per tab. */
  progress: ReadonlyMap<string, { state: string; value: number | null }>
  onPaneSignal(paneId: PaneId, s: PaneSignal): void
  onPaneBroadcast(paneId: PaneId, data: string): void
  /** Types into the focused pane of the active tab (and its siblings while broadcasting). */
  typeIntoFocused(data: string): void
  /** The focused pane of the active tab (a terminal or another kind), or null. */
  focusedHandle(): PaneHandle | null
  runAction(action: Action): void
  /** The open tabs (layout, connections, folders) for the session file; commands are left out. */
  snapshot(): Snapshot
  /** The same for a workspace: panes opened from one keep their command. */
  layoutSnapshot(): Snapshot
  /** Opens saved tabs next to the current ones. */
  openSnapshot(s: Snapshot): void
  /** Matches of `q` in every open terminal, tab by tab. */
  searchAll(q: string): FoundLine[]
  /** Shows a match: its tab, its pane, the line selected. */
  reveal(f: FoundLine, len: number): void
  /** Tab whose title is being edited inline, or null. */
  renaming: string | null
  startRename(tabId: string): void
  /** Save `title` (trimmed, 1-60 chars) or cancel with null; focus returns to the terminal. */
  finishRename(tabId: string, title: string | null): void
}

export interface UiActions {
  openPalette(): void
  toggleSidebar(): void
  openSettings(): void
  /** Opens the host editor for a new host. */
  newHost(): void
  /** Opens the local AI dialog for the focused terminal. */
  openAi(): void
  openTunnels(): void
  openTimeline(): void
  /** Keeps the focused terminal's selection as evidence of the active project. */
  addEvidence(): void
  /** Keeps a screenshot of the focused terminal as evidence. */
  addScreenshot(): void
  /** Opens the reverse-shell listener dialog. */
  openListeners(): void
  /** A short notice at the bottom of the window. */
  toast(text: string): void
  /** Opens "Find in all terminals". */
  openFindAll(): void
  startTour(): void
  /** Installed terminal types, for the per-type new-tab actions. */
  shells: ShellInfo[]
}

export function useWorkspace(
  settings: Settings,
  bindings: Record<string, Action>,
  ui: UiActions
): Workspace {
  const [state, dispatch] = useReducer(tabsReducer, EMPTY)
  const [specs, setSpecs] = useState<Map<PaneId, PaneSpec>>(new Map())
  const [fontSize, setFontSize] = useState(settings.fontSize)
  const [renaming, setRenaming] = useState<string | null>(null)
  // The field's blur fires after Enter/Escape already finished (focus moves to the
  // terminal); this ref makes that late call a no-op so Escape stays a cancel.
  const renamingRef = useRef<string | null>(null)
  const [broadcast, setBroadcast] = useState<ReadonlySet<string>>(new Set())
  const [attention, setAttention] = useState<ReadonlySet<string>>(new Set())
  const [progress, setProgress] = useState<
    ReadonlyMap<string, { state: string; value: number | null }>
  >(new Map())
  // Saved size changed: it replaces any session zoom override.
  const [savedSize, setSavedSize] = useState(settings.fontSize)
  if (savedSize !== settings.fontSize) {
    setSavedSize(settings.fontSize)
    setFontSize(settings.fontSize)
  }
  const stateRef = useRef(state)
  const handles = useRef(new Map<PaneId, PaneHandle>())
  const started = useRef(false)
  const bindingsRef = useRef(bindings)
  const fontRef = useRef(fontSize)
  const uiRef = useRef(ui)
  const settingsRef = useRef(settings)
  /** Last desktop notification per tab (one per TOAST_EVERY_MS at most). */
  const lastToast = useRef(new Map<string, number>())
  const broadcastRef = useRef<ReadonlySet<string>>(new Set())
  const specsRef = useRef(specs)
  useEffect(() => {
    uiRef.current = ui
    settingsRef.current = settings
    broadcastRef.current = broadcast
    specsRef.current = specs
    stateRef.current = state
    bindingsRef.current = bindings
    fontRef.current = fontSize
  })

  const openPane = useCallback(
    (spec: PaneSpec, where: OpenWhere, title?: string): void => {
      const paneId = crypto.randomUUID()
      setSpecs((m) => new Map(m).set(paneId, spec))
      const cur = stateRef.current
      if (where === 'splitRight' && cur.active !== null) {
        dispatch({ type: 'split', dir: 'row', newId: paneId })
        return
      }
      const tabId = crypto.randomUUID()
      const tabTitle =
        title ??
        (spec.kind === 'local'
          ? shellTitle(
              (spec.shell && uiRef.current.shells.find((s) => s.id === spec.shell)?.value) ||
                uiRef.current.shells.find((s) => s.id === settings.shell)?.value ||
                settings.shell
            ) + (spec.admin ? ' (Admin)' : '')
          : spec.kind === 'sftp'
            ? spec.source.kind === 'session'
              ? `${spec.source.title} — SFTP`
              : 'SFTP'
            : spec.kind === 'logs'
              ? 'Logs'
              : spec.kind === 'project'
                ? 'Project'
                : spec.kind === 'attach'
                  ? spec.title
                  : spec.kind === 'container'
                    ? containerTitle(spec.target)
                    : 'target' in spec.spec
                      ? spec.spec.target
                      : 'ssh')
      dispatch({
        type: 'open',
        tab: {
          id: tabId,
          title: tabTitle,
          root: { kind: 'leaf', id: paneId },
          focused: paneId,
          zoomed: null,
          userTitle: false
        }
      })
      const hostId =
        spec.kind === 'sftp'
          ? spec.source.kind === 'ssh'
            ? spec.source.hostId
            : null
          : spec.kind === 'ssh' && 'hostId' in spec.spec
            ? spec.spec.hostId
            : null
      if (title === undefined && hostId !== null) {
        void window.fuyplex.listHosts().then((hosts) => {
          const h = hosts.find((x) => x.id === hostId)
          const name = h ? (spec.kind === 'sftp' ? `${h.name} — SFTP` : h.name) : null
          if (name) dispatch({ type: 'rename', id: tabId, title: name })
        })
      }
    },
    [settings]
  )

  const openSnapshot = useCallback((snap: Snapshot): void => {
    const s = withFreshIds(snap, () => crypto.randomUUID())
    const add = new Map<PaneId, PaneSpec>()
    for (const [id, p] of Object.entries(s.panes)) add.set(id, fromSaved(p))
    setSpecs((m) => new Map([...m, ...add]))
    const ids = s.tabs.map((t) => {
      const id = crypto.randomUUID()
      dispatch({
        type: 'open',
        tab: {
          id,
          title: t.title,
          root: t.root,
          focused: t.focused,
          zoomed: null,
          userTitle: t.userTitle
        }
      })
      return id
    })
    const act = ids[s.active] ?? ids[0]
    if (act) dispatch({ type: 'activate', id: act })
  }, [])

  const snapshot = useCallback(
    (): Snapshot =>
      takeSnapshot(
        stateRef.current,
        specsRef.current,
        (id) => handles.current.get(id)?.knownCwd() ?? null
      ),
    []
  )
  const layoutSnapshot = useCallback(
    (): Snapshot =>
      takeSnapshot(
        stateRef.current,
        specsRef.current,
        (id) => handles.current.get(id)?.knownCwd() ?? null,
        (id) => {
          const s = specsRef.current.get(id)
          return s && (s.kind === 'local' || s.kind === 'ssh') ? s.run : undefined
        }
      ),
    []
  )

  const searchAll = useCallback((q: string): FoundLine[] => {
    if (q.trim() === '') return []
    const out: FoundLine[] = []
    for (const tab of stateRef.current.tabs) {
      for (const paneId of leaves(tab.root)) {
        const h = handles.current.get(paneId)
        if (!h || out.length >= MAX_FOUND) continue
        for (const m of h.findLines(q, MAX_FOUND - out.length)) {
          out.push({ tabId: tab.id, tabTitle: tab.title, paneId, ...m })
        }
      }
    }
    return out
  }, [])

  const reveal = useCallback((f: FoundLine, len: number): void => {
    dispatch({ type: 'activate', id: f.tabId })
    dispatch({ type: 'focus', paneId: f.paneId })
    // After the tab is shown, so the terminal has its size.
    requestAnimationFrame(() => handles.current.get(f.paneId)?.reveal(f.line, f.col, len))
  }, [])

  // Start-up: the last session's tabs when restoring is on, else one terminal.
  useEffect(() => {
    if (started.current) return
    started.current = true
    const fresh = (): void => openPane({ kind: 'local' }, 'tab')
    if (!settingsRef.current.restoreSession) return fresh()
    window.fuyplex
      .loadSession()
      .then((snap) => (snap && snap.tabs.length > 0 ? openSnapshot(snap) : fresh()), fresh)
  }, [openPane, openSnapshot])

  // Keep session.json current: soon after a layout change, every 20 s (folders
  // change without one) and when the window closes. Off: the file is removed.
  const restoreOn = settings.restoreSession
  useEffect(() => {
    if (!restoreOn) {
      window.fuyplex.saveSession(null)
      return
    }
    const save = (): void => {
      if (stateRef.current.tabs.length > 0) window.fuyplex.saveSession(snapshot())
    }
    const every = setInterval(save, 20_000)
    window.addEventListener('beforeunload', save)
    return () => {
      clearInterval(every)
      window.removeEventListener('beforeunload', save)
    }
  }, [restoreOn, snapshot])
  useEffect(() => {
    if (!restoreOn || state.tabs.length === 0) return
    const t = setTimeout(() => window.fuyplex.saveSession(snapshot()), 1000)
    return () => clearTimeout(t)
  }, [restoreOn, snapshot, state, specs])

  const hadTabs = useRef(false)
  useEffect(() => {
    if (state.tabs.length > 0) hadTabs.current = true
    else if (hadTabs.current) window.fuyplex.windowClose()
  }, [state.tabs.length])

  // Drop specs of panes that existed in a tab and no longer do (pane/tab closed).
  // Only ids seen live are pruned, so a spec added in the same batch as its tab is safe.
  const seen = useRef(new Set<PaneId>())
  useEffect(() => {
    const live = new Set(state.tabs.flatMap((t) => leaves(t.root)))
    live.forEach((id) => seen.current.add(id))
    const gone = [...seen.current].filter((id) => !live.has(id))
    if (gone.length === 0) return
    gone.forEach((id) => seen.current.delete(id))
    setSpecs((m) => new Map([...m].filter(([id]) => !gone.includes(id))))
  }, [state.tabs])

  const zoom = useCallback(
    (delta: number | 'reset'): void =>
      setFontSize((f) =>
        delta === 'reset' ? settings.fontSize : Math.min(MAX_FONT, Math.max(MIN_FONT, f + delta))
      ),
    [settings.fontSize]
  )

  /** Run an action; returns true when the keystroke was consumed (false lets it reach the terminal). */
  const doAction = useCallback(
    (action: Action): boolean => {
      const cur = stateRef.current
      const tab = cur.tabs.find((t) => t.id === cur.active)
      const pane = tab ? handles.current.get(tab.focused) : undefined
      switch (action) {
        case 'tab.new':
          openPane({ kind: 'local' }, 'tab')
          return true
        case 'pane.splitRight':
        case 'pane.splitDown': {
          if (!tab) return true
          const dir = action === 'pane.splitRight' ? 'row' : 'column'
          // A split starts the same kind of terminal (same shell, same server) in
          // the folder the focused pane is in; an SFTP pane splits into a local one.
          const from = specsRef.current.get(tab.focused)
          const base: TerminalSpec =
            from?.kind === 'local'
              ? { kind: 'local', shell: from.shell }
              : from?.kind === 'ssh'
                ? { kind: 'ssh', spec: from.spec }
                : { kind: 'local' }
          const split = (startIn: string | null): void => {
            const newId = crypto.randomUUID()
            const next: PaneSpec = startIn !== null ? { ...base, startIn } : base
            setSpecs((m) => new Map(m).set(newId, next))
            dispatch({ type: 'split', dir, newId })
          }
          if (!pane || from?.kind === 'sftp' || from?.kind === 'logs' || from?.kind === 'project')
            split(null)
          else void pane.cwd().then(split, () => split(null))
          return true
        }
        case 'pane.close':
          if (tab) dispatch({ type: 'closePane', paneId: tab.focused })
          return true
        case 'tab.close':
          if (tab) dispatch({ type: 'close', id: tab.id })
          return true
        case 'tab.rename':
          if (tab) {
            renamingRef.current = tab.id
            setRenaming(tab.id)
          }
          return true
        case 'pane.toggleZoom':
          dispatch({ type: 'toggleZoom' })
          return true
        case 'window.toggleFullscreen':
          window.fuyplex.windowToggleFullscreen()
          return true
        case 'pane.focusLeft':
        case 'pane.focusRight':
        case 'pane.focusUp':
        case 'pane.focusDown':
          dispatch({
            type: 'focusDir',
            side: action.slice('pane.focus'.length).toLowerCase() as 'left'
          })
          return true
        case 'pane.resizeLeft':
        case 'pane.resizeRight':
        case 'pane.resizeUp':
        case 'pane.resizeDown':
          dispatch({
            type: 'resize',
            side: action.slice('pane.resize'.length).toLowerCase() as 'left',
            delta: RESIZE_STEP
          })
          return true
        case 'tab.next':
          dispatch({ type: 'cycle', delta: 1 })
          return true
        case 'tab.prev':
          dispatch({ type: 'cycle', delta: -1 })
          return true
        case 'tab.goto9': // 9 = last tab
          dispatch({ type: 'activateIndex', index: cur.tabs.length - 1 })
          return true
        // Smart copy: without a selection the chord goes to the shell (Ctrl+C = interrupt).
        case 'term.copy':
          return pane?.copy() ?? false
        case 'term.paste':
          pane?.paste()
          return true
        case 'term.selectAll':
          pane?.selectAll()
          return true
        case 'term.reset':
          pane?.reset()
          return true
        case 'term.pageUp':
          pane?.scrollPages(-1)
          return true
        case 'term.pageDown':
          pane?.scrollPages(1)
          return true
        case 'term.scrollTop':
          pane?.scrollToTop()
          return true
        case 'term.scrollBottom':
          pane?.scrollToBottom()
          return true
        case 'term.find':
          pane?.openSearch()
          return true
        case 'term.saveOutput':
          if (tab && pane) {
            void window.fuyplex
              .saveOutput(tab.title, pane.text())
              .catch((err: unknown) => console.error('save output failed', err))
          }
          return true
        case 'term.clear':
          pane?.clear()
          return true
        case 'pane.openSftp': {
          // Files of the focused SSH terminal, over its own connection, in its folder.
          const from = tab ? specsRef.current.get(tab.focused) : undefined
          const sid = pane?.sessionId()
          if (!tab || !pane || from?.kind !== 'ssh' || !sid) return true
          const title = tab.title.replace(DISCONNECTED, '')
          const open = (startPath: string | null): void =>
            openPane(
              {
                kind: 'sftp',
                source: {
                  kind: 'session',
                  sessionId: sid,
                  title,
                  ...(startPath ? { startPath } : {})
                }
              },
              'tab'
            )
          void pane.cwd().then(open, () => open(null))
          return true
        }
        case 'pane.broadcast':
          if (tab) {
            setBroadcast((b) => {
              const n = new Set(b)
              if (!n.delete(tab.id)) n.add(tab.id)
              return n
            })
          }
          return true
        case 'zoom.in':
          zoom(1)
          return true
        case 'zoom.out':
          zoom(-1)
          return true
        case 'zoom.reset':
          zoom('reset')
          return true
        case 'palette.open':
          uiRef.current.openPalette()
          return true
        case 'sidebar.toggle':
          uiRef.current.toggleSidebar()
          return true
        case 'settings.open':
          uiRef.current.openSettings()
          return true
        case 'term.findAll':
          if (settingsRef.current.globalSearchEnabled) uiRef.current.openFindAll()
          return true
        case 'host.new':
          uiRef.current.newHost()
          return true
        case 'listener.open':
          if (!settingsRef.current.listenerEnabled) return false
          uiRef.current.openListeners()
          return true
        case 'term.upgradeShell': {
          const sid = pane?.sessionId()
          if (sid) {
            const sz = pane!.size()
            void window.fuyplex.upgradeShell(sid, sz.cols, sz.rows)
          }
          return true
        }
        case 'project.open': {
          if (!settingsRef.current.projectModeEnabled) return false
          const cur = stateRef.current
          const open = cur.tabs.find((t) => specsRef.current.get(t.focused)?.kind === 'project')
          if (open) dispatch({ type: 'activate', id: open.id })
          else openPane({ kind: 'project' }, 'tab', 'Project')
          return true
        }
        case 'timeline.open':
          if (!settingsRef.current.commandTimeline) return false
          uiRef.current.openTimeline()
          return true
        case 'tunnels.open':
          uiRef.current.openTunnels()
          return true
        case 'help.tour':
          uiRef.current.startTour()
          return true
        case 'app.lock':
          // Nothing configured: the chord goes on to the terminal.
          void window.fuyplex.lockNow()
          return true
        case 'ai.ask':
          if (!settingsRef.current.aiEnabled) return false
          uiRef.current.openAi()
          return true
        case 'evidence.add':
          if (!settingsRef.current.projectModeEnabled) return false
          uiRef.current.addEvidence()
          return true
        case 'evidence.screenshot':
          if (!settingsRef.current.projectModeEnabled) return false
          uiRef.current.addScreenshot()
          return true
        case 'logs.open': {
          // One Logs tab: focus it when it is already open.
          const cur = stateRef.current
          const open = cur.tabs.find((t) => specsRef.current.get(t.focused)?.kind === 'logs')
          if (open) dispatch({ type: 'activate', id: open.id })
          else openPane({ kind: 'logs' }, 'tab', 'Logs')
          return true
        }
        default:
          if (action in ADMIN_ACTIONS) {
            const s = shellForAdminAction(action, uiRef.current.shells)
            if (!s) return false
            openPane({ kind: 'local', shell: s.id, admin: true }, 'tab')
            return true
          }
          if (action in SHELL_ACTIONS) {
            const s = shellForAction(action, uiRef.current.shells)
            // Not installed: the keystroke goes on to the terminal program.
            if (!s) return false
            openPane({ kind: 'local', shell: s.id }, 'tab')
            return true
          }
          if (action.startsWith('tab.goto'))
            dispatch({ type: 'activateIndex', index: Number(action.slice(8)) - 1 })
          return true
      }
    },
    [openPane, zoom]
  )

  const run = useCallback(
    (action: Action, repeat = false): boolean => {
      if (repeat && NO_REPEAT.has(action)) return true
      return doAction(action)
    },
    [doAction]
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (isRecording() || isModalOpen()) return // dialogs own the keyboard; Esc is handled by the dialog
      // Search and tab-rename inputs own their keys.
      if (
        (e.target as Element | null)?.closest?.(
          '.search-bar, .tab-rename, .sftp-pane input, .logs-pane input'
        )
      )
        return
      const action = matchAction(bindingsRef.current, e)
      if (!action || !run(action, e.repeat)) return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [run])

  const onPaneExit = useCallback((paneId: PaneId, code: number | null): void => {
    if (code === ADMIN_DECLINED_EXIT) {
      // UAC said no: the empty administrator tab goes and a notice says why.
      dispatch({ type: 'closePane', paneId })
      uiRef.current.toast('Administrator terminal cancelled')
      return
    }
    if (code !== null) {
      dispatch({ type: 'closePane', paneId })
      return
    }
    const tab = stateRef.current.tabs.find((t) => leaves(t.root).includes(paneId))
    if (tab && !tab.title.endsWith(DISCONNECTED))
      dispatch({ type: 'rename', id: tab.id, title: tab.title + DISCONNECTED, by: 'status' })
  }, [])

  const onPaneReconnect = useCallback((paneId: PaneId): void => {
    const tab = stateRef.current.tabs.find((t) => leaves(t.root).includes(paneId))
    if (tab?.title.endsWith(DISCONNECTED))
      dispatch({
        type: 'rename',
        id: tab.id,
        title: tab.title.slice(0, -DISCONNECTED.length),
        by: 'status'
      })
  }, [])

  const onPaneShell = useCallback((paneId: PaneId, shell: string): void => {
    const tab = stateRef.current.tabs.find((t) => t.root.kind === 'leaf' && t.root.id === paneId)
    const title = shellTitle(shell)
    if (tab && tab.title !== title && !tab.title.endsWith(DISCONNECTED))
      dispatch({ type: 'rename', id: tab.id, title })
  }, [])

  const onPaneSignal = useCallback((paneId: PaneId, sg: PaneSignal): void => {
    const cur = stateRef.current
    const tab = cur.tabs.find((t) => leaves(t.root).includes(paneId))
    if (!tab) return
    if (sg.kind === 'progress') {
      setProgress((m) => {
        const n = new Map(m)
        if (sg.state === 'none') n.delete(tab.id)
        else n.set(tab.id, { state: sg.state, value: sg.value })
        return n
      })
      return
    }
    const looking = document.hasFocus() && cur.active === tab.id
    // Same Set when already marked: a bell loop must not re-render the workspace.
    if (!looking && settingsRef.current.attentionBadges)
      setAttention((a) => (a.has(tab.id) ? a : new Set(a).add(tab.id)))
    const now = Date.now()
    const last = lastToast.current.get(tab.id) ?? 0
    if (settingsRef.current.notifications && !document.hasFocus() && now - last >= TOAST_EVERY_MS) {
      lastToast.current.set(tab.id, now)
      window.fuyplex.notify(sg.title ? `${sg.title} · ${tab.title}` : tab.title, sg.body)
    }
  }, [])

  const onPaneBroadcast = useCallback((paneId: PaneId, data: string): void => {
    const tab = stateRef.current.tabs.find((t) => leaves(t.root).includes(paneId))
    if (!tab) return
    for (const id of leaves(tab.root)) if (id !== paneId) handles.current.get(id)?.write(data)
  }, [])

  // Looking at a tab clears its badge.
  useEffect(() => {
    const clear = (): void => {
      const id = stateRef.current.active
      if (id && document.hasFocus()) {
        setAttention((a) => {
          if (!a.has(id)) return a
          const n = new Set(a)
          n.delete(id)
          return n
        })
      }
    }
    clear()
    window.addEventListener('focus', clear)
    return () => window.removeEventListener('focus', clear)
  }, [state.active])

  const setHandle = useCallback((id: PaneId, h: PaneHandle | null): void => {
    if (h) handles.current.set(id, h)
    else handles.current.delete(id)
  }, [])

  const startRename = useCallback((tabId: string): void => {
    renamingRef.current = tabId
    setRenaming(tabId)
  }, [])
  const finishRename = useCallback((tabId: string, title: string | null): void => {
    if (renamingRef.current !== tabId) return
    renamingRef.current = null
    const t = title?.trim() ?? ''
    if (t.length >= 1 && t.length <= MAX_TAB_TITLE)
      dispatch({ type: 'rename', id: tabId, title: t, by: 'user' })
    setRenaming(null)
    focusActiveTerminal()
  }, [])

  const typeIntoFocused = useCallback(
    (data: string): void => {
      const cur = stateRef.current
      const tab = cur.tabs.find((t) => t.id === cur.active)
      if (!tab) return
      handles.current.get(tab.focused)?.write(data)
      if (broadcastRef.current.has(tab.id)) onPaneBroadcast(tab.focused, data)
      focusActiveTerminal()
    },
    [onPaneBroadcast]
  )
  const runAction = useCallback((a: Action): void => void doAction(a), [doAction])

  return {
    state,
    typeIntoFocused,
    focusedHandle: useCallback((): PaneHandle | null => {
      const cur = stateRef.current
      const tab = cur.tabs.find((t) => t.id === cur.active)
      return (tab && handles.current.get(tab.focused)) || null
    }, []),
    runAction,
    snapshot,
    layoutSnapshot,
    openSnapshot,
    searchAll,
    reveal,
    broadcast,
    attention,
    progress,
    onPaneSignal,
    onPaneBroadcast,
    specs,
    fontSize,
    dispatch,
    openPane,
    onPaneExit,
    onPaneReconnect,
    onPaneShell,
    setHandle,
    renaming,
    startRename,
    finishRename
  }
}
