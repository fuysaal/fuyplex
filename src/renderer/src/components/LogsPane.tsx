import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Settings } from '../../../shared/types'
import { RETENTION_LABELS, type LogEntry, type LogVerdict } from '../../../shared/logs'
import CastPlayer from './CastPlayer'
import { formatBytes, formatDate } from './sftp/paths'
import { FileIcon, FolderIcon, RefreshIcon } from './Icons'

interface Props {
  settings: Settings
  focused: boolean
  onFocus(): void
  onOpenSettings(): void
}

/** Lines drawn at most; a longer view shows its end. */
const MAX_LINES = 20_000

function retentionText(s: Settings): string {
  if (s.logRetention === 'never') return 'Logs are kept until you delete them.'
  const period =
    s.logRetention === 'custom'
      ? `${s.logRetentionDays} day${s.logRetentionDays === 1 ? '' : 's'}`
      : RETENTION_LABELS[s.logRetention]
  return `Logs not written to for ${period} are deleted automatically.`
}

/** `line` with every case-insensitive `q` wrapped in <mark>. */
function highlight(line: string, q: string): React.ReactNode {
  if (!q) return line
  const out: React.ReactNode[] = []
  const lower = line.toLowerCase()
  let at = 0
  for (let i = lower.indexOf(q); i >= 0; i = lower.indexOf(q, i + q.length)) {
    if (i > at) out.push(line.slice(at, i))
    out.push(<mark key={i}>{line.slice(i, i + q.length)}</mark>)
    at = i + q.length
  }
  if (at < line.length) out.push(line.slice(at))
  return out
}

