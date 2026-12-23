import { useCallback, useEffect, useRef, useState } from 'react'
import type { Host } from '../../../../shared/types'
import type { FileEntry, Side, SftpStatus } from '../../../../shared/sftp'
import FilePanel, { type SendKind } from './FilePanel'
import { terminalFolder } from '../../terminalFolder'
import { TerminalIcon } from '../Icons'
import { joinPath } from './paths'
import { sourceFromKey, sourceKey, type Source } from './source'

/** What the pane needs to know about a panel to copy between the two. */
export interface PanelInfo {
  side: Side
  /** SFTP session id; null for this PC. */
  sid: string | null
  path: string
  ready: boolean
  state: SftpStatus['state']
}

export interface PanelHandle {
  reload(): void
}

interface Props {
  panelId: 'left' | 'right'
  source: Source
  name: string
  /** SSH hosts the picker offers. */
  hosts: Host[]
  /** Open terminal connections the picker offers. */
  terminals: Source[]
  send: SendKind
  /** Remote files can be edited in the local editor. */
  remoteEdit: boolean
  /** A terminal's panel starts out following the terminal's folder. */
  followTerminal: boolean
  onEditError(text: string): void
  onSource(s: Source): void
  onInfo(info: PanelInfo): void
  onHandle(h: PanelHandle | null): void
  onSend(paths: string[]): void
  onReceive(paths: string[], fromExplorer: boolean): void
}

interface Listing {
  path: string
  entries: FileEntry[] | null
  error: string | null
}

/** Time a command gets to change the folder before it is asked for. */
const AFTER_ENTER_MS = 400

const LIST_ERRORS: Record<string, string> = {
  FS_NOT_FOUND: 'This folder does not exist',
  FS_DENIED: 'Permission denied',
  NOT_READY: 'Not connected'
}

const errorText = (err: unknown): string =>
  LIST_ERRORS[err instanceof Error ? err.message : ''] ?? 'Could not read this folder'

/**
 * One side of the file browser. Remount it (key = source) to switch sources: the
 * old SFTP session closes with it.
 */
