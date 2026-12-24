import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import Dialog from './Dialog'
import { commandLog, formatDuration, toCsv } from '../commandLog'
import { pollVisible } from '../pollVisible'

const time = (ms: number): string =>
  new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })

/** Every command typed in this session's terminals: time, duration, exit code. */
export default function TimelineDialog({
  active,
  onClose
}: {
  active: boolean
  onClose(): void
}): React.JSX.Element {
  const list = useSyncExternalStore(
    commandLog.subscribe,
    () => commandLog.list().length + ':' + commandLog.list().at(-1)?.duration
  )
  const [q, setQ] = useState('')
  const [onlyFailed, setOnlyFailed] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  // Running commands: keep their elapsed time moving.
  useEffect(() => {
    if (!active) return
    return pollVisible(() => setNow(Date.now()), 1000)
  }, [active])
  const rows = useMemo(() => {
    void list
    const needle = q.trim().toLowerCase()
    return [...commandLog.list()]
      .reverse()
      .filter(
        (e) =>
          (!onlyFailed || (e.exit !== null && e.exit !== 0)) &&
          (!needle ||
            e.command.toLowerCase().includes(needle) ||
            e.where.toLowerCase().includes(needle))
      )
  }, [list, q, onlyFailed])

  return (
    <Dialog active={active} label="Command timeline" className="timeline-dialog" onEscape={onClose}>
      <h2 className="pane-title">Command timeline</h2>
      <div className="timeline-tools">
        <input
          className="field"
          aria-label="Filter commands"
          placeholder="Filter by command or terminal"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <label className="check inline-check">
          <input
            type="checkbox"
            checked={onlyFailed}
            onChange={(e) => setOnlyFailed(e.target.checked)}
          />
          Failed only
        </label>
        <button
          type="button"
          disabled={commandLog.list().length === 0}
          onClick={() =>
            void window.fuyplex.saveOutput(
              `fuyplex-commands-${new Date().toISOString().slice(0, 10)}.csv`,
              toCsv(commandLog.list())
            )
          }
        >
          Export CSV…
        </button>
        <button
          type="button"
          disabled={commandLog.list().length === 0}
          onClick={() => commandLog.clear()}
        >
          Clear
        </button>
      </div>
      {rows.length === 0 ? (
        <p className="hint">
          {commandLog.list().length === 0
            ? 'Commands you run appear here with their duration and, where the shell reports it, their exit code. Kept in memory only.'
            : 'No command matches.'}
        </p>
      ) : (
        <div className="table-wrap timeline-wrap">
          <table className="timeline-table">
            <thead>
              <tr>
                <th>Started</th>
                <th>Took</th>
                <th>Exit</th>
                <th>Terminal</th>
                <th>Command</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id} aria-label={`Command ${e.command}`}>
                  <td>{time(e.start)}</td>
                  <td>
                    {e.duration === null
                      ? formatDuration(Math.max(0, now - e.start)) + '…'
                      : formatDuration(e.duration)}
                  </td>
                  <td>
                    {e.exit === null ? (
                      <span className="exit-unknown">{e.duration === null ? '' : '—'}</span>
                    ) : (
                      <span className={e.exit === 0 ? 'exit-ok' : 'exit-bad'}>{e.exit}</span>
                    )}
                  </td>
                  <td className="timeline-where" title={e.cwd ?? undefined}>
                    {e.where}
                  </td>
                  <td className="mono timeline-cmd" title={e.command}>
                    {e.command}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => void navigator.clipboard.writeText(e.command)}
                    >
                      Copy
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  )
}
