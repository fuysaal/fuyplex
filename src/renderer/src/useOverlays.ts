import type { Workspace } from '../../shared/snapshot'
import { useCallback, useEffect, useRef, useState } from 'react'
import { focusActiveTerminal, setModalOpen } from './modal'
import { usePrompts, type Prompts } from './usePrompts'
import type { Host, Snippet } from '../../shared/types'
import type { SettingsEntry } from './components/settings/searchIndex'

export interface Overlays {
  hosts: Host[]
  /** Saved group names, including empty groups. */
  groups: string[]
  snippets: Snippet[]
  refreshSnippets(): void
  workspaces: Workspace[]
  refreshWorkspaces(): void
  refreshHosts(): Promise<void>
  sidebar: boolean
  toggleSidebar(): void
  palette: boolean
  /** "Find in all terminals" is open. */
  findAll: boolean
  openFindAll(): void
  closeFindAll(): void
  openPalette(): void
  closePalette(): void
  /** undefined = closed, null = new host, Host = editing */
  editor: Host | null | undefined
  openEditor(h: Host | null): void
  closeEditor(): void
  confirmDelete: Host | null
  askDelete(h: Host | null): void
  settingsOpen: boolean
  /** Section Settings opens at (null: General). */
  settingsPane: string | null
  /** A single setting to show there (from Ctrl+K). */
  settingsEntry: SettingsEntry | null
  /** "More terminals" dialog. */
  terminals: boolean
  openTerminals(): void
  closeTerminals(): void
  /** Reverse-shell listener dialog. */
  listeners: boolean
  openListeners(): void
  timeline: boolean
  openTimeline(): void
  closeTimeline(): void
  tunnels: boolean
  openTunnels(): void
  closeTunnels(): void
  /** Local AI dialog: open with the focused terminal's selection and shell, or null. */
  ai: { selection: string; shell: string; production: boolean } | null
  openAi(ctx: { selection: string; shell: string; production: boolean }): void
  closeAi(): void
  closeListeners(): void
  /** Opens Settings, at `pane` when given (a click event is ignored). */
  openSettings(pane?: unknown, entry?: SettingsEntry): void
  closeSettings(): void
  /** First-start Welcome window. */
  welcome: boolean
  openWelcome(): void
  closeWelcome(): void
  /** The guided tour is running (not a modal: the window stays usable). */
  tour: boolean
  startTour(): void
  endTour(): void
  prompts: Prompts
  /** True while any modal (prompt, confirm, editor, palette) is open. */
  modalOpen: boolean
}

