import { useEffect, useRef, useState } from 'react'
import { MAX_TAB_TITLE, type Tab } from '../layout/tabs'
import type { TabIcon } from '../layout/tabIcon'
import { useTabDrag } from '../layout/tabDrag'
import Logo from './Logo'
import { chordLabel } from '../keys/chordLabel'
import { groupShells } from '../../../shared/shells'
import { HOST_TAG_LABEL, type HostTag, type ShellId, type ShellInfo } from '../../../shared/types'
import {
  ChevronIcon,
  CloseGlyph,
  CloseIcon,
  FolderIcon,
  FileIcon,
  GearIcon,
  KeyboardIcon,
  MaximizeGlyph,
  MinimizeGlyph,
  PlusIcon,
  SearchIcon,
  SidebarIcon,
  RestoreGlyph,
  ServerIcon,
  ShieldIcon,
  TerminalIcon,
  WarningIcon,
  ZoomIcon
} from './Icons'

interface Props {
  tabs: Tab[]
  active: string | null
  attention: ReadonlySet<string>
  broadcast: ReadonlySet<string>
  progress: ReadonlyMap<string, { state: string; value: number | null }>
  /** Glyph for each tab (local, SSH, or disconnected). */
  iconOf(tab: Tab): TabIcon
  /** Environment tag of the tab's host (colour stripe), or null. */
  tagOf?(tab: Tab): HostTag | null
  /** The tab runs an administrator terminal. */
  adminOf?(tab: Tab): boolean
  /** Tab whose title is being edited inline, or null. */
  renaming: string | null
  onActivate(id: string): void
  onClose(id: string): void
  /** The tab was dragged to place `to`. */
  onMove(id: string, to: number): void
  /** The tab was dropped away from the bar, at this place on the screen. */
  onDetach(id: string, at: { x: number; y: number }): void
  onNew(): void
  /** Installed terminal types with their shortcut, for the new-tab menu. */
  shells: Array<{ shell: ShellInfo; chord: string | null }>
  onNewShell(id: ShellId): void
  /** Opens a shell as administrator in a new tab (after the UAC prompt). */
  onElevateShell?(id: ShellId): void
  /** Opens the list of terminals that can be installed. */
  onMoreShells(): void
  /** Name of the active project, or null. */
  project?: string | null
  onOpenProject?(): void
  onOpenSettings(): void
  onOpenShortcuts(): void
  /** Opens the command palette (hosts, snippets, commands). */
  onOpenPalette?(): void
  /** Shortcut that opens the palette, shown in the search box. */
  paletteChord?: string | null
  sidebarOpen: boolean
  onToggleSidebar(): void
  onStartRename(id: string): void
  /** New title, or null to cancel. */
  onRename(id: string, title: string | null): void
}

const GLYPHS: Record<TabIcon, (p: { size?: number }) => React.JSX.Element> = {
  local: TerminalIcon,
  ssh: ServerIcon,
  sftp: FolderIcon,
  logs: FileIcon,
  disconnected: WarningIcon
}

/** A frameless window fills the work area when maximised; no IPC needed to tell. */
const isMaximized = (): boolean =>
  window.outerWidth >= screen.availWidth && window.outerHeight >= screen.availHeight

function useMaximized(): boolean {
  const [max, setMax] = useState(isMaximized)
  useEffect(() => {
    const onResize = (): void => setMax(isMaximized())
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])
  return max
}

/** Moves the menu left as far as needed to stay in the window. */
const keepInWindow = (menu: HTMLDivElement | null): void => {
  if (!menu) return
  const at = menu.parentElement!.getBoundingClientRect().left
  menu.style.left = `${Math.min(0, window.innerWidth - 4 - menu.offsetWidth - at)}px`
}

