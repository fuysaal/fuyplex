import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { mergeBindings, type Action } from './keys/keybindings'
import { useWorkspace } from './useWorkspace'
import { openWhere, type OpenWhere } from './openWhere'
import { savedHostOf } from './sshCommand'
import { recordUse } from './hostUsage'
import { useOverlays } from './useOverlays'
import { chordForShell } from '../../shared/shells'
import { DEFAULT_SETTINGS } from '../../shared/settingsDefaults'
import TitleBar from './components/TitleBar'
import PaneTree from './components/PaneTree'
import TerminalPane, { type PaneSignal } from './components/TerminalPane'
import SftpPane from './components/sftp/SftpPane'
import LogsPane from './components/LogsPane'
import HostSidebar from './components/HostSidebar'
import Overlays from './components/Overlays'
import ButtonBar from './components/ButtonBar'
import ProjectPane from './components/ProjectPane'
import MacroAsk from './components/MacroAsk'
import IncomingShells from './components/IncomingShells'
import Tour from './components/Tour'
import type { ListenerConnection } from '../../shared/ipc'
import PasteConfirm from './components/PasteConfirm'
import { usePendingPaste } from './pasteAsk'
import { useMacro } from './useMacro'
import { tabIcon } from './layout/tabIcon'
import { useHostHotkeys } from './hostHotkeys'
import type { PaletteChoice } from './components/CommandPalette'
import type { Host, HostTag } from '../../shared/types'
import { leaves } from './layout/splitTree'
import { drawOrder } from './layout/tabs'
import type { Settings, ShellInfo } from '../../shared/types'
import { accentTokens } from '../../shared/accent'
import LockScreen from './components/LockScreen'
import { setLocked } from './modal'
import type { LockState } from '../../shared/ipc'
import './fonts.css'
import { ensureFont } from './fontLoad'
import './theme.css'
import { pollVisible } from './pollVisible'

const FALLBACK_SETTINGS: Settings = DEFAULT_SETTINGS

interface Loaded {
  settings: Settings
  bindings: Record<string, Action>
}

export default function App(): React.JSX.Element | null {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  useEffect(() => {
    void Promise.all([window.fuyplex.getSettings(), window.fuyplex.getKeybindings()])
      .then(async ([settings, user]) => {
        await ensureFont(settings.fontFamily)
        setLoaded({ settings, bindings: mergeBindings(user) })
      })
      .catch((err: unknown) => {
        console.error('failed to load settings/keybindings, using defaults', err)
        setLoaded({ settings: FALLBACK_SETTINGS, bindings: mergeBindings({}) })
      })
  }, [])
  // A new font is loaded before the terminals see it (they measure cells once).
  const onSettingsSaved = useCallback((settings: Settings) => {
    void ensureFont(settings.fontFamily).then(() => setLoaded((l) => l && { ...l, settings }))
  }, [])
  /** Apply an effective keymap live (e.g. after saveKeybindings); terminals stay mounted. */
  const setBindings = useCallback(
    (bindings: Record<string, Action>) => setLoaded((l) => l && { ...l, bindings }),
    []
  )
  // Saved in another window: this one follows, or its next save would undo the change.
  useEffect(
    () =>
      window.fuyplex.onConfigChanged((kind) => {
        if (kind === 'settings' || kind === 'all')
          void window.fuyplex.getSettings().then(onSettingsSaved, console.error)
        if (kind === 'keybindings' || kind === 'all')
          void window.fuyplex
            .getKeybindings()
            .then((user) => setBindings(mergeBindings(user)), console.error)
      }),
    [onSettingsSaved, setBindings]
  )
  // Locked at start: nothing (no terminal, no session) is opened until it is unlocked.
  const [lock, setLock] = useState<LockState | null>(null)
  const [started, setStarted] = useState(false)
  useEffect(() => {
    const apply = (s: LockState): void => {
      setLocked(s.locked)
      setLock(s)
      if (!s.locked) setStarted(true)
    }
    void window.fuyplex.lockState().then(apply, () =>
      apply({
        locked: false,
        method: 'none',
        masterEnabled: false,
        helloAvailable: false,
        helloKnown: false,
        failures: 0
      })
    )
    return window.fuyplex.onLockChanged(apply)
  }, [])
  if (!loaded || !lock) return null
  return (
    <>
      {started && (
        <div className="lock-host" inert={lock.locked}>
          <Workspace {...loaded} onSettingsSaved={onSettingsSaved} setBindings={setBindings} />
        </div>
      )}
      {lock.locked && <LockScreen state={lock} autoHello={!started} />}
    </>
  )
}

