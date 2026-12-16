import type { ListenerConnection } from '../../../shared/ipc'

interface Props {
  waiting: ListenerConnection[]
  onAccept(c: ListenerConnection): void
  onReject(c: ListenerConnection): void
}

/**
 * Shells caught on a port that asks first. Cards sit in the corner and never take
 * the focus, so typing in a terminal is not interrupted; nothing opens until accepted.
 */
export default function IncomingShells({
  waiting,
  onAccept,
  onReject
}: Props): React.JSX.Element | null {
  if (waiting.length === 0) return null
  return (
    <div className="incoming-shells" aria-live="polite">
      {waiting.map((c) => (
        <div
          key={c.connId}
          className="incoming-shell"
          role="alertdialog"
          aria-label="Incoming shell"
        >
          <div className="incoming-shell-head">
            <span className="incoming-dot" aria-hidden="true" />
            Incoming shell
            <span className="incoming-time">{new Date(c.at).toLocaleTimeString()}</span>
          </div>
          <div className="incoming-shell-body">
            From <span className="mono">{c.remote}</span> on port{' '}
            <span className="mono">{c.port}</span>. Accept only if this is your target.
          </div>
          <div className="incoming-shell-actions">
            <button onClick={() => onReject(c)}>Reject</button>
            <button className="primary" onClick={() => onAccept(c)}>
              Accept
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}