/** Chevron next to "+" that opens a list of terminal types. */
function ShellMenuButton({
  shells,
  onPick,
  onElevate,
  onMore
}: {
  shells: Array<{ shell: ShellInfo; chord: string | null }>
  onPick(id: ShellId): void
  onElevate?(id: ShellId): void
  onMore(): void
}): React.JSX.Element {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const close = (): void => setOpen(false)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  return (
    <span className="shell-menu-anchor" onMouseDown={(e) => e.stopPropagation()}>
      <button
        className="new-tab shell-menu-button"
        aria-label="Choose terminal"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Choose terminal"
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronIcon size={12} className="chevron-down" />
      </button>
      {open && (
        <div className="context-menu shell-menu" role="menu" ref={keepInWindow}>
          {groupShells(shells.map((x) => ({ ...x, group: x.shell.group }))).map(([g, list]) => (
            <div key={g} role="group" aria-label={g} className="shell-menu-group">
              <div className="shell-menu-heading">{g}</div>
              {list.map(({ shell, chord }) => {
                const admin = shell.elevate && onElevate
                return (
                  <div key={shell.id} className="shell-menu-row">
                    <button
                      role="menuitem"
                      className="shell-menu-item"
                      title={admin ? 'Ctrl+click: open as administrator' : undefined}
                      onClick={(e) => {
                        setOpen(false)
                        if (admin && (e.ctrlKey || e.metaKey)) onElevate(shell.id)
                        else onPick(shell.id)
                      }}
                    >
                      <span>{shell.label}</span>
                      {chord && <kbd className="menu-chord">{chordLabel(chord)}</kbd>}
                    </button>
                    {admin && (
                      <button
                        role="menuitem"
                        className="shell-menu-admin"
                        aria-label={`Open ${shell.label} as administrator`}
                        title="Open as administrator in a new tab (asks Windows first)"
                        onClick={() => {
                          setOpen(false)
                          onElevate(shell.id)
                        }}
                      >
                        <ShieldIcon size={12} />
                        <span>Admin</span>
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          ))}
          <div className="menu-separator" />
          <button
            role="menuitem"
            onClick={() => {
              setOpen(false)
              onMore()
            }}
          >
            <span>More terminals…</span>
          </button>
        </div>
      )}
    </span>
  )
}

export default function TitleBar({
  tabs,
  active,
  attention,
  broadcast,
  progress,
  iconOf,
  tagOf,
  adminOf,
  renaming,
  onActivate,
  onClose,
  onMove,
  onDetach,
  onNew,
  shells,
  onNewShell,
  onElevateShell,
  onMoreShells,
  project,
  onOpenProject,
  onOpenSettings,
  onOpenShortcuts,
  onOpenPalette,
  paletteChord,
  sidebarOpen,
  onToggleSidebar,
  onStartRename,
  onRename
}: Props): React.JSX.Element {
  const api = window.fuyplex
  const maximized = useMaximized()
  const drag = useTabDrag(onMove, onDetach)
  const strip = useRef<HTMLDivElement>(null)
  const order = tabs.map((t) => t.id).join(' ')
  // With more tabs than fit, the bar scrolls; the active tab stays in sight.
  useEffect(() => {
    const el = strip.current
    if (!el) return
    const watch = new ResizeObserver(() => {
      const tab = el.querySelector<HTMLElement>('.tab.active')
      if (!tab) return
      // Layout sizes, because a new tab still grows into place. Not scrollIntoView: Chromium
      // leaves a tab alone once half of it shows.
      const right = tab.offsetLeft + tab.offsetWidth
      if (tab.offsetLeft < el.scrollLeft) el.scrollLeft = tab.offsetLeft
      else if (right > el.scrollLeft + el.clientWidth) el.scrollLeft = right - el.clientWidth
    })
    // Reports once at the start too, after layout.
    watch.observe(el)
    return () => watch.disconnect()
  }, [active, order])
  return (
    <div className="titlebar">
      <div className="titlebar-start">
        <div className="brand" title="Fuyplex — Secure SSH Client & Terminal">
          <Logo />
          <span className="wordmark" aria-label="Fuyplex">
            <span className="wm-a">Fuy</span>
            <span className="wm-b">plex</span>
          </span>
        </div>
        <button
          className={'titlebar-action' + (sidebarOpen ? ' on' : '')}
          aria-label="Hosts"
          aria-pressed={sidebarOpen}
          title="Hosts (Ctrl+B)"
          onClick={onToggleSidebar}
        >
          <SidebarIcon size={15} />
        </button>
        <span className="titlebar-divider" aria-hidden="true" />
      </div>
      <div className="tabs" role="tablist" aria-label="Tabs">
        <div
          className="tab-strip"
          ref={strip}
          onWheel={(e) => {
            // A trackpad scrolls sideways by itself; a mouse wheel only turns up and down.
            if (e.deltaX === 0) e.currentTarget.scrollLeft += e.deltaY
          }}
        >
          {tabs.map((t) => {
            const icon = iconOf(t)
            const Glyph = GLYPHS[icon]
            const tag = tagOf?.(t) ?? null
            const admin = adminOf?.(t) ?? false
            return (
              <div
                key={t.id}
                role="tab"
                aria-selected={t.id === active}
                data-tab={t.id}
                className={
                  'tab' +
                  (t.id === active ? ' active' : '') +
                  (drag.id === t.id ? (drag.away ? ' dragging away' : ' dragging') : '') +
                  (tag ? ` tag-${tag}` : '')
                }
                title={tag ? `${t.title} — ${HOST_TAG_LABEL[tag]}` : t.title}
                onMouseDown={(e) => {
                  if (e.button === 0) {
                    onActivate(t.id)
                    if (renaming !== t.id) drag.start(t.id, e)
                  } else if (e.button === 1) onClose(t.id)
                }}
                onDoubleClick={() => onStartRename(t.id)}
              >
                <span className={`tab-glyph ${icon}`}>
                  <Glyph size={14} />
                </span>
                {admin && (
                  <span className="tab-tag admin" aria-label="Administrator">
                    ADMIN
                  </span>
                )}
                {tag === 'prod' && (
                  <span className="tab-tag" aria-label="Production">
                    PROD
                  </span>
                )}
                {renaming === t.id ? (
                  <input
                    className="tab-rename"
                    aria-label="Tab name"
                    defaultValue={t.title}
                    maxLength={MAX_TAB_TITLE}
                    autoFocus
                    onFocus={(e) => e.currentTarget.select()}
                    onMouseDown={(e) => e.stopPropagation()}
                    onDoubleClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => {
                      if (e.key !== 'Enter' && e.key !== 'Escape') return
                      // Focus moves to the terminal inside onRename; without preventDefault
                      // the same key's keypress lands there and runs the typed line.
                      e.preventDefault()
                      e.stopPropagation()
                      onRename(t.id, e.key === 'Enter' ? e.currentTarget.value : null)
                    }}
                    // Clicking elsewhere keeps the name, like renaming a file in Explorer.
                    onBlur={(e) => onRename(t.id, e.currentTarget.value)}
                  />
                ) : (
                  <span className="tab-title">{t.title}</span>
                )}
                {broadcast.has(t.id) && (
                  <span
                    className="tab-badge broadcast"
                    role="img"
                    title="Typing goes to every pane of this tab"
                    aria-label="Broadcasting"
                  >
                    ⇶
                  </span>
                )}
                {attention.has(t.id) && (
                  <span className="tab-attention" role="img" aria-label="Needs attention" />
                )}
                {progress.has(t.id) && (
                  <span
                    className={`tab-progress ${progress.get(t.id)!.state}`}
                    role="progressbar"
                    aria-label="Progress"
                    aria-valuenow={progress.get(t.id)!.value ?? undefined}
                    style={{ width: `${progress.get(t.id)!.value ?? 100}%` }}
                  />
                )}
                {t.zoomed !== null && (
                  <span
                    className="tab-badge"
                    role="img"
                    title="A pane is zoomed"
                    aria-label="Zoomed"
                  >
                    <ZoomIcon size={12} />
                  </span>
                )}
                <button
                  className="tab-close"
                  aria-label="Close tab"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={() => onClose(t.id)}
                >
                  <CloseIcon size={12} />
                </button>
              </div>
            )
          })}
        </div>
        <div className="new-tab-group">
          <button className="new-tab" aria-label="New tab" title="New tab" onClick={onNew}>
            <PlusIcon size={14} />
          </button>
          {shells.length > 0 && (
            <ShellMenuButton
              shells={shells}
              onPick={onNewShell}
              onElevate={onElevateShell}
              onMore={onMoreShells}
            />
          )}
        </div>
      </div>
      <div className="titlebar-end">
        {project && (
          <button
            className="project-chip"
            title="Active project: new logs are filed under it (Ctrl+Shift+U)"
            aria-label={`Active project ${project}`}
            onClick={onOpenProject}
          >
            <span className="project-dot" />
            {project}
          </button>
        )}
        {onOpenPalette && (
          <button
            className="command-box"
            aria-label="Command palette"
            title={
              'Search hosts, snippets and commands' +
              (paletteChord ? ` (${chordLabel(paletteChord)})` : '')
            }
            onClick={onOpenPalette}
          >
            <SearchIcon size={13} />
            <span className="command-box-text">Search or connect</span>
            {paletteChord && <kbd className="command-box-chord">{chordLabel(paletteChord)}</kbd>}
          </button>
        )}
        <button
          className="titlebar-action"
          aria-label="Keyboard shortcuts"
          title="Keyboard shortcuts"
          onClick={onOpenShortcuts}
        >
          <KeyboardIcon size={15} />
        </button>
        <button
          className="titlebar-action"
          aria-label="Settings"
          title="Settings (Ctrl+,)"
          onClick={onOpenSettings}
        >
          <GearIcon size={15} />
        </button>
        <span className="titlebar-divider" aria-hidden="true" />
      </div>
      <div className="controls">
        <button aria-label="Minimize" title="Minimize" onClick={() => api.windowMinimize()}>
          <MinimizeGlyph />
        </button>
        <button
          aria-label={maximized ? 'Restore' : 'Maximize'}
          title={maximized ? 'Restore' : 'Maximize'}
          onClick={() => api.windowToggleMaximize()}
        >
          {maximized ? <RestoreGlyph /> : <MaximizeGlyph />}
        </button>
        <button
          className="close"
          aria-label="Close"
          title="Close"
          onClick={() => api.windowClose()}
        >
          <CloseGlyph />
        </button>
      </div>
      {drag.away && tabs.length > 1 && (
        <div className="tab-away-hint" role="status">
          Release to move the tab to a new window
        </div>
      )}
    </div>
  )
}
