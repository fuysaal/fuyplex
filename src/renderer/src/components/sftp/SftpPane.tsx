import { useEffect, useRef, useState } from 'react'
import type { Host } from '../../../../shared/types'
import type { EditStatus, SftpStatus, TransferInfo } from '../../../../shared/sftp'
import SourcePanel, { type PanelHandle, type PanelInfo } from './SourcePanel'
import TransferList from './TransferList'
import { panelNames, sendKind, sourceKey, type Source } from './source'

interface Props {
  /** What the pane was opened for: shown on the right, this PC on the left. */
  source: Source
  /** Saved hosts; SSH ones can be picked for either panel. */
  hosts: Host[]
  /** Settings > Features: edit remote files locally. */
  remoteEdit: boolean
  /** Settings > Connections: panels of a terminal start out following its folder. */
  followTerminal: boolean
  focused: boolean
  onFocus(): void
}

type PanelId = 'left' | 'right'

const EMPTY: PanelInfo = { side: 'local', sid: null, path: '', ready: false, state: 'connecting' }

/**
 * Two-panel file browser with a transfer queue. Each panel shows this PC or any
 * saved SSH host, so files go PC ↔ server and server ↔ server.
 */
export default function SftpPane({
  source,
  hosts,
  remoteEdit,
  followTerminal,
  focused,
  onFocus
}: Props): React.JSX.Element {
  const [sources, setSources] = useState<Record<PanelId, Source>>({
    left: { kind: 'local' },
    right: source
  })
  // The terminal this pane was opened from stays pickable on both sides.
  const terminals = source.kind === 'session' ? [source] : []
  const [info, setInfo] = useState<Record<PanelId, PanelInfo>>({ left: EMPTY, right: EMPTY })
  const infoRef = useRef(info)
  const handles = useRef<Record<PanelId, PanelHandle | null>>({ left: null, right: null })
  // Transfers are tagged with this pane, so its list shows only its own.
  const [owner] = useState(() => crypto.randomUUID())
  const [xfers, setXfers] = useState<Map<string, TransferInfo>>(new Map())
  const sshHosts = hosts.filter((h) => h.protocol === 'ssh')

  // Which source each SFTP session was opened for: after a reconnect, a transfer of the
  // old session can go on over the new one.
  const [places, setPlaces] = useState<ReadonlyMap<string, string>>(new Map())

  const setPanel = (id: PanelId, i: PanelInfo): void => {
    const { sid } = i
    if (sid !== null) {
      const key = sourceKey(sources[id])
      setPlaces((m) => (m.get(sid) === key ? m : new Map(m).set(sid, key)))
    }
    infoRef.current = { ...infoRef.current, [id]: i }
    setInfo(infoRef.current)
  }

  // A finished transfer refreshes every panel showing the side it wrote to.
  useEffect(() => {
    const apply = (t: TransferInfo): void => {
      if (t.owner !== owner) return
      setXfers((m) => new Map(m).set(t.id, t))
      if (t.status !== 'done') return
      for (const id of ['left', 'right'] as const) {
        if (infoRef.current[id].sid === t.to) handles.current[id]?.reload()
      }
    }
    const off = window.fuyplex.onTransfer(apply)
    void window.fuyplex.listTransfers().then((all) => all.forEach(apply))
    return off
  }, [owner])
  // Runs before the panels close their sessions, so part files can still be deleted.
  useEffect(() => () => window.fuyplex.clearTransfers(owner, true), [owner])

  // Remote files open in the local editor, for this pane's sessions.
  const [edits, setEdits] = useState<Map<string, EditStatus>>(new Map())
  const [editError, setEditError] = useState<string | null>(null)
  useEffect(() => {
    const apply = (e: EditStatus): void =>
      setEdits((m) => {
        const n = new Map(m)
        if (e.state === 'closed') n.delete(e.id)
        else n.set(e.id, e)
        return n
      })
    const off = window.fuyplex.onEditStatus(apply)
    void window.fuyplex.sftpEdits().then((all) => all.forEach(apply))
    return off
  }, [])
  const mine = [...edits.values()].filter(
    (e) => e.sessionId === info.left.sid || e.sessionId === info.right.sid
  )

  const clearFinished = (): void => {
    window.fuyplex.clearTransfers(owner)
    setXfers(
      (m) => new Map([...m].filter(([, t]) => t.status === 'queued' || t.status === 'running'))
    )
  }

  /** Copies `paths` (on `src`) into the folder shown by panel `to`. */
  const copyTo = (to: PanelId, paths: string[], src: PanelInfo): void => {
    const b = infoRef.current[to]
    if (!src.ready || !b.ready || paths.length === 0 || b.path === '') return
    void window.fuyplex
      .startTransfer({ owner, from: src.sid, to: b.sid, sources: paths, targetDir: b.path })
      .catch((err: unknown) => console.error('transfer start failed', err))
  }
  /** Files dropped from Explorer are on this PC, whatever the panels show. */
  const THIS_PC: PanelInfo = { ...EMPTY, ready: true, state: 'ready' }

  const live = new Set(
    [info.left, info.right].flatMap((i) => (i.ready && i.sid ? [places.get(i.sid)] : []))
  )
  const isLive = (t: TransferInfo): boolean =>
    [t.from, t.to].every((s) => s === null || (places.has(s) && live.has(places.get(s))))
  const states: SftpStatus['state'][] = [info.left.state, info.right.state]
  const paneState = states.includes('closed')
    ? 'closed'
    : states.every((s) => s === 'ready')
      ? 'ready'
      : 'connecting'
  const names = panelNames(info.left.side, info.right.side)

  const panel = (id: PanelId, n: number): React.JSX.Element => {
    const other: PanelId = id === 'left' ? 'right' : 'left'
    return (
      <SourcePanel
        // Unique per side: both panels may show the same host.
        key={`${id}:${sourceKey(sources[id])}`}
        panelId={id}
        source={sources[id]}
        name={names[n]}
        hosts={sshHosts}
        terminals={terminals}
        remoteEdit={remoteEdit}
        followTerminal={followTerminal}
        onEditError={setEditError}
        send={sendKind(info[id].side, info[other].side)}
        onSource={(s) => setSources((x) => ({ ...x, [id]: s }))}
        onInfo={(i) => setPanel(id, i)}
        onHandle={(h) => {
          handles.current[id] = h
        }}
        onSend={(p) => copyTo(other, p, infoRef.current[id])}
        onReceive={(p, fromExplorer) =>
          copyTo(id, p, fromExplorer ? THIS_PC : infoRef.current[other])
        }
      />
    )
  }

  return (
    <div
      className={'sftp-pane' + (focused ? ' focused' : '')}
      onMouseDown={onFocus}
      data-sftp-state={paneState}
    >
      <div className="sftp-panels">
        {panel('left', 0)}
        {panel('right', 1)}
      </div>
      {(mine.length > 0 || editError) && (
        <section className="edits" aria-label="Files being edited">
          {editError && (
            <div className="edit-row error" role="alert">
              {editError}
              <button className="link-button" onClick={() => setEditError(null)}>
                Dismiss
              </button>
            </div>
          )}
          {mine.map((e) => (
            <div key={e.id} className={`edit-row ${e.state}`} aria-label={`Editing ${e.path}`}>
              <span className="edit-path">{e.path}</span>
              <span className="edit-state" role="status">
                {e.state === 'open'
                  ? 'Open in the editor: saves are uploaded'
                  : e.state === 'uploading'
                    ? 'Uploading…'
                    : e.state === 'saved'
                      ? `Uploaded ${new Date(e.at).toLocaleTimeString()}`
                      : e.state === 'conflict'
                        ? 'Changed on the server since you opened it: not uploaded'
                        : (e.error ?? 'Upload failed')}
              </span>
              {e.state === 'conflict' && (
                <button onClick={() => window.fuyplex.sftpEditForce(e.id)}>Upload anyway</button>
              )}
              <button onClick={() => window.fuyplex.sftpEditStop(e.id)}>Stop editing</button>
            </div>
          ))}
        </section>
      )}
      <TransferList transfers={[...xfers.values()]} isLive={isLive} onClear={clearFinished} />
    </div>
  )
}
