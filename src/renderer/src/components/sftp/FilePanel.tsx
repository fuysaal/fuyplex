import { useEffect, useMemo, useRef, useState } from 'react'
import type { FileEntry, Side } from '../../../../shared/sftp'
import { ctrlHeld } from '../../keys/keybindings'
import {
  ArrowDownIcon,
  ArrowRightIcon,
  ArrowUpIcon,
  ChevronIcon,
  FileIcon,
  FolderIcon,
  FolderPlusIcon,
  RefreshIcon
} from '../Icons'
import { formatBytes, formatDate, joinPath, parentPath, sortEntries } from './paths'

/** Drag payload between the two panels. */
export const FILES_DRAG = 'application/x-fuyplex-files'

/** What the send button does: depends on which sides the two panels show. */
export type SendKind = 'upload' | 'download' | 'copy'

const SEND: Record<SendKind, { label: string; Icon: typeof ArrowUpIcon }> = {
  upload: { label: 'Upload', Icon: ArrowUpIcon },
  download: { label: 'Download', Icon: ArrowDownIcon },
  copy: { label: 'Copy', Icon: ArrowRightIcon }
}

interface Props {
  /** Path style: Windows paths (local) or posix (remote). */
  side: Side
  /** Which of the two panels; drags between panels are told apart by it. */
  panelId: 'left' | 'right'
  /** Accessible name prefix: "Local", "Remote", or "Left"/"Right" when both match. */
  name: string
  /** Heading: the source picker. */
  head: React.ReactNode
  send: SendKind
  path: string
  /** null while loading */
  entries: FileEntry[] | null
  error: string | null
  /** Remote panel before login. */
  disabled?: boolean
  onNavigate(path: string): void
  /** Tells when a name is being typed or a question is open. */
  onBusy?: (busy: boolean) => void
  onRefresh(): void
  onMkdir(name: string): Promise<void>
  onRename(entry: FileEntry, name: string): Promise<void>
  onDelete(paths: string[]): Promise<void>
  /** Copy these full paths to the other panel. */
  onSend(paths: string[]): void
  /** Edit a file in the local editor (remote panels with the feature on). */
  onEditFile?(path: string): void
  /** Full paths dropped here: from the other panel, or from Explorer (local files). */
  onReceive(paths: string[], fromExplorer: boolean): void
}

type Edit = { kind: 'new' } | { kind: 'rename'; entry: FileEntry }

/** Inline name field for new folders and renames. */
function NameField({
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
      className="field name-field"
      aria-label={label}
      defaultValue={initial}
      autoFocus
      spellCheck={false}
      maxLength={255}
      onFocus={(e) => {
        const dot = e.currentTarget.value.lastIndexOf('.')
        e.currentTarget.setSelectionRange(0, dot > 0 ? dot : e.currentTarget.value.length)
      }}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') onDone(e.currentTarget.value.trim() || null)
        else if (e.key === 'Escape') onDone(null)
      }}
      onBlur={() => onDone(null)}
    />
  )
}

