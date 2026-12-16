import { useEffect, useState } from 'react'
import Dialog from './Dialog'
import type { TunnelInfo } from '../../../shared/tunnel'

const KIND: Record<TunnelInfo['type'], string> = { L: 'Local -L', R: 'Remote -R', D: 'SOCKS -D' }

const route = (t: TunnelInfo): string =>
  t.type === 'D'
    ? `127.0.0.1:${t.bindPort} (SOCKS5)`
    : t.type === 'L'
      ? `127.0.0.1:${t.bindPort} → ${t.host}:${t.port}`
      : `server :${t.bindPort} → ${t.host}:${t.port}`

/** Every port forward of every open SSH session, with a way to stop one. */
export default function TunnelsDialog({
  active,
  onClose
}: {
  active: boolean
  onClose(): void
}): React.JSX.Element {
  const [list, setList] = useState<TunnelInfo[] | null>(null)
  useEffect(() => {
    if (!active) return
    const load = (): void => void window.fuyplex.tunnelsList().then(setList, () => setList([]))
    load()
    const t = setInterval(load, 1500)
    return () => clearInterval(t)
  }, [active])

  return (
    <Dialog active={active} label="Tunnels" className="tunnels-dialog" onEscape={onClose}>
      <h2 className="pane-title">Tunnels</h2>
      <p className="hint">
        Port forwards of the open SSH sessions. Local and SOCKS tunnels listen on 127.0.0.1 only and
        close with their session. Add them in a host&apos;s “Jump host, proxy and port forwarding”.
      </p>
      {list !== null && list.length === 0 && <p className="hint">No tunnels are open.</p>}
      {list && list.length > 0 && (
        <div className="table-wrap">
          <table className="tunnels-table">
            <thead>
              <tr>
                <th>Session</th>
                <th>Kind</th>
                <th>Route</th>
                <th>State</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {list.map((t) => (
                <tr key={t.id} aria-label={`Tunnel ${route(t)}`}>
                  <td>{t.owner}</td>
                  <td>{KIND[t.type]}</td>
                  <td className="mono">{route(t)}</td>
                  <td>
                    <span className={'tunnel-state ' + t.state} title={t.message}>
                      {t.state === 'up' ? 'Open' : t.state === 'failed' ? 'Failed' : 'Starting'}
                    </span>
                  </td>
                  <td>
                    <button
                      type="button"
                      onClick={() =>
                        void window.fuyplex
                          .tunnelsClose(t.id)
                          .then(() => setList((l) => l?.filter((x) => x.id !== t.id) ?? null))
                      }
                    >
                      Close
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="dialog-actions">
        <button type="button" onClick={onClose}>
          Done
        </button>
      </div>
    </Dialog>
  )
}
