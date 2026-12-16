import Dialog from './Dialog'
import { useArmed } from '../useArmed'
import type { HostKeyRequest } from '../../../shared/types'

interface Props {
  req: HostKeyRequest
  active: boolean
  onAnswer(accept: boolean): void
}

export default function HostKeyDialog({ req, active, onAnswer }: Props): React.JSX.Element {
  const armed = useArmed()
  const answer = (accept: boolean): void => {
    if (armed) onAnswer(accept)
  }
  const where = `${req.host}:${req.port}`
  if (req.kind === 'changed') {
    return (
      <Dialog active={active} label="Host key changed" onEscape={() => onAnswer(false)}>
        <p className="dialog-text warning">
          WARNING: the host key of {where} has changed! Connection refused; this could be a
          man-in-the-middle attack.
        </p>
        <dl className="fingerprints">
          <dt>Old fingerprint</dt>
          <dd>{req.previous}</dd>
          <dt>New fingerprint</dt>
          <dd>{req.fingerprint}</dd>
        </dl>
        <div className="dialog-actions">
          <button data-autofocus onClick={() => answer(false)}>
            Close
          </button>
        </div>
      </Dialog>
    )
  }
  return (
    <Dialog active={active} label="New host key" onEscape={() => onAnswer(false)}>
      <p className="dialog-text">{where} has not been seen before. Host key fingerprint:</p>
      <dl className="fingerprints">
        <dd>{req.fingerprint}</dd>
      </dl>
      <div className="dialog-actions">
        <button data-autofocus onClick={() => answer(false)}>
          Cancel
        </button>
        <button className="primary" onClick={() => answer(true)}>
          Trust and connect
        </button>
      </div>
    </Dialog>
  )
}
