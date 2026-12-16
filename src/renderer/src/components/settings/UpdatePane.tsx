import { useCallback, useEffect, useState } from 'react'
import type { UpdateCandidate, UpdateCheck } from '../../../../shared/update'

/** "Check for updates": one request when pressed; the result in plain words. */
function OnlineCheck(): React.JSX.Element | null {
  const [busy, setBusy] = useState(false)
  const [r, setR] = useState<UpdateCheck | null>(null)
  const check = (): void => {
    setBusy(true)
    window.fuyplex.updateCheck().then(
      (v) => {
        setBusy(false)
        setR(v)
      },
      () => {
        setBusy(false)
        setR({ state: 'failed', reason: 'the check did not run' })
      }
    )
  }
  if (r?.state === 'disabled')
    return (
      <p className="hint managed-hint">The update check is turned off by your administrator.</p>
    )
  return (
    <div className="update-check">
      <div className="dialog-actions start">
        <button type="button" className="primary" onClick={check} disabled={busy}>
          {busy ? 'Checking…' : 'Check for updates'}
        </button>
      </div>
      {r?.state === 'unconfigured' && (
        <p className="hint" role="status">
          No update server is set up for this build yet. Get new versions from where you downloaded
          Fuyplex, then install them below.
        </p>
      )}
      {r?.state === 'failed' && (
        <p className="form-error" role="status">
          Could not check: {r.reason}.
        </p>
      )}
      {r?.state === 'current' && (
        <p className="dialog-text" role="status">
          You have the latest version (Fuyplex {r.current}).
        </p>
      )}
      {r?.state === 'newer' && (
        <div className="update-card update-available" role="status">
          <div className="update-card-head">
            <strong>Fuyplex {r.latest} is available</strong>
            <span className="update-tag newer">You have {r.current}</span>
          </div>
          {r.notes && <pre className="update-notes">{r.notes}</pre>}
          <div className="dialog-actions start">
            {r.url && (
              <button
                type="button"
                className="primary"
                onClick={() => void window.fuyplex.updateOpenPage()}
              >
                Open download page
              </button>
            )}
          </div>
          <p className="hint">
            Download the installer, then install it below: Fuyplex checks the file before it runs.
          </p>
        </div>
      )}
    </div>
  )
}

interface Info {
  version: string
  electron: string
  chrome: string
  node: string
  packaged: boolean
}

const MB = (n: number): string => `${(n / 1024 / 1024).toFixed(1)} MB`

const ERRORS: Record<string, string> = {
  UPDATE_EXPIRED: 'Choose the installer again.',
  UPDATE_CHANGED: 'The installer changed after it was checked. Choose it again.',
  UPDATE_BLOCKED: 'This installer did not pass the checks.',
  UPDATE_NOT_NEWER: 'This installer is not newer than the running Fuyplex.',
  INSPECT_FAILED: 'Windows could not read the installer.',
  NOT_A_FILE: 'That is not a file.'
}
const message = (e: unknown): string => {
  const code = e instanceof Error ? e.message : String(e)
  return ERRORS[code] ?? 'The update did not start.'
}