/** All overlay/dialog state in one place; keeps App small. */
export function useOverlays(): Overlays {
  const [hosts, setHosts] = useState<Host[]>([])
  const [groups, setGroups] = useState<string[]>([])
  const [snippets, setSnippets] = useState<Snippet[]>([])
  const refreshSnippets = useCallback(() => {
    window.fuyplex
      .listSnippets()
      .then(setSnippets, (err: unknown) => console.error('snippets', err))
  }, [])
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const refreshWorkspaces = useCallback(() => {
    window.fuyplex
      .listWorkspaces()
      .then(setWorkspaces, (err: unknown) => console.error('workspaces', err))
  }, [])
  const [sidebar, setSidebar] = useState(false)
  const [palette, setPalette] = useState(false)
  const [findAll, setFindAll] = useState(false)
  const [editor, setEditor] = useState<Host | null | undefined>(undefined)
  const [confirmDelete, setConfirmDelete] = useState<Host | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsPane, setSettingsPane] = useState<string | null>(null)
  const [settingsEntry, setSettingsEntry] = useState<SettingsEntry | null>(null)
  const [terminals, setTerminals] = useState(false)
  const [listeners, setListeners] = useState(false)
  const [tunnels, setTunnels] = useState(false)
  const [timeline, setTimeline] = useState(false)
  const [ai, setAi] = useState<{ selection: string; shell: string; production: boolean } | null>(
    null
  )
  const [welcome, setWelcome] = useState(false)
  const [tour, setTour] = useState(false)
  const prompts = usePrompts()

  const refreshHosts = useCallback(
    () =>
      Promise.all([window.fuyplex.listHosts(), window.fuyplex.listGroups()]).then(
        ([h, g]) => {
          setHosts(h)
          setGroups(g)
        },
        (err: unknown) => console.error('listHosts failed', err)
      ),
    []
  )
  useEffect(() => {
    void refreshHosts()
  }, [refreshHosts])

  const modalOpen =
    prompts.current !== null ||
    confirmDelete !== null ||
    editor !== undefined ||
    palette ||
    findAll ||
    settingsOpen ||
    terminals ||
    listeners ||
    tunnels ||
    timeline ||
    welcome ||
    ai !== null

  // R21: terminals and global chords go quiet while a modal is open; focus comes back after.
  const wasOpen = useRef(false)
  const wasSidebar = useRef(false)
  useEffect(() => {
    setModalOpen(modalOpen)
    const closed = (wasOpen.current && !modalOpen) || (wasSidebar.current && !sidebar && !modalOpen)
    wasOpen.current = modalOpen
    wasSidebar.current = sidebar
    // A terminal that grabbed focus itself (e.g. a freshly opened tab) keeps it.
    if (closed && !document.activeElement?.closest('.xterm')) focusActiveTerminal()
  }, [modalOpen, sidebar])

  const toggleSidebar = useCallback(() => {
    setSidebar((s) => !s)
    void refreshHosts()
  }, [refreshHosts])
  // Snippets are needed by the palette only; loaded once and on each open.
  useEffect(() => {
    refreshSnippets()
    refreshWorkspaces()
  }, [refreshSnippets, refreshWorkspaces])
  useEffect(
    () =>
      window.fuyplex.onConfigChanged((kind) => {
        if (kind === 'hosts' || kind === 'all') void refreshHosts()
        if (kind === 'snippets' || kind === 'all') refreshSnippets()
        if (kind === 'workspaces' || kind === 'all') refreshWorkspaces()
      }),
    [refreshHosts, refreshSnippets, refreshWorkspaces]
  )
  const openPalette = useCallback(() => {
    void refreshHosts()
    refreshSnippets()
    refreshWorkspaces()
    setPalette(true)
  }, [refreshHosts, refreshSnippets, refreshWorkspaces])

  return {
    snippets,
    refreshSnippets,
    workspaces,
    refreshWorkspaces,
    hosts,
    groups,
    refreshHosts,
    sidebar,
    toggleSidebar,
    palette,
    findAll,
    terminals,
    openTerminals: useCallback(() => setTerminals(true), []),
    closeTerminals: useCallback(() => setTerminals(false), []),
    listeners,
    openListeners: useCallback(() => setListeners(true), []),
    timeline,
    openTimeline: useCallback(() => setTimeline(true), []),
    closeTimeline: useCallback(() => setTimeline(false), []),
    tunnels,
    openTunnels: useCallback(() => setTunnels(true), []),
    closeTunnels: useCallback(() => setTunnels(false), []),
    ai,
    openAi: useCallback(
      (c: { selection: string; shell: string; production: boolean }) => setAi(c),
      []
    ),
    closeAi: useCallback(() => setAi(null), []),
    closeListeners: useCallback(() => setListeners(false), []),
    openFindAll: useCallback(() => setFindAll(true), []),
    closeFindAll: useCallback(() => setFindAll(false), []),
    openPalette,
    closePalette: useCallback(() => setPalette(false), []),
    editor,
    openEditor: useCallback((h: Host | null) => setEditor(h), []),
    closeEditor: useCallback(() => setEditor(undefined), []),
    confirmDelete,
    askDelete: useCallback((h: Host | null) => setConfirmDelete(h), []),
    settingsOpen,
    openSettings: useCallback((pane?: unknown, entry?: SettingsEntry) => {
      setSettingsEntry(entry ?? null)
      setSettingsPane(typeof pane === 'string' ? pane : null)
      setSettingsOpen(true)
    }, []),
    settingsPane,
    settingsEntry,
    closeSettings: useCallback(() => setSettingsOpen(false), []),
    welcome,
    openWelcome: useCallback(() => setWelcome(true), []),
    closeWelcome: useCallback(() => setWelcome(false), []),
    tour,
    startTour: useCallback(() => {
      setSettingsOpen(false)
      setTour(true)
    }, []),
    endTour: useCallback(() => setTour(false), []),
    prompts,
    modalOpen
  }
}
