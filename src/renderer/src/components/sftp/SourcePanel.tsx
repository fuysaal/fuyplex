import { useCallback, useEffect, useRef, useState } from 'react'
import type { Host } from '../../../../shared/types'
import type { FileEntry, Side, SftpStatus } from '../../../../shared/sftp'
import FilePanel, { type SendKind } from './FilePanel'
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
          if (pathRef.current === path) setList({ path, entries, error: null })
        },
        (err: unknown) => {
          if (pathRef.current === path) setList({ path, entries: [], error: errorText(err) })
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
    if (startPath === undefined) return home()
    window.fuyplex.sftpList(sid, startPath).then(() => load(startPath), home)
  }, [status?.state, sid, load, startPath])

  const state: SftpStatus['state'] = remote ? (status?.state ?? 'connecting') : 'ready'
  const ready = state === 'ready' && (!remote || sid !== null)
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
    <div className="file-side" data-sftp-state={state}>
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
        head={picker}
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
                        ? 'The editor could not be started (Settings > Features)'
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
