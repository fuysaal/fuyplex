import type { TransferInfo } from '../../../../shared/sftp'
import { ArrowDownIcon, ArrowRightIcon, ArrowUpIcon } from '../Icons'
import { formatBytes, formatEta } from './paths'

interface Props {
  transfers: TransferInfo[]
  /** False when a side is no longer connected here: it cannot be retried. */
  isLive(t: TransferInfo): boolean
  onClear(): void
}

const STATUS: Record<TransferInfo['status'], string> = {
  queued: 'Waiting',
  running: '',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled'
}

function detail(t: TransferInfo): string {
  if (t.status === 'failed') return t.error ?? 'Failed'
  if (t.status !== 'running') return STATUS[t.status]
  if (t.total === null) return 'Measuring…'
  const parts = [`${formatBytes(t.bytes)} of ${formatBytes(t.total)}`]
  if (t.speed > 0) parts.push(`${formatBytes(t.speed)}/s`)
  const eta = formatEta(t.eta)
  if (eta) parts.push(`${eta} left`)
  return parts.join(' · ')
}

export default function TransferList({
  transfers,
  isLive,
  onClear
}: Props): React.JSX.Element | null {
  if (transfers.length === 0) return null
  const finished = transfers.some((t) => t.status !== 'queued' && t.status !== 'running')
  return (
    <section className="transfers" aria-label="Transfers">
      <header className="transfers-head">
        <span>Transfers</span>
        {finished && (
          <button className="link-button" onClick={onClear}>
            Clear finished
          </button>
        )}
      </header>
      <ul className="transfer-list">
        {transfers.map((t) => {
          const pct =
            t.status === 'done'
              ? 100
              : t.total
                ? Math.min(100, Math.round((t.bytes / t.total) * 100))
                : 0
          const Arrow =
            t.direction === 'upload'
              ? ArrowUpIcon
              : t.direction === 'download'
                ? ArrowDownIcon
                : ArrowRightIcon
          const connected = isLive(t)
          return (
            <li key={t.id} className={`transfer ${t.status}`} aria-label={`Transfer ${t.name}`}>
              <Arrow size={13} className="transfer-dir" />
              <div className="transfer-main">
                <div className="transfer-line">
                  <span className="transfer-name" title={`${t.source} → ${t.target}`}>
                    {t.name}
                  </span>
                  <span className="transfer-detail">{detail(t)}</span>
                </div>
                <div
                  className="progress"
                  role="progressbar"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                >
                  <span style={{ width: `${pct}%` }} />
                </div>
              </div>
              <div className="transfer-actions">
                {(t.status === 'queued' || t.status === 'running') && (
                  <button onClick={() => window.fuyplex.cancelTransfer(t.id)}>Cancel</button>
                )}
                {connected && t.errorCode === 'EXISTS' && (
                  <button onClick={() => window.fuyplex.retryTransfer(t.id, true)}>
                    Overwrite
                  </button>
                )}
                {connected &&
                  (t.status === 'cancelled' ||
                    (t.status === 'failed' && t.errorCode !== 'EXISTS')) && (
                    <button onClick={() => window.fuyplex.retryTransfer(t.id, false)}>
                      {t.resumable ? 'Resume' : 'Retry'}
                    </button>
                  )}
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
