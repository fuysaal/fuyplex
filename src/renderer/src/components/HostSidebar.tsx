import { chordLabel } from '../keys/chordLabel'
import { ctrlHeld } from '../keys/keybindings'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { MAX_GROUP_NAME, type Host } from '../../../shared/types'
import { openWhere, type HostOpenIn, type OpenWhere } from '../openWhere'
import { placeMenu } from '../menuPlace'
import { canOpen, groupHosts } from './hostGroups'
import {
  ChevronIcon,
  CloseIcon,
  CollapseIcon,
  FolderIcon,
  FolderPlusIcon,
  MoreIcon,
  PlayIcon,
  PlusIcon,
  SearchIcon,
  ServerIcon
} from './Icons'

interface Props {
  hosts: Host[]
  groups: string[]
  /** Where Enter, double-click and the play button open a host; Ctrl does the other. */
  openIn: HostOpenIn
  onOpen(h: Host, where: OpenWhere): void
  onNew(): void
  onEdit(h: Host): void
  onDelete(h: Host): void
  onAddGroup(name: string): void
  onRenameGroup(from: string, to: string): void
  onRemoveGroup(name: string): void
  /** Opens every SSH host of a group: a tab each, or side by side. */
  onOpenGroup(name: string, hosts: Host[], where: 'tabs' | 'panes'): void
  /** null = ungrouped */
  onMoveHost(h: Host, group: string | null): void
  /** null while SFTP is switched off. */
  onOpenSftp: ((h: Host) => void) | null
  /** Opens Settings > Import / Export (shown when there are no hosts). */
  onImport?(): void
}

const UNGROUPED = 'Ungrouped'
/** Drag payload type; carries the host id. */
const DRAG_TYPE = 'application/x-fuyplex-host'

type Menu =
  | { kind: 'host'; host: Host; x: number; y: number }
  | { kind: 'group'; group: string; x: number; y: number }

/** Short protocol tag shown before each host. */
const PROTOCOL_BADGE: Record<Host['protocol'], string> = {
  ssh: 'SSH',
  rdp: 'RDP',
  telnet: 'TEL',
  serial: 'COM'
}

const DEFAULT_PORTS: Record<Host['protocol'], number> = {
  ssh: 22,
  rdp: 3389,
  telnet: 23,
  serial: 0
}

/** Second line: user@address, the port when it is not the usual one. */
function hostAddr(h: Host): string {
  if (h.protocol === 'serial') return `${h.host} · ${h.serial?.baudRate ?? ''} baud`
  const user = h.username ? `${h.username}@` : ''
  const port = h.port !== DEFAULT_PORTS[h.protocol] ? `:${h.port}` : ''
  return `${user}${h.host}${port}`
}

function hostTitle(h: Host): string {
  if (h.protocol === 'rdp') return `Remote Desktop: ${h.host}:${h.port}`
  if (h.protocol === 'serial') return `Serial line ${h.host}`
  if (h.protocol === 'telnet') return `Telnet (unencrypted): ${h.host}:${h.port}`
  return `${h.username}@${h.host}:${h.port}`
}

/** Inline text field for new and renamed groups. Enter saves, Esc or blur cancels. */
function GroupNameInput({
  initial,
  label,
  onDone
}: {
  initial: string
  label: string
  onDone(name: string | null): void
}): React.JSX.Element {
  return (
    <input
      className="field group-input"
      aria-label={label}
      defaultValue={initial}
      maxLength={MAX_GROUP_NAME}
      autoFocus
      spellCheck={false}
      onFocus={(e) => e.currentTarget.select()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          const v = e.currentTarget.value.trim()
          onDone(v === '' ? null : v)
        } else if (e.key === 'Escape') {
          e.stopPropagation()
          onDone(null)
        }
      }}
      onBlur={() => onDone(null)}
    />
  )
}

const WIDTH_KEY = 'fuyplex.sidebarWidth'
const SIDEBAR_MIN = 180
const SIDEBAR_MAX = 520
const SIDEBAR_DEFAULT = 240
const clampWidth = (w: number): number =>
  Math.round(Math.min(SIDEBAR_MAX, Math.max(SIDEBAR_MIN, w)))

/** Width the user dragged the panel to last time (a per-PC convenience). */
function savedWidth(): number {
  try {
    const v = Number(localStorage.getItem(WIDTH_KEY))
    return Number.isFinite(v) && v > 0 ? clampWidth(v) : SIDEBAR_DEFAULT
  } catch {
    return SIDEBAR_DEFAULT
  }
}

function saveWidth(w: number): void {
  try {
    localStorage.setItem(WIDTH_KEY, String(w))
  } catch {
    /* storage unavailable: the width just is not remembered */
  }
}