function Workspace({
  settings,
  bindings,
  onSettingsSaved,
  setBindings
}: Loaded & {
  onSettingsSaved(s: Settings): void
  setBindings(b: Record<string, Action>): void
}): React.JSX.Element {
  const [fullscreen, setFullscreen] = useState(false)
  const ui = useOverlays()
  const pendingPaste = usePendingPaste()
  const addEvidenceRef = useRef<() => void>(() => {})
  const openAiRef = useRef<() => void>(() => {})
  const toastRef = useRef<(text: string) => void>(() => {})
  const addScreenshotRef = useRef<() => void>(() => {})
  const [shells, setShells] = useState<ShellInfo[]>([])
  useEffect(() => {
    window.fuyplex.listShells().then(setShells, (err: unknown) => console.error('listShells', err))
  }, [])
  const ws = useWorkspace(settings, bindings, {
    openPalette: ui.openPalette,
    toggleSidebar: ui.toggleSidebar,
    openSettings: ui.openSettings,
    newHost: () => ui.openEditor(null),
    addEvidence: () => addEvidenceRef.current(),
    openAi: () => openAiRef.current(),
    openTunnels: ui.openTunnels,
    openTimeline: ui.openTimeline,
    addScreenshot: () => addScreenshotRef.current(),
    openListeners: ui.openListeners,
    toast: (text) => toastRef.current(text),
    openFindAll: ui.openFindAll,
    startTour: ui.startTour,
    shells
  })
  // First start: the Welcome window. Settings > About can start the tour again.
  const { openWelcome, startTour } = ui
  useEffect(() => {
    void window.fuyplex.shouldWelcome().then(
      (yes) => yes && openWelcome(),
      () => {}
    )
    const onTour = (): void => startTour()
    window.addEventListener('fuyplex:tour', onTour)
    return () => window.removeEventListener('fuyplex:tour', onTour)
  }, [openWelcome, startTour])
  const { state, specs, dispatch } = ws
  /** Environment tag of the saved host a pane is connected to (SSH terminal or SFTP). */
  const tagOfPane = (id: string): HostTag | null => {
    const s = specs.get(id)
    const hostId =
      s?.kind === 'ssh' && 'hostId' in s.spec
        ? s.spec.hostId
        : s?.kind === 'sftp' && 'hostId' in s.source
          ? s.source.hostId
          : null
    return hostId ? (ui.hosts.find((h) => h.id === hostId)?.tag ?? null) : null
  }
  /** A tab shows prod when any pane is prod, else the focused pane's tag. */
  const tagOfTab = (t: (typeof state.tabs)[number]): HostTag | null => {
    const tags = leaves(t.root).map(tagOfPane)
    return tags.includes('prod') ? 'prod' : tagOfPane(t.focused)
  }
  const [project, setProject] = useState<string | null>(null)
  const refreshProject = useCallback((): void => {
    void window.fuyplex.listProjects().then(
      (r) => setProject(r.projects.find((p) => p.id === r.active)?.name ?? null),
      () => setProject(null)
    )
  }, [])
  useEffect(refreshProject, [refreshProject])
  const [toast, setToast] = useState<{ error: boolean; text: string } | null>(null)
  useEffect(() => {
    toastRef.current = (text) => setToast({ error: false, text })
  }, [])
  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 4000)
    return () => clearTimeout(t)
  }, [toast])
  useEffect(() => {
    openAiRef.current = (): void => {
      const tab = state.tabs.find((t) => t.id === state.active)
      const spec = tab ? specs.get(tab.focused) : undefined
      const local = spec?.kind === 'local' ? (spec.shell ?? settings.shell) : null
      const shell =
        spec?.kind === 'ssh'
          ? 'a Linux/Unix shell (bash) on a remote server over SSH'
          : spec?.kind === 'attach'
            ? 'a remote sh/bash shell caught by a reverse-shell listener'
            : spec?.kind === 'container'
              ? `a Linux sh/bash shell inside ${spec.target.kind === 'docker' ? 'a Docker container' : 'a Kubernetes pod'}`
              : `${shells.find((s) => s.id === local)?.label ?? 'PowerShell'} on Windows`
      ui.openAi({
        selection: ws.focusedHandle()?.selection() ?? '',
        shell,
        production: tab ? tagOfPane(tab.focused) === 'prod' : false
      })
    }
  })
  useEffect(() => {
    addEvidenceRef.current = (): void => {
      const h = ws.focusedHandle()
      const text = h?.selection() ?? ''
      if (!text.trim())
        return setToast({ error: true, text: 'Select the terminal output to keep first' })
      const tab = state.tabs.find((t) => t.id === state.active)
      window.fuyplex
        .addEvidence({ source: tab?.title ?? 'terminal', cwd: h?.knownCwd() ?? null, text })
        .then(
          () =>
            setToast({ error: false, text: `Added to the evidence of “${project ?? 'project'}”` }),
          (err: unknown) =>
            setToast({
              error: true,
              text:
                err instanceof Error && err.message === 'NO_PROJECT'
                  ? 'No active project: open one with Ctrl+Shift+U and press “Work on this project”'
                  : 'Could not add the evidence'
            })
        )
    }
  })
  useEffect(() => {
    addScreenshotRef.current = (): void => {
      const el = document.querySelector('.tab-pane.active .terminal-host')
      const h = ws.focusedHandle()
      if (!el) return
      const r = el.getBoundingClientRect()
      const tab = state.tabs.find((t) => t.id === state.active)
      void window.fuyplex
        .captureScreenshot({ x: r.left, y: r.top, width: r.width, height: r.height })
        .then((image) =>
          window.fuyplex.addEvidence({
            source: tab?.title ?? 'terminal',
            cwd: h?.knownCwd() ?? null,
            image
          })
        )
        .then(
          () => setToast({ error: false, text: `Screenshot added to “${project ?? 'project'}”` }),
          (err: unknown) =>
            setToast({
              error: true,
              text:
                err instanceof Error && err.message === 'NO_PROJECT'
                  ? 'No active project: open one with Ctrl+Shift+U and press “Work on this project”'
                  : 'Could not add the screenshot'
            })
        )
    }
  })

  const macro = useMacro({ type: ws.typeIntoFocused, focused: ws.focusedHandle })
  const wsRef = useRef(ws)
  useEffect(() => {
    wsRef.current = ws
  })
  // Shells on a port that asks first wait here; the main process drops them after 5 min.
  const [waitingShells, setWaitingShells] = useState<ListenerConnection[]>([])
  const dropWaiting = useCallback(
    (connId: string) => setWaitingShells((w) => w.filter((x) => x.connId !== connId)),
    []
  )
  const attachShell = useCallback(
    (c: ListenerConnection) => {
      dropWaiting(c.connId)
      wsRef.current.openPane(
        { kind: 'attach', connId: c.connId, title: `shell ${c.remote}` },
        'tab'
      )
    },
    [dropWaiting]
  )
  useEffect(() => {
    if (!settings.listenerEnabled) return
    return window.fuyplex.onListenerConnection((c) => {
      if (!c.approval) {
        attachShell(c)
        setToast({ error: false, text: `Caught a shell from ${c.remote} on port ${c.port}` })
        return
      }
      setWaitingShells((w) => [...w, c])
      if (!document.hasFocus())
        window.fuyplex.notify(
          'Incoming shell',
          `${c.remote} on port ${c.port} waits for you to accept it`
        )
    })
  }, [settings.listenerEnabled, attachShell, dropWaiting])
  // A card goes once its shell stops waiting (rejected in the dialog, or timed out).
  const anyWaiting = waitingShells.length > 0
  useEffect(() => {
    if (!anyWaiting) return
    return pollVisible(() => {
      window.fuyplex.listListeners().then(
        (r) => {
          const live = new Set(r.connections.map((c) => c.connId))
          setWaitingShells((w) =>
            w.every((x) => live.has(x.connId)) ? w : w.filter((x) => live.has(x.connId))
          )
        },
        () => {}
      )
    }, 2000)
  }, [anyWaiting])

  /** Runs a host/group change, then reloads the list (also after a refusal). */
  const hostOp = (op: Promise<unknown>): void => {
    op.catch((err: unknown) => console.error('host change failed', err)).finally(
      () => void ui.refreshHosts()
    )
  }
  const tabIds = state.tabs.map((t) => t.id)
  const [drawn, setDrawn] = useState<readonly string[]>([])
  const order = drawOrder(drawn, tabIds)
  if (order !== drawn) setDrawn(order)
  const drawnTabs = order.flatMap((id) => state.tabs.find((t) => t.id === id) ?? [])
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 6000)
    return () => clearTimeout(t)
  }, [notice])
  const openHost = (h: Host, where: OpenWhere): void => {
    recordUse(h.id)
    if (h.protocol === 'rdp') {
      setNotice(`Opening Remote Desktop to ${h.host}…`)
      window.fuyplex
        .rdpOpen(h.id)
        .then((a) => {
          if (!a || a.verdict === 'unknown') return
          setNotice(
            a.verdict === 'strong'
              ? `Remote Desktop to ${h.host} · security: strong (NLA required, ${a.best})`
              : `Remote Desktop to ${h.host} · security: weak — ${a.notes[0] ?? ''}`
          )
        })
        .catch((e: unknown) =>
          setNotice(
            e instanceof Error && e.message === 'RDP_NO_CLIENT'
              ? 'Remote Desktop Connection (mstsc.exe) is not installed. Windows 11 lets you remove it; reinstall it from Microsoft and try again.'
              : 'Remote Desktop could not be started'
          )
        )
      return
    }
    ws.openPane({ kind: 'ssh', spec: { hostId: h.id } }, where, h.name)
  }
  useHostHotkeys(ui.hosts, bindings, (h) => openHost(h, openWhere(false, settings.hostOpenIn)))
  const choose = (c: PaletteChoice, where: OpenWhere): void => {
    if ('workspace' in c) ws.openSnapshot(c.workspace.snapshot)
    else if ('host' in c) openHost(c.host, where)
    else if ('snippet' in c) macro.run(c.snippet)
    else if ('action' in c) ws.runAction(c.action)
    else if ('container' in c) ws.openPane({ kind: 'container', target: c.container }, where)
    else if ('settings' in c) ui.openSettings(c.settings, c.entry)
    else if ('target' in c) ws.openPane({ kind: 'ssh', spec: c }, where)
  }

  // Before paint, so the first frame already uses the saved theme.
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = settings.theme
    const root = document.documentElement.style
    for (const [k, v] of Object.entries(accentTokens(settings.accent, settings.theme)))
      root.setProperty(k, v)
  }, [settings.theme, settings.accent])

  useEffect(() => {
    void window.fuyplex.isFullscreen().then(setFullscreen)
    return window.fuyplex.onFullscreenChanged(setFullscreen)
  }, [])

  return (
    <div className={'app' + (fullscreen ? ' kiosk' : '')}>
      <div className="app-body" inert={ui.modalOpen}>
        <TitleBar
          tabs={state.tabs}
          active={state.active}
          attention={ws.attention}
          broadcast={ws.broadcast}
          progress={ws.progress}
          iconOf={(t) => tabIcon(t, specs)}
          tagOf={tagOfTab}
          onActivate={(id) => dispatch({ type: 'activate', id })}
          onClose={(id) => dispatch({ type: 'close', id })}
          onNew={() => ws.runAction('tab.new')}
          onMove={(id, to) => dispatch({ type: 'move', id, to })}
          onDetach={ws.moveTab}
          shells={shells.map((shell) => ({
            shell,
            chord: chordForShell(shell.id, shells, bindings)
          }))}
          onNewShell={(id) => ws.openPane({ kind: 'local', shell: id }, 'tab')}
          onElevateShell={(id) => ws.openPane({ kind: 'local', shell: id, admin: true }, 'tab')}
          adminOf={(t) =>
            leaves(t.root).some((id) => {
              const p = specs.get(id)
              return p?.kind === 'local' && p.admin === true
            })
          }
          onMoreShells={ui.openTerminals}
          onOpenSettings={ui.openSettings}
          onOpenShortcuts={() => ui.openSettings('Shortcuts')}
          onOpenPalette={settings.titleSearchBox ? ui.openPalette : undefined}
          paletteChord={Object.keys(bindings).find((k) => bindings[k] === 'palette.open') ?? null}
          sidebarOpen={ui.sidebar}
          onToggleSidebar={ui.toggleSidebar}
          renaming={ws.renaming}
          onStartRename={ws.startRename}
          onRename={ws.finishRename}
          project={settings.projectModeEnabled ? project : null}
          onOpenProject={() => ws.runAction('project.open')}
        />
        {settings.snippetsEnabled &&
          settings.buttonBarEnabled &&
          ui.snippets.some((s) => s.bar) && (
            <ButtonBar
              snippets={ui.snippets.filter((s) => s.bar)}
              macro={macro}
              onEdit={() => ui.openSettings('Snippets')}
            />
          )}
        <div className="main">
          {ui.sidebar && (
            <HostSidebar
              onImport={() => ui.openSettings('Import / Export')}
              hosts={ui.hosts}
              groups={ui.groups}
              openIn={settings.hostOpenIn}
              onOpen={openHost}
              onAddGroup={(name) => hostOp(window.fuyplex.addGroup(name))}
              onRenameGroup={(from, to) => hostOp(window.fuyplex.renameGroup(from, to))}
              onOpenGroup={(name, hosts, where) => {
                hosts.forEach((h) => recordUse(h.id))
                ws.openHosts(hosts, where, name)
              }}
              onRemoveGroup={(name) => hostOp(window.fuyplex.removeGroup(name))}
              onMoveHost={(h, g) => hostOp(window.fuyplex.moveHost(h.id, g))}
              onOpenSftp={
                settings.sftpEnabled
                  ? (h) =>
                      ws.openPane({ kind: 'sftp', source: { kind: 'ssh', hostId: h.id } }, 'tab')
                  : null
              }
              onNew={() => ui.openEditor(null)}
              onEdit={(h) => ui.openEditor(h)}
              onDelete={(h) => ui.askDelete(h)}
            />
          )}
          <div className="workspace">
            {drawnTabs.map((tab) => (
              <PaneTree
                key={tab.id}
                root={tab.root}
                focused={tab.focused}
                zoomed={tab.zoomed}
                active={tab.id === state.active}
                render={(id, focused, hidden) => {
                  const spec = specs.get(id)
                  if (spec?.kind === 'project') {
                    return (
                      <ProjectPane
                        focused={focused}
                        onFocus={() => dispatch({ type: 'focus', paneId: id })}
                        onChanged={refreshProject}
                      />
                    )
                  }
                  if (spec?.kind === 'logs') {
                    return (
                      <LogsPane
                        settings={settings}
                        focused={focused}
                        onFocus={() => dispatch({ type: 'focus', paneId: id })}
                        onOpenSettings={ui.openSettings}
                      />
                    )
                  }
                  if (spec?.kind === 'sftp') {
                    return (
                      <SftpPane
                        source={spec.source}
                        hosts={ui.hosts}
                        remoteEdit={settings.remoteEditEnabled}
                        followTerminal={settings.sftpFollowTerminal}
                        focused={focused}
                        onFocus={() => dispatch({ type: 'focus', paneId: id })}
                      />
                    )
                  }
                  if (!spec) return null
                  // `ssh <saved host>` shows the connection over the local terminal.
                  const isOver = spec.kind === 'ssh' && spec.over !== undefined
                  const below = isOver ? spec.over?.spec : spec
                  const common = {
                    settings,
                    fontSize: ws.fontSize,
                    bindings,
                    onFocus: () => dispatch({ type: 'focus', paneId: id }),
                    broadcasting: ws.broadcast.has(tab.id),
                    label: tab.title,
                    onBroadcast: (d: string) => ws.onPaneBroadcast(id, d),
                    onSignal: (sg: PaneSignal) => ws.onPaneSignal(id, sg),
                    onNotice: (text: string) => setToast({ error: true, text })
                  }
                  return (
                    <>
                      {below && (
                        <TerminalPane
                          key="own"
                          {...common}
                          id={id}
                          spec={below}
                          focused={focused && !isOver}
                          hidden={hidden || isOver}
                          covered={isOver}
                          tag={isOver ? null : tagOfPane(id)}
                          onExit={(code) =>
                            isOver ? ws.onBaseExit(id, code) : ws.onPaneExit(id, code)
                          }
                          onReconnect={() => ws.onPaneReconnect(id)}
                          onShell={(shell) => ws.onPaneShell(id, shell)}
                          onHandle={ws.setHandle}
                          onCommand={(command) => {
                            const h = settings.savedHostCommand
                              ? savedHostOf(
                                  command,
                                  ui.hosts.filter((x) => x.protocol === 'ssh')
                                )
                              : null
                            if (h) ws.coverPane(id, h)
                            return h !== null
                          }}
                        />
                      )}
                      {isOver && (
                        <TerminalPane
                          key="over"
                          {...common}
                          id={`${id}:ssh`}
                          spec={spec}
                          focused={focused}
                          hidden={hidden}
                          tag={tagOfPane(id)}
                          onExit={(code) => ws.onPaneExit(id, code)}
                          onReconnect={() => ws.onPaneReconnect(id)}
                          onHandle={(_, h) => ws.setOverHandle(id, h)}
                          onBack={spec.over ? () => ws.uncoverPane(id) : undefined}
                        />
                      )}
                    </>
                  )
                }}
              />
            ))}
          </div>
        </div>
      </div>
      {notice && (
        <div className="notice" role="status">
          {notice}
        </div>
      )}
      {macro.asking && <MacroAsk label={macro.asking.label} onAnswer={macro.asking.answer} />}
      {pendingPaste && (
        <PasteConfirm
          key={pendingPaste.id}
          request={pendingPaste}
          onMute={() =>
            void window.fuyplex
              .saveSettings({ ...settings, pasteWarning: false })
              .then(onSettingsSaved, (err: unknown) => console.error('saveSettings', err))
          }
        />
      )}
      {ui.tour && <Tour onEnd={ui.endTour} />}
      <IncomingShells
        waiting={waitingShells}
        onAccept={attachShell}
        onReject={(c) => {
          dropWaiting(c.connId)
          void window.fuyplex.rejectListener(c.connId).catch(() => {})
        }}
      />
      {toast && (
        <div className={'toast' + (toast.error ? ' error' : '')} role="status">
          {toast.text}
        </div>
      )}
      <Overlays
        onInsert={(text) => ws.focusedHandle()?.write(text)}
        agentPane={() => ws.focusedHandle()}
        onAttachShell={attachShell}
        terminals={{
          open: (id) => ws.openPane({ kind: 'local', shell: id }, 'tab'),
          openContainer: (target) => ws.openPane({ kind: 'container', target }, 'tab'),
          setShells
        }}
        ui={ui}
        settings={settings}
        bindings={bindings}
        onSettingsSaved={onSettingsSaved}
        onBindingsSaved={setBindings}
        onChoose={choose}
        layouts={{ take: ws.layoutSnapshot, open: ws.openSnapshot }}
        finder={{ search: ws.searchAll, reveal: ws.reveal }}
      />
    </div>
  )
}
