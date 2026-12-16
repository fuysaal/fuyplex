import { useEffect, useState } from 'react'
import type { Host } from '../../../../shared/types'
import {
  MAX_RUN,
  MAX_WORKSPACE_NAME,
  leafIds,
  type SavedPane,
  type Snapshot,
  type Workspace
} from '../../../../shared/snapshot'

interface Props {
  take(): Snapshot
  open(s: Snapshot): void
  onChanged(): void
}

function describe(p: SavedPane, hosts: Host[]): string {
  const s = p.spec
  const at = p.cwd ? ` in ${p.cwd}` : ''
  switch (s.kind) {
    case 'local':
      return `${s.shell ?? 'Default shell'}${at}`
    case 'ssh': {
      const t = s.spec
      const name =
        'hostId' in t ? (hosts.find((h) => h.id === t.hostId)?.name ?? 'Deleted host') : t.target
      return `SSH ${name}${at}`
    }
    case 'sftp':
      return `SFTP ${hosts.find((h) => h.id === s.source.hostId)?.name ?? 'Deleted host'}`
    case 'logs':
      return 'Logs'
    case 'project':
      return 'Project'
  }
}

/** One workspace: name, the command each terminal runs on open, open / delete. */
function Card({
  ws,
  hosts,
  onOpen,
  take,
  onSaved
}: {
  ws: Workspace
  hosts: Host[]
  /** Opens the workspace as shown, unsaved command edits included. */
  onOpen(s: Snapshot): void
  /** The open tabs, to replace the saved layout. */
  take(): Snapshot
  onSaved(): void
}): React.JSX.Element {
  const [name, setName] = useState(ws.name)
  const [panes, setPanes] = useState(ws.snapshot.panes)
  const [confirm, setConfirm] = useState(false)
  const [replacing, setReplacing] = useState(false)
  // A save or replace stored a new version: show it (other cards keep their edits).
  const stored = JSON.stringify(ws)
  const [shown, setShown] = useState(stored)
  if (shown !== stored) {
    setShown(stored)
    setName(ws.name)
    setPanes(ws.snapshot.panes)
  }
  const [status, setStatus] = useState<string | null>(null)
  const dirty =
    name.trim() !== ws.name || JSON.stringify(panes) !== JSON.stringify(ws.snapshot.panes)
  const save = (): void => {
    window.fuyplex
      .saveWorkspace({ id: ws.id, name: name.trim(), snapshot: { ...ws.snapshot, panes } })
      .then(
        () => {
          setStatus('Saved')
          onSaved()
        },
        () => setStatus('Could not save (check the name)')
      )
  }
  const replace = (): void => {
    setReplacing(false)
    const snap = take()
    if (snap.tabs.length === 0) return setStatus('No tabs can be saved')
    window.fuyplex.saveWorkspace({ id: ws.id, name: name.trim() || ws.name, snapshot: snap }).then(
      () => {
        setStatus('Replaced with the open tabs')
        onSaved()
      },
      () => setStatus('Could not save the open tabs')
    )
  }
  return (
    <section className="ws-card" aria-label={`Workspace ${ws.name}`}>
      <div className="ws-head">
        <input
          className="field"
          aria-label="Workspace name"
          value={name}
          maxLength={MAX_WORKSPACE_NAME}
          onChange={(e) => setName(e.target.value)}
        />
        <button className="primary" onClick={() => onOpen({ ...ws.snapshot, panes })}>
          Open
        </button>
        <button onClick={() => setReplacing(true)}>Replace with open tabs</button>
        <button className="danger-text" onClick={() => setConfirm(true)}>
          Delete
        </button>
      </div>
      {confirm && (
        <div className="panel-confirm" role="alert">
          <span>Delete this workspace?</span>
          <button
            className="danger"
            onClick={() => void window.fuyplex.removeWorkspace(ws.id).then(onSaved)}
          >
            Delete
          </button>
          <button onClick={() => setConfirm(false)}>Cancel</button>
        </div>
      )}
      {replacing && (
        <div className="panel-confirm" role="alert">
          <span>
            Save the tabs open now in place of this layout? Commands of panes opened from a
            workspace are kept.
          </span>
          <button className="primary" onClick={replace}>
            Replace
          </button>
          <button onClick={() => setReplacing(false)}>Cancel</button>
        </div>
      )}
      {ws.snapshot.tabs.map((t, ti) => (
        <div key={ti} className="ws-tab">
          <div className="ws-tab-title">{t.title}</div>
          {leafIds(t.root).map((id) => {
            const p = panes[id]
            if (!p) return null
            const term = p.spec.kind === 'local' || p.spec.kind === 'ssh'
            return (
              <div key={id} className="ws-pane">
                <span className="ws-pane-what" title={describe(p, hosts)}>
                  {describe(p, hosts)}
                </span>
                {term && (
                  <input
                    className="field mono"
                    aria-label={`Command for ${describe(p, hosts)}`}
                    placeholder="Command to run on open (optional)"
                    spellCheck={false}
                    maxLength={MAX_RUN}
                    value={p.run ?? ''}
                    onChange={(e) => {
                      const run = e.target.value
                      setPanes((m) => {
                        const next = { ...m[id] }
                        if (run) next.run = run
                        else delete next.run
                        return { ...m, [id]: next }
                      })
                    }}
                  />
                )}
              </div>
            )
          })}
        </div>
      ))}
      <div className="ws-foot">
        {status && <span role="status">{status}</span>}
        <button disabled={!dirty || name.trim() === ''} onClick={save}>
          Save changes
        </button>
      </div>
    </section>
  )
}

/** Settings > Workspaces: save the open tabs as a layout and edit saved ones. */
export default function WorkspacesPane({ take, open, onChanged }: Props): React.JSX.Element {
  const [list, setList] = useState<Workspace[] | null>(null)
  const [hosts, setHosts] = useState<Host[]>([])
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const refresh = (): void => {
    window.fuyplex.listWorkspaces().then(setList, () => setList([]))
    onChanged()
  }
  useEffect(() => {
    window.fuyplex.listWorkspaces().then(setList, () => setList([]))
    window.fuyplex.listHosts().then(setHosts, () => setHosts([]))
  }, [])

  const saveNew = (): void => {
    const n = name.trim().toLowerCase()
    if (list?.some((w) => w.name.toLowerCase() === n))
      return setError('A workspace with this name exists; use "Replace with open tabs" on it')
    const snap = take()
    if (snap.tabs.length === 0) return setError('No tabs can be saved')
    window.fuyplex.saveWorkspace({ name: name.trim(), snapshot: snap }).then(
      () => {
        setName('')
        setError(null)
        refresh()
      },
      () => setError('Could not save the workspace')
    )
  }

  return (
    <div>
      <h2 className="pane-title">Workspaces</h2>
      <p className="hint">
        A workspace reopens several tabs at once: their splits, shells, servers and folders, and a
        command per terminal (for example <code>claude</code> or <code>npm run dev</code>). Open one
        from Ctrl+K.
      </p>
      <div className="ws-new">
        <input
          className="field"
          aria-label="New workspace name"
          placeholder="Name for the open tabs"
          maxLength={MAX_WORKSPACE_NAME}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && name.trim()) saveNew()
          }}
        />
        <button className="primary" disabled={name.trim() === ''} onClick={saveNew}>
          Save open tabs
        </button>
      </div>
      {error && <p className="form-error">{error}</p>}
      {list?.length === 0 && <p className="hint">No workspaces yet.</p>}
      {list?.map((w) => (
        <Card key={w.id} ws={w} hosts={hosts} onOpen={open} take={take} onSaved={refresh} />
      ))}
    </div>
  )
}