export default function FilePanel(props: Props): React.JSX.Element {
  const { side, path, entries, disabled } = props
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [anchor, setAnchor] = useState<string | null>(null)
  const [edit, setEdit] = useState<Edit | null>(null)
  const [confirm, setConfirm] = useState<string[] | null>(null)
  const [opError, setOpError] = useState<string | null>(null)
  const [dropOver, setDropOver] = useState(false)
  const [typed, setTyped] = useState<string | null>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const sorted = useMemo(() => (entries ? sortEntries(entries) : []), [entries])
  const full = (name: string): string => joinPath(side, path, name)
  const atDrives = side === 'local' && path === ''

  // A new folder starts with nothing selected and no pending question.
  const [shownPath, setShownPath] = useState(path)
  if (shownPath !== path) {
    setShownPath(path)
    setSelected(new Set())
    setAnchor(null)
    setConfirm(null)
    setEdit(null)
    setOpError(null)
  }

  const { onBusy } = props
  const busy = edit !== null || confirm !== null || typed !== null
  useEffect(() => onBusy?.(busy), [onBusy, busy])

  const run = (p: Promise<void>): void => {
    setOpError(null)
    p.then(props.onRefresh, (err: unknown) => {
      const code = err instanceof Error ? err.message : ''
      setOpError(
        code === 'FS_EXISTS'
          ? 'A file with that name already exists'
          : code === 'FS_DENIED'
            ? 'Permission denied'
            : code === 'FS_NOT_FOUND'
              ? 'Not found'
              : 'The operation failed'
      )
      props.onRefresh()
    })
  }

  const open = (e: FileEntry): void => {
    if (e.kind === 'dir') props.onNavigate(full(e.name))
    else if (e.kind === 'file') props.onSend([full(e.name)])
  }

  const click = (e: React.MouseEvent, name: string): void => {
    if (e.shiftKey && anchor) {
      const names = sorted.map((x) => x.name)
      const [a, b] = [names.indexOf(anchor), names.indexOf(name)].sort((x, y) => x - y)
      setSelected(new Set(names.slice(a, b + 1)))
      return
    }
    if (ctrlHeld(e)) {
      setSelected((s) => {
        const n = new Set(s)
        if (!n.delete(name)) n.add(name)
        return n
      })
    } else {
      setSelected(new Set([name]))
    }
    setAnchor(name)
  }

  const selectedPaths = (): string[] => [...selected].map(full)

  const onKey = (e: React.KeyboardEvent): void => {
    if (edit || confirm) return
    const names = sorted.map((x) => x.name)
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const cur = anchor ? names.indexOf(anchor) : -1
      const next =
        names[Math.min(names.length - 1, Math.max(0, cur + (e.key === 'ArrowDown' ? 1 : -1)))]
      if (next) {
        setSelected(new Set([next]))
        setAnchor(next)
      }
    } else if (e.key === 'Enter' && selected.size === 1) {
      const entry = sorted.find((x) => selected.has(x.name))
      if (entry) open(entry)
    } else if (e.key === 'Backspace') {
      const up = parentPath(side, path)
      if (up !== null) props.onNavigate(up)
    } else if (e.key === 'Delete' && selected.size > 0 && !atDrives) {
      setConfirm(selectedPaths())
    } else if (e.key === 'a' && ctrlHeld(e)) {
      e.preventDefault()
      e.stopPropagation()
      setSelected(new Set(names))
    } else if (e.key === 'F5') {
      props.onRefresh()
    }
  }

  const up = parentPath(side, path)
  const { label: sendLabel, Icon: SendIcon } = SEND[props.send]
  const drag = `${FILES_DRAG}-${props.panelId}`

  return (
    <section
      className={'file-panel' + (dropOver ? ' drop-target' : '') + (disabled ? ' disabled' : '')}
      aria-label={`${props.name} files`}
      onDragOver={(e) => {
        if (disabled || atDrives) return
        const types = e.dataTransfer.types
        const fromOther = types.includes(FILES_DRAG) && !types.includes(drag)
        const fromExplorer = side === 'remote' && types.includes('Files')
        if (!fromOther && !fromExplorer) return
        e.preventDefault()
        e.dataTransfer.dropEffect = 'copy'
        setDropOver(true)
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOver(false)
      }}
      onDrop={(e) => {
        e.preventDefault()
        setDropOver(false)
        const raw = e.dataTransfer.getData(FILES_DRAG)
        if (raw) {
          const p = JSON.parse(raw) as { panel: string; paths: string[] }
          if (p.panel !== props.panelId) props.onReceive(p.paths, false)
          return
        }
        if (side === 'remote' && e.dataTransfer.files.length > 0) {
          const paths = [...e.dataTransfer.files].map((f) => window.fuyplex.pathForFile(f))
          const ok = paths.filter((p) => p !== '')
          if (ok.length > 0) props.onReceive(ok, true)
        }
      }}
    >
      <header className="panel-head">
        <div className="panel-title">{props.head}</div>
        <div className="panel-tools">
          <button
            aria-label="Up one folder"
            title="Up one folder (Backspace)"
            disabled={disabled || up === null}
            onClick={() => up !== null && props.onNavigate(up)}
          >
            <ChevronIcon size={12} className="chevron-up" />
          </button>
          <button
            aria-label="Refresh"
            title="Refresh (F5)"
            disabled={disabled}
            onClick={props.onRefresh}
          >
            <RefreshIcon size={14} />
          </button>
          <button
            aria-label="New folder"
            title="New folder"
            disabled={disabled || atDrives}
            onClick={() => setEdit({ kind: 'new' })}
          >
            <FolderPlusIcon size={14} />
          </button>
          <button
            className="send"
            disabled={disabled || selected.size === 0 || atDrives}
            title={`${sendLabel} selected`}
            onClick={() => props.onSend(selectedPaths())}
          >
            <SendIcon size={13} />
            {sendLabel}
          </button>
        </div>
      </header>
      <input
        className="field path-field"
        aria-label={`${props.name} path`}
        spellCheck={false}
        disabled={disabled}
        value={typed ?? (atDrives ? 'This PC' : path)}
        onFocus={(e) => {
          setTyped(atDrives ? '' : path)
          e.currentTarget.select()
        }}
        onChange={(e) => setTyped(e.target.value)}
        onBlur={() => setTyped(null)}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') {
            const v = e.currentTarget.value.trim()
            setTyped(null)
            e.currentTarget.blur()
            props.onNavigate(side === 'local' && v.toLowerCase() === 'this pc' ? '' : v)
          } else if (e.key === 'Escape') {
            setTyped(null)
            e.currentTarget.blur()
          }
        }}
      />
      {confirm && (
        <div className="panel-confirm" role="alert">
          <span>
            {side === 'local'
              ? `Move ${confirm.length === 1 ? 'this item' : `${confirm.length} items`} to the Recycle Bin?`
              : `Delete ${confirm.length === 1 ? 'this item' : `${confirm.length} items`} permanently? Folders are deleted with everything in them.`}
          </span>
          <button onClick={() => setConfirm(null)}>Cancel</button>
          <button
            className="danger"
            onClick={() => {
              const paths = confirm
              setConfirm(null)
              run(props.onDelete(paths))
            }}
          >
            Delete
          </button>
        </div>
      )}
      {(opError || props.error) && (
        <div className="panel-error" role="alert">
          {opError ?? props.error}
        </div>
      )}
      <div
        ref={listRef}
        className="file-list"
        tabIndex={0}
        onKeyDown={onKey}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) setSelected(new Set())
        }}
      >
        {edit?.kind === 'new' && (
          <NameField
            initial="New folder"
            label="Folder name"
            onDone={(name) => {
              setEdit(null)
              if (name) run(props.onMkdir(name))
            }}
          />
        )}
        {entries === null && !props.error && !disabled && (
          <div className="file-empty">Loading…</div>
        )}
        {entries !== null && sorted.length === 0 && <div className="file-empty">Empty folder</div>}
        <table className="file-table">
          <tbody>
            {sorted.map((e) => {
              const isSel = selected.has(e.name)
              const Glyph = e.kind === 'file' ? FileIcon : FolderIcon
              return (
                <tr
                  key={e.name}
                  aria-selected={isSel}
                  className={isSel ? 'selected' : ''}
                  draggable={!atDrives}
                  onMouseDown={(ev) => {
                    if (ev.button === 0) click(ev, e.name)
                    else if (!isSel) setSelected(new Set([e.name]))
                  }}
                  onDoubleClick={() => open(e)}
                  onContextMenu={(ev) => ev.preventDefault()}
                  onDragStart={(ev) => {
                    const names = isSel ? [...selected] : [e.name]
                    ev.dataTransfer.setData(
                      FILES_DRAG,
                      JSON.stringify({ panel: props.panelId, paths: names.map(full) })
                    )
                    // Marks the source panel so a panel ignores its own rows.
                    ev.dataTransfer.setData(drag, '1')
                    ev.dataTransfer.effectAllowed = 'copy'
                  }}
                >
                  <td className="col-name">
                    <Glyph size={14} className={`file-glyph ${e.kind}`} />
                    {edit?.kind === 'rename' && edit.entry.name === e.name ? (
                      <NameField
                        initial={e.name}
                        label="New name"
                        onDone={(name) => {
                          setEdit(null)
                          if (name && name !== e.name) run(props.onRename(e, name))
                        }}
                      />
                    ) : (
                      <span className="file-name">{e.name}</span>
                    )}
                  </td>
                  <td className="col-size">{e.kind === 'file' ? formatBytes(e.size) : ''}</td>
                  <td className="col-date">{formatDate(e.mtime)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <footer className="panel-foot">
        {selected.size > 0
          ? `${selected.size} selected`
          : entries
            ? `${entries.length} item${entries.length === 1 ? '' : 's'}`
            : ''}
        {!atDrives && selected.size > 0 && (
          <span className="foot-actions">
            {selected.size === 1 &&
              props.onEditFile &&
              sorted.find((x) => selected.has(x.name))?.kind === 'file' && (
                <button
                  title="Open in your editor; every save is uploaded"
                  onClick={() => props.onEditFile?.(selectedPaths()[0])}
                >
                  Edit
                </button>
              )}
            {selected.size === 1 && (
              <button
                onClick={() => {
                  const entry = sorted.find((x) => selected.has(x.name))
                  if (entry) setEdit({ kind: 'rename', entry })
                }}
              >
                Rename
              </button>
            )}
            <button className="danger-text" onClick={() => setConfirm(selectedPaths())}>
              Delete
            </button>
          </span>
        )}
      </footer>
    </section>
  )
}