function Candidate({
  c,
  busy,
  onInstall
}: {
  c: UpdateCandidate
  busy: boolean
  onInstall(c: UpdateCandidate, allowOlder: boolean): void
}): React.JSX.Element {
  const signed = c.signature === 'Valid'
  return (
    <div className="update-card" aria-label={`Installer ${c.fileName}`}>
      <div className="update-card-head">
        <strong>Fuyplex {c.version}</strong>
        <span className={'update-tag ' + (c.order > 0 ? 'newer' : 'older')}>
          {c.order > 0 ? 'Newer' : c.order === 0 ? 'Same version' : 'Older'}
        </span>
      </div>
      <dl className="update-facts">
        <dt>File</dt>
        <dd title={c.folder}>
          {c.fileName} · {MB(c.size)}
        </dd>
        <dt>SHA-256</dt>
        <dd className="mono">{c.sha256}</dd>
        <dt>Signature</dt>
        <dd>
          {signed
            ? `Valid · ${c.signer ?? ''}`
            : c.signature === 'NotSigned'
              ? 'Not signed'
              : c.signature}
        </dd>
        <dt>Checksum</dt>
        <dd>
          {c.checksum
            ? `${c.checksum.ok ? 'Matches' : 'Does not match'} ${c.checksum.source}`
            : 'None published next to the file'}
        </dd>
      </dl>
      {!signed && c.blockers.length === 0 && (
        <p className="hint">
          Unsigned installer. Install it only if you got it from the Fuyplex author yourself;
          compare the SHA-256 above with the one they published.
        </p>
      )}
      {c.blockers.length > 0 ? (
        <ul className="form-error update-blockers" role="alert">
          {c.blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      ) : (
        <div className="dialog-actions">
          <button
            type="button"
            className={c.order > 0 ? 'primary' : ''}
            disabled={busy}
            onClick={() => onInstall(c, c.order <= 0)}
          >
            {c.order > 0 ? 'Install and restart' : 'Reinstall this version'}
          </button>
        </div>
      )}
    </div>
  )
}

export default function UpdatePane(): React.JSX.Element {
  const [info, setInfo] = useState<Info | null>(null)
  const [found, setFound] = useState<UpdateCandidate[] | null>(null)
  const [picked, setPicked] = useState<UpdateCandidate | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  const load = useCallback(() => window.fuyplex.updateScan().then(setFound, () => setFound([])), [])
  const rescan = (): void => {
    setFound(null)
    void load()
  }
  useEffect(() => {
    window.fuyplex.updateInfo().then(setInfo, () => setInfo(null))
    void load()
  }, [load])

  const pick = (): void => {
    setError(null)
    window.fuyplex.updatePick().then(
      (c) => c && setPicked(c),
      (e) => setError(message(e))
    )
  }
  const install = (c: UpdateCandidate, allowOlder: boolean): void => {
    if (allowOlder && !window.confirm(`Install Fuyplex ${c.version} over ${c.current}?`)) return
    // Anyone can name a program "Fuyplex"; an unsigned file needs the user to vouch for it.
    if (
      c.signature !== 'Valid' &&
      !window.confirm(
        `This installer is not digitally signed, so Fuyplex cannot tell who made it.\n\n` +
          `Install it only if its SHA-256 matches the one the Fuyplex author published:\n${c.sha256}`
      )
    )
      return
    setBusy(true)
    setError(null)
    setStatus('Installing… Fuyplex closes and opens again in a few seconds.')
    window.fuyplex.updateInstall(c.token, allowOlder).catch((e) => {
      setBusy(false)
      setStatus(null)
      setError(message(e))
    })
  }

  const list = [
    ...(picked ? [picked] : []),
    ...(found ?? []).filter((c) => c.sha256 !== picked?.sha256)
  ]
  return (
    <div>
      <h2 className="pane-title">Update</h2>
      <p className="dialog-text">
        Fuyplex asks the internet about updates only when you press Check for updates, and sends
        nothing but its name and version.
        {window.fuyplex.platform === 'win32' && (
          <>
            {' '}
            Put a new <code>Fuyplex-&lt;version&gt;-setup.exe</code> in Downloads or Desktop, or
            choose it below. Fuyplex checks the file, then installs it and restarts. Your hosts,
            settings and logs are kept.
          </>
        )}
      </p>
      {info && (
        <dl className="update-facts">
          <dt>Running</dt>
          <dd>
            Fuyplex {info.version}
            {info.packaged ? '' : ' (development build)'}
          </dd>
          <dt>Engine</dt>
          <dd>
            Electron {info.electron} · Chromium {info.chrome} · Node {info.node}
          </dd>
        </dl>
      )}
      <OnlineCheck />
      {window.fuyplex.platform !== 'win32' ? (
        <p className="dialog-text">
          On Linux, install the new <code>.deb</code> with your package manager (
          <code>sudo apt install ./Fuyplex-&lt;version&gt;-amd64.deb</code>) or replace the{' '}
          <code>.AppImage</code> file; on macOS, replace the app. Your hosts and settings are kept.
        </p>
      ) : (
        <>
          <div className="dialog-actions start">
            <button type="button" onClick={pick} disabled={busy}>
              Choose installer…
            </button>
            <button type="button" onClick={rescan} disabled={busy}>
              Look again
            </button>
          </div>
          {status && (
            <p className="dialog-text" role="status">
              {status}
            </p>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {found === null && <p className="hint">Looking in Downloads and Desktop…</p>}
          {found !== null && list.length === 0 && (
            <p className="hint">No Fuyplex installer in Downloads or Desktop.</p>
          )}
          {list.map((c) => (
            <Candidate key={c.token} c={c} busy={busy} onInstall={install} />
          ))}
        </>
      )}
    </div>
  )
}