export default function HostSidebar(props: Props): React.JSX.Element {
  const { hosts, groups, onOpen, onNew, onEdit, onDelete } = props
  const [width, setWidth] = useState(savedWidth)
  const resize = (w: number): void => {
    const next = clampWidth(w)
    setWidth(next)
    saveWidth(next)
  }
  const startDrag = (e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return
    e.preventDefault()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const startX = e.clientX
    const startW = width
    document.body.classList.add('resizing-col')
    const move = (ev: PointerEvent): void => setWidth(clampWidth(startW + ev.clientX - startX))
    const up = (ev: PointerEvent): void => {
      handle.removeEventListener('pointermove', move)
      handle.removeEventListener('pointerup', up)
      handle.removeEventListener('pointercancel', up)
      document.body.classList.remove('resizing-col')
      resize(startW + ev.clientX - startX)
    }
    handle.addEventListener('pointermove', move)
    handle.addEventListener('pointerup', up)
    handle.addEventListener('pointercancel', up)
  }
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set())
  const [menu, setMenu] = useState<Menu | null>(null)
  const [adding, setAdding] = useState(false)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [dragging, setDragging] = useState(false)
  /** Group key under the pointer while dragging (UNGROUPED for null). */
  const [dropKey, setDropKey] = useState<string | null>(null)
  const [query, setQuery] = useState('')

  useEffect(() => {
    if (!menu) return
    const close = (): void => setMenu(null)
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') close()
    }
    window.addEventListener('mousedown', close)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('mousedown', close)
      window.removeEventListener('keydown', onKey)
    }
  }, [menu])

  const toggle = (key: string): void =>
    setCollapsed((s) => {
      const n = new Set(s)
      if (!n.delete(key)) n.add(key)
      return n
    })

  // Before paint: a menu opened near the bottom or the right edge stays inside the window.
  const menuRef = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = menuRef.current
    if (!el || !menu) return
    const p = placeMenu(
      menu,
      { w: el.offsetWidth, h: el.offsetHeight },
      { w: window.innerWidth, h: window.innerHeight }
    )
    el.style.left = `${p.left}px`
    el.style.top = `${p.top}px`
  }, [menu])

  const open = (h: Host, where: OpenWhere): void => {
    if (canOpen(h)) onOpen(h, where)
  }

  const onItemKey = (e: React.KeyboardEvent<HTMLDivElement>, h: Host): void => {
    if (e.key === 'Enter') {
      e.preventDefault()
      open(h, openWhere(ctrlHeld(e), props.openIn))
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const list = e.currentTarget.closest('.sidebar')
      const items = [...(list?.querySelectorAll<HTMLElement>('.host-item') ?? [])]
      items[items.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
    }
  }

  const dropProps = (group: string | null): React.HTMLAttributes<HTMLDivElement> => {
    const key = group ?? UNGROUPED
    return {
      onDragOver: (e) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'move'
        if (dropKey !== key) setDropKey(key)
      },
      onDragLeave: (e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropKey(null)
      },
      onDrop: (e) => {
        e.preventDefault()
        setDropKey(null)
        setDragging(false)
        const h = hosts.find((x) => x.id === e.dataTransfer.getData(DRAG_TYPE))
        if (h && h.group !== group) props.onMoveHost(h, group)
      }
    }
  }

  const sections = groupHosts(hosts, groups)
  // While dragging, Ungrouped is always a target, even when empty.
  if (dragging && !sections.some(([g]) => g === null)) sections.push([null, []])

  // Remote Desktop hosts open in a window of their own, so "all" means the terminals.
  const groupSsh = (name: string): Host[] =>
    hosts.filter((h) => h.group === name && h.protocol === 'ssh')

  const menuItem = (label: string, run: () => void): React.JSX.Element => (
    <button
      key={label}
      onClick={() => {
        setMenu(null)
        run()
      }}
    >
      {label}
    </button>
  )

  const q = query.trim().toLowerCase()
  const matches = (h: Host): boolean =>
    q === '' ||
    [h.name, h.host, h.username, h.group ?? '', PROTOCOL_BADGE[h.protocol]].some((v) =>
      v.toLowerCase().includes(q)
    )
  const shown =
    q === ''
      ? sections
      : sections
          .map(([g, items]): [string | null, Host[]] => [g, items.filter(matches)])
          .filter(([, items]) => items.length > 0)
  const firstMatch = shown.find(([, items]) => items.length > 0)?.[1][0]
  const allClosed = sections.length > 0 && sections.every(([g]) => collapsed.has(g ?? UNGROUPED))

  return (
    <aside className="sidebar" aria-label="Hosts" style={{ width }}>
      <div
        className="sidebar-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize hosts panel"
        aria-valuemin={SIDEBAR_MIN}
        aria-valuemax={SIDEBAR_MAX}
        aria-valuenow={width}
        tabIndex={0}
        title="Drag to resize (double-click resets)"
        onPointerDown={startDrag}
        onDoubleClick={() => resize(SIDEBAR_DEFAULT)}
        onKeyDown={(e) => {
          const step = e.shiftKey ? 40 : 10
          if (e.key === 'ArrowLeft') resize(width - step)
          else if (e.key === 'ArrowRight') resize(width + step)
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
      />
      <div className="sidebar-top">
        <div className="sidebar-header">
          <span>Hosts</span>
          {hosts.length > 0 && <span className="sidebar-total">{hosts.length}</span>}
        </div>
        <div className="sidebar-tools">
          <button
            className="sidebar-tool"
            aria-label={allClosed ? 'Expand all groups' : 'Collapse all groups'}
            title={allClosed ? 'Expand all groups' : 'Collapse all groups'}
            disabled={sections.length === 0}
            onClick={() =>
              setCollapsed(allClosed ? new Set() : new Set(sections.map(([g]) => g ?? UNGROUPED)))
            }
          >
            <CollapseIcon size={14} />
          </button>
          <button
            className="sidebar-tool new-group"
            aria-label="New group"
            title="New group"
            onClick={() => setAdding(true)}
          >
            <FolderPlusIcon size={14} />
          </button>
          <button
            className="sidebar-tool new-host"
            aria-label="New host"
            title="New host (Ctrl+Shift+N)"
            onClick={onNew}
          >
            <PlusIcon size={14} />
          </button>
        </div>
      </div>
      {hosts.length > 0 && (
        <label className="sidebar-search">
          <SearchIcon size={13} />
          <input
            aria-label="Search hosts"
            placeholder="Search hosts"
            spellCheck={false}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && query) {
                e.stopPropagation()
                setQuery('')
              } else if (e.key === 'Enter' && firstMatch) {
                e.preventDefault()
                open(firstMatch, openWhere(ctrlHeld(e), props.openIn))
              } else if (e.key === 'ArrowDown') {
                e.preventDefault()
                e.currentTarget
                  .closest('.sidebar')
                  ?.querySelector<HTMLElement>('.host-item')
                  ?.focus()
              }
            }}
          />
          {query && (
            <button className="search-clear" aria-label="Clear search" onClick={() => setQuery('')}>
              <CloseIcon size={11} />
            </button>
          )}
        </label>
      )}
      <div className="host-list">
        {adding && (
          <GroupNameInput
            initial=""
            label="Group name"
            onDone={(name) => {
              setAdding(false)
              if (name) props.onAddGroup(name)
            }}
          />
        )}
        {hosts.length === 0 && groups.length === 0 && !adding && (
          <div className="sidebar-empty">
            <ServerIcon size={22} />
            <strong>No hosts yet</strong>
            <span>Save the servers you use: SSH, Remote Desktop, Telnet and serial.</span>
            <button className="primary" onClick={onNew}>
              Add a host
            </button>
            {props.onImport && (
              <button className="link-button" onClick={props.onImport}>
                Import from PuTTY, MobaXterm or ~/.ssh/config
              </button>
            )}
          </div>
        )}
        {q !== '' && shown.length === 0 && (
          <p className="sidebar-nomatch">No host matches “{query.trim()}”</p>
        )}
        {shown.map(([group, items]) => {
          const key = group ?? UNGROUPED
          const closed = q === '' && collapsed.has(key)
          return (
            <div
              key={key}
              className={'host-group' + (dropKey === key ? ' drop-target' : '')}
              data-group={key}
              {...dropProps(group)}
            >
              {group !== null && renaming === group ? (
                <GroupNameInput
                  initial={group}
                  label="Rename group"
                  onDone={(name) => {
                    setRenaming(null)
                    if (name && name !== group) props.onRenameGroup(group, name)
                  }}
                />
              ) : (
                <div className="group-row">
                  <button
                    className="group-header"
                    aria-expanded={!closed}
                    onClick={() => toggle(key)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      if (group !== null)
                        setMenu({ kind: 'group', group, x: e.clientX, y: e.clientY })
                    }}
                  >
                    <ChevronIcon size={11} className="chevron" />
                    <span className="group-name">{key}</span>
                    <span className="group-count">{items.length}</span>
                  </button>
                  {group !== null && (
                    <button
                      className="row-action group-more"
                      aria-label={`Options for group ${group}`}
                      title="Group options"
                      onClick={(e) => {
                        const r = e.currentTarget.getBoundingClientRect()
                        setMenu({ kind: 'group', group, x: r.left, y: r.bottom + 2 })
                      }}
                      onMouseDown={(e) => e.stopPropagation()}
                    >
                      <MoreIcon size={14} />
                    </button>
                  )}
                </div>
              )}
              {!closed &&
                items.map((h) => (
                  <div
                    key={h.id}
                    className={
                      'host-item' +
                      (canOpen(h) ? '' : ' not-openable') +
                      (h.tag ? ` tag-${h.tag}` : '')
                    }
                    role="button"
                    tabIndex={0}
                    draggable
                    title={hostTitle(h)}
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRAG_TYPE, h.id)
                      e.dataTransfer.effectAllowed = 'move'
                      setDragging(true)
                    }}
                    onDragEnd={() => {
                      setDragging(false)
                      setDropKey(null)
                    }}
                    onDoubleClick={(e) => open(h, openWhere(ctrlHeld(e), props.openIn))}
                    onKeyDown={(e) => onItemKey(e, h)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      setMenu({ kind: 'host', host: h, x: e.clientX, y: e.clientY })
                    }}
                  >
                    <span className={`proto-badge proto-${h.protocol}`} aria-hidden="true">
                      {PROTOCOL_BADGE[h.protocol]}
                    </span>
                    <span className="host-text">
                      <span className="host-name">{h.name}</span>
                      <span className="host-addr">{hostAddr(h)}</span>
                    </span>
                    {h.hotkey && (
                      <kbd className="host-hotkey" title="Shortcut">
                        {chordLabel(h.hotkey)}
                      </kbd>
                    )}
                    <span className="host-actions" onDoubleClick={(e) => e.stopPropagation()}>
                      {h.protocol === 'ssh' && props.onOpenSftp && (
                        <button
                          className="row-action"
                          aria-label={`Open SFTP for ${h.name}`}
                          title="SFTP"
                          tabIndex={-1}
                          onClick={() => props.onOpenSftp?.(h)}
                        >
                          <FolderIcon size={13} />
                        </button>
                      )}
                      <button
                        className="row-action"
                        aria-label={`Connect to ${h.name}`}
                        title="Connect (double-click)"
                        tabIndex={-1}
                        onClick={(e) => open(h, openWhere(ctrlHeld(e), props.openIn))}
                      >
                        <PlayIcon size={12} />
                      </button>
                      <button
                        className="row-action"
                        aria-label={`Options for ${h.name}`}
                        title="More"
                        tabIndex={-1}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect()
                          setMenu({ kind: 'host', host: h, x: r.left, y: r.bottom + 2 })
                        }}
                      >
                        <MoreIcon size={14} />
                      </button>
                    </span>
                  </div>
                ))}
            </div>
          )
        })}
      </div>
      {menu && (
        <div
          ref={menuRef}
          className="context-menu"
          role="menu"
          style={{ left: menu.x, top: menu.y }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          {menu.kind === 'host' ? (
            <>
              {menuItem('Edit', () => onEdit(menu.host))}
              {menuItem('Delete', () => onDelete(menu.host))}
              {menu.host.protocol === 'ssh' &&
                menuItem('Open in this tab', () => onOpen(menu.host, 'split'))}
              {menu.host.protocol === 'ssh' &&
                menuItem('Open to the right', () => onOpen(menu.host, 'splitRight'))}
              {menu.host.protocol === 'ssh' &&
                props.onOpenSftp &&
                menuItem('Open SFTP', () => props.onOpenSftp?.(menu.host))}
              {menu.host.protocol === 'rdp' &&
                menuItem('Open Remote Desktop', () => onOpen(menu.host, 'tab'))}
              {groups.length > 0 && <div className="menu-label">Move to</div>}
              {groups
                .filter((g) => g !== menu.host.group)
                .map((g) => (
                  <button
                    key={'move:' + g}
                    className="menu-indent"
                    onClick={() => {
                      setMenu(null)
                      props.onMoveHost(menu.host, g)
                    }}
                  >
                    {g}
                  </button>
                ))}
              {menu.host.group !== null && (
                <button
                  className="menu-indent"
                  onClick={() => {
                    setMenu(null)
                    props.onMoveHost(menu.host, null)
                  }}
                >
                  {UNGROUPED}
                </button>
              )}
            </>
          ) : (
            <>
              {groupSsh(menu.group).length > 0 && (
                <>
                  {menuItem(`Open all in tabs (${groupSsh(menu.group).length})`, () =>
                    props.onOpenGroup(menu.group, groupSsh(menu.group), 'tabs')
                  )}
                  {menuItem('Open all side by side', () =>
                    props.onOpenGroup(menu.group, groupSsh(menu.group), 'panes')
                  )}
                </>
              )}
              {menuItem('Rename group', () => setRenaming(menu.group))}
              {menuItem('Delete group', () => props.onRemoveGroup(menu.group))}
            </>
          )}
        </div>
      )}
    </aside>
  )
}