export default function SourcePanel(props: Props): React.JSX.Element {
  const { source, hosts } = props
  const remote = source.kind !== 'local'
  const side: Side = remote ? 'remote' : 'local'
  const [sid, setSid] = useState<string | null>(null)
  const [status, setStatus] = useState<SftpStatus | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [list, setList] = useState<Listing>({
    path: remote ? '/' : '',
    entries: null,
    error: null
  })
  /** The first folder is shown (or failed), so following cannot race it. */
  const [arrived, setArrived] = useState(false)
  const [follow, setFollow] = useState(props.followTerminal)
  /** A name is being typed or a question is open: the folder must not change under it. */
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const sidRef = useRef<string | null>(null)
  const pathRef = useRef(list.path)
  const latest = useRef(props)
  useEffect(() => {
    latest.current = props
  })

  const load = useCallback(
    (path: string): void => {
      pathRef.current = path
      setList((s) => ({ path, entries: s.path === path ? s.entries : null, error: null }))
      const id = sidRef.current
      const req = !remote
        ? window.fuyplex.localList(path)
        : id
          ? window.fuyplex.sftpList(id, path)
          : Promise.reject(new Error('NOT_READY'))
      req.then(
        (entries) => {
          if (pathRef.current !== path) return
          setList({ path, entries, error: null })
          setArrived(true)
        },
        (err: unknown) => {
          if (pathRef.current !== path) return
          setList({ path, entries: [], error: errorText(err) })
          setArrived(true)
        }
      )
    },
    [remote]
  )

  useEffect(() => {
    latest.current.onHandle({ reload: () => load(pathRef.current) })
    return () => latest.current.onHandle(null)
  }, [load])

  // This PC starts in the user's home folder.
  useEffect(() => {
    if (!remote) void window.fuyplex.localHome().then(load)
  }, [remote, load])

  // One SFTP session per attempt; closed when the panel goes away.
  const hostId = source.kind === 'ssh' ? source.hostId : null
  const termId = source.kind === 'session' ? source.sessionId : null
  const startPath = source.kind === 'session' ? source.startPath : undefined
  /** Folder the terminal was last seen in: the panel moves only when this changes. */
  const seen = useRef(startPath ?? null)
  useEffect(() => {
    if (hostId === null && termId === null) return
    let disposed = false
    let id: string | null = null
    const early = new Map<string, SftpStatus>()
    const offStatus = window.fuyplex.onSftpStatus((s) => {
      if (id === null) early.set(s.id, s)
      else if (s.id === id) setStatus(s)
    })
    window.fuyplex.sftpOpen(hostId !== null ? { hostId } : { sessionId: termId! }).then(
      (r) => {
        if (disposed) return window.fuyplex.sftpClose(r.id)
        id = r.id
        sidRef.current = r.id
        setSid(r.id)
        const first = early.get(r.id)
        if (first) setStatus(first)
      },
      (err: unknown) => {
        if (disposed) return
        const code = err instanceof Error ? err.message : ''
        setStatus({
          id: '',
          state: 'closed',
          error:
            code === 'NOT_SSH'
              ? 'This host is not an SSH host'
              : code === 'NOT_READY' && termId !== null
                ? 'The terminal is closed'
                : code === 'SESSION_LIMIT'
                  ? 'Too many file sessions are open'
                  : code === 'FEATURE_OFF'
                    ? 'SFTP is switched off. Turn it on in Settings > Features.'
                    : 'Could not start SFTP',
          info: null
        })
      }
    )
    return () => {
      disposed = true
      offStatus()
      if (id) window.fuyplex.sftpClose(id)
      sidRef.current = null
    }
  }, [hostId, termId, attempt])

  // After login: the terminal's folder when given (if it can be read), else home.
  useEffect(() => {
    if (status?.state !== 'ready' || !sid) return
    const home = (): void => {
      window.fuyplex.sftpHome(sid).then(load, () => load('/'))
    }
    const first = seen.current ?? startPath
    if (first === undefined) return home()
    window.fuyplex.sftpList(sid, first).then(() => load(first), home)
  }, [status?.state, sid, load, startPath])

  const state: SftpStatus['state'] = remote ? (status?.state ?? 'connecting') : 'ready'
  const ready = state === 'ready' && (!remote || sid !== null)
  // Goes where the terminal goes. Shells that do not tell their folder are asked, but
  // only while this panel is on screen: when it appears and after Enter in the terminal.
  useEffect(() => {
    if (!follow || busy || !ready || !arrived || termId === null || !sid) return
    let turn = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const go = async (): Promise<void> => {
      const mine = ++turn
      const told = terminalFolder.last(termId)
      const path = told ?? (await window.fuyplex.sessionCwd(termId).catch(() => null))
      if (mine !== turn || !path?.startsWith('/') || path === seen.current) return
      seen.current = path
      const before = pathRef.current
      if (path === before) return
      // Not readable for the login user (a root terminal): the panel stays where it is.
      const entries = await window.fuyplex.sftpList(sid, path).catch(() => null)
      if (mine !== turn || !entries || pathRef.current !== before) return
      pathRef.current = path
      setList({ path, entries, error: null })
    }
    let visible = false
    const seenOnScreen = new IntersectionObserver((e) => {
      const now = e[e.length - 1].isIntersecting
      if (now && !visible) void go()
      visible = now
    })
    if (box.current) seenOnScreen.observe(box.current)
    const off = terminalFolder.watch(termId, {
      folder: () => {
        if (visible) void go()
      },
      ran: () => {
        if (!visible || terminalFolder.last(termId) !== null) return
        clearTimeout(timer)
        timer = setTimeout(() => void go(), AFTER_ENTER_MS)
      }
    })
    return () => {
      turn = -1
      clearTimeout(timer)
      seenOnScreen.disconnect()
      off()
    }
  }, [follow, busy, ready, arrived, termId, sid])

  useEffect(() => {
    latest.current.onInfo({ side, sid: remote ? sid : null, path: list.path, ready, state })
  }, [side, remote, sid, list.path, ready, state])

  const at = (name: string): string => joinPath(side, pathRef.current, name)
  const host = hostId ? hosts.find((h) => h.id === hostId) : undefined
  const picker = (
    <select
      className="source-picker"
      aria-label={`${props.panelId === 'left' ? 'Left' : 'Right'} panel source`}
      title={
        host
          ? `${host.username}@${host.host}`
          : source.kind === 'session'
            ? `${source.title}, over the terminal's connection`
            : 'Files on this PC'
      }
      value={sourceKey(source)}
      onChange={(e) => props.onSource(sourceFromKey(e.target.value, props.terminals))}
    >
      <option value="local">This PC</option>
      {props.terminals.map((t) => (
        <option key={sourceKey(t)} value={sourceKey(t)}>
          {t.kind === 'session' ? `${t.title} (terminal)` : sourceKey(t)}
        </option>
      ))}
      {hostId && !host && <option value={sourceKey(source)}>Deleted host</option>}
      {hosts.map((h) => (
        <option key={h.id} value={`ssh:${h.id}`}>
          {h.name}
        </option>
      ))}
    </select>
  )

  return (
    <div className="file-side" ref={box} data-sftp-state={state}>
      {remote && state !== 'ready' && (
        <div className={'sftp-banner ' + (state === 'closed' ? 'error' : '')} role="status">
          {state === 'closed'
            ? `Disconnected${status?.error ? `: ${status.error}` : ''}`
            : (status?.info ?? 'Connecting…')}
          {state === 'closed' && (
            <button
              onClick={() => {
                setStatus(null)
                setSid(null)
                setAttempt((n) => n + 1)
              }}
            >
              Reconnect
            </button>
          )}
        </div>
      )}
      <FilePanel
        side={side}
        panelId={props.panelId}
        name={props.name}
        onBusy={setBusy}
        head={
          termId === null ? (
            picker
          ) : (
            <span className="source-head">
              {picker}
              <button
                type="button"
                className="follow-terminal"
                aria-pressed={follow}
                aria-label="Follow the terminal's folder"
                title={
                  follow
                    ? "Following the terminal's folder (click to stop)"
                    : "Follow the terminal's folder"
                }
                onClick={() => {
                  // Turned on: go to the terminal's folder now, changed or not.
                  if (!follow) seen.current = null
                  setFollow(!follow)
                }}
              >
                <TerminalIcon />
              </button>
            </span>
          )
        }
        send={props.send}
        path={list.path}
        entries={ready ? list.entries : []}
        error={list.error}
        disabled={!ready}
        onNavigate={load}
        onRefresh={() => load(pathRef.current)}
        onMkdir={(name) =>
          remote
            ? window.fuyplex.sftpMkdir(sid!, pathRef.current, name)
            : window.fuyplex.localMkdir(pathRef.current, name)
        }
        onRename={(e, name) =>
          remote
            ? window.fuyplex.sftpRename(sid!, at(e.name), name)
            : window.fuyplex.localRename(at(e.name), name)
        }
        onDelete={(p) =>
          remote ? window.fuyplex.sftpRemove(sid!, p) : window.fuyplex.localTrash(p)
        }
        onSend={props.onSend}
        onEditFile={
          remote && props.remoteEdit && sid
            ? (p) =>
                void window.fuyplex.sftpEdit(sid, p).catch((err: unknown) => {
                  const code = err instanceof Error ? err.message : ''
                  props.onEditError(
                    code === 'TOO_LARGE'
                      ? 'Files over 50 MB are not opened for editing'
                      : code === 'OPEN_FAILED'
                        ? 'The editor could not be started (Settings > Connections)'
                        : 'The file could not be opened'
                  )
                })
            : undefined
        }
        onReceive={props.onReceive}
      />
    </div>
  )
}