/** Session logs: list, read, search, export and delete. */
export default function LogsPane({
  settings,
  focused,
  onFocus,
  onOpenSettings
}: Props): React.JSX.Element {
  const [dir, setDir] = useState('')
  const [logs, setLogs] = useState<LogEntry[] | null>(null)
  const [filter, setFilter] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [view, setView] = useState<{ name: string; text: string; truncated: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [onlyMatches, setOnlyMatches] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [verdict, setVerdict] = useState<LogVerdict | 'checking' | null>(null)
  const [cast, setCast] = useState<string | null>(null)

  const refresh = useCallback((): void => {
    window.fuyplex.listLogs().then(
      (r) => {
        setDir(r.dir)
        setLogs(r.logs)
      },
      () => setLogs([])
    )
  }, [])
  // Sessions end and start while the tab is open: keep the list current.
  useEffect(() => {
    refresh()
    const t = setInterval(refresh, 3000)
    return () => clearInterval(t)
  }, [refresh])

  const open = (name: string): void => {
    setSelected(name)
    setConfirm(false)
    setError(null)
    setVerdict(null)
    setCast(null)
    window.fuyplex.readLog(name).then(
      (r) => setView({ name, ...r }),
      () => {
        setView(null)
        setError('This log could not be read (it may have been deleted)')
      }
    )
  }

  const shown = useMemo(() => {
    const f = filter.trim().toLowerCase()
    return (logs ?? []).filter(
      (l) => !f || l.label.toLowerCase().includes(f) || l.name.toLowerCase().includes(f)
    )
  }, [logs, filter])

  const q = query.trim().toLowerCase()
  const lines = useMemo(() => (view ? view.text.split('\n') : []), [view])
  const matching = useMemo(
    () => (q ? lines.filter((l) => l.toLowerCase().includes(q)) : lines),
    [lines, q]
  )
  const hits = q ? matching.length : 0
  const visible = onlyMatches && q ? matching : lines
  const cut = visible.length > MAX_LINES
  const drawn = cut ? visible.slice(-MAX_LINES) : visible
  const entry = logs?.find((l) => l.name === selected)

  const remove = (): void => {
    if (!selected) return
    window.fuyplex.trashLogs([selected]).then(
      () => {
        setSelected(null)
        setView(null)
        setConfirm(false)
        refresh()
      },
      (err: unknown) =>
        setError(
          err instanceof Error && err.message === 'LOG_OPEN'
            ? 'Its session is still open: close it first'
            : 'The log could not be deleted'
        )
    )
  }

  return (
    <div className={'logs-pane' + (focused ? ' focused' : '')} onMouseDown={onFocus}>
      {!settings.sessionLogging && (
        <div className="sftp-banner" role="status">
          Session logging is off: new sessions are not recorded.
          <button onClick={onOpenSettings}>Turn on in Settings</button>
        </div>
      )}
      <div className="logs-body">
        <section className="logs-list" aria-label="Session logs">
          <header className="panel-head">
            <span className="panel-title">Logs</span>
            <div className="panel-tools">
              <button aria-label="Refresh" title="Refresh" onClick={refresh}>
                <RefreshIcon size={14} />
              </button>
              <button
                aria-label="Open log folder"
                title={dir ? `Open ${dir}` : 'Open log folder'}
                onClick={() => window.fuyplex.openLogFolder()}
              >
                <FolderIcon size={14} />
              </button>
            </div>
          </header>
          <input
            className="field path-field logs-filter"
            aria-label="Filter logs"
            placeholder="Filter by host, shell or date"
            spellCheck={false}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={(e) => e.stopPropagation()}
          />
          <ul className="logs-items">
            {logs === null && <li className="logs-empty">Loading…</li>}
            {logs !== null && shown.length === 0 && (
              <li className="logs-empty">{logs.length === 0 ? 'No logs yet' : 'No match'}</li>
            )}
            {shown.map((l) => (
              <li key={l.name}>
                <button
                  className={'logs-item' + (l.name === selected ? ' selected' : '')}
                  aria-label={`Log ${l.label} ${formatDate(l.started)}`}
                  onClick={() => open(l.name)}
                >
                  <FileIcon size={14} className="file-glyph file" />
                  <span className="logs-item-text">
                    <span className="logs-item-label">{l.label}</span>
                    <span className="logs-item-meta">
                      {formatDate(l.started)} · {formatBytes(l.size)}
                      {l.open ? ' · recording' : ''}
                      {l.cast ? ' · ▶' : ''}
                    </span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <footer className="panel-foot logs-foot">{retentionText(settings)}</footer>
        </section>
        <section className="logs-view" aria-label="Log text">
          {view && entry ? (
            <>
              <header className="panel-head">
                <span className="panel-title" title={view.name}>
                  {entry.label} · {formatDate(entry.started)}
                </span>
                <div className="panel-tools">
                  {entry.checksum && (
                    <button
                      title="Compare with the SHA-256 written when the session ended"
                      onClick={() => {
                        setVerdict('checking')
                        window.fuyplex.verifyLog(view.name).then(setVerdict, () => setVerdict(null))
                      }}
                    >
                      Verify
                    </button>
                  )}
                  {verdict && (
                    <span className={`log-verdict ${verdict}`} role="status">
                      {verdict === 'checking'
                        ? 'Checking…'
                        : verdict === 'ok'
                          ? '✓ Unchanged'
                          : verdict === 'modified'
                            ? '✗ Changed since it was written'
                            : 'No checksum'}
                    </span>
                  )}
                  {entry.cast && (
                    <button
                      onClick={() =>
                        window.fuyplex
                          .readCast(view.name)
                          .then(setCast, (err: unknown) =>
                            setError(
                              err instanceof Error && err.message === 'TOO_LARGE'
                                ? 'The recording is too large to play here'
                                : 'The recording could not be read'
                            )
                          )
                      }
                    >
                      Play recording
                    </button>
                  )}
                  <button
                    onClick={() =>
                      void window.fuyplex
                        .saveOutput(view.name.replace(/\.log$/, ''), view.text)
                        .catch(() => setError('Export failed'))
                    }
                  >
                    Export
                  </button>
                  <button className="danger-text" onClick={() => setConfirm(true)}>
                    Delete
                  </button>
                </div>
              </header>
              {confirm && (
                <div className="panel-confirm" role="alert">
                  <span>Move this log to the Recycle Bin?</span>
                  <button className="danger" onClick={remove}>
                    Move to Recycle Bin
                  </button>
                  <button onClick={() => setConfirm(false)}>Cancel</button>
                </div>
              )}
              <div className="logs-search">
                <input
                  className="field"
                  aria-label="Search in log"
                  placeholder="Search in this log"
                  spellCheck={false}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => e.stopPropagation()}
                />
                <span className="logs-hits" role="status">
                  {q ? `${hits} line${hits === 1 ? '' : 's'}` : ''}
                </span>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={onlyMatches}
                    onChange={(e) => setOnlyMatches(e.target.checked)}
                  />
                  Only matching lines
                </label>
              </div>
              {cast !== null && <CastPlayer text={cast} onClose={() => setCast(null)} />}
              {cast === null && (view.truncated || cut) && (
                <p className="hint logs-note">
                  Long log: showing its end. Export or open the folder for the whole file.
                </p>
              )}
              <pre className="logs-text" hidden={cast !== null}>
                {drawn.map((l, i) => (
                  <div key={i}>{highlight(l, q) || ' '}</div>
                ))}
              </pre>
            </>
          ) : (
            <div className="logs-placeholder">
              {error ?? 'Choose a log to read it. Logs stay on this PC.'}
            </div>
          )}
          {error && view && <p className="form-error">{error}</p>}
        </section>
      </div>
    </div>
  )
}
