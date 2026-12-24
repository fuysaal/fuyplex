import { useEffect, useState } from 'react'
import Logo from '../Logo'

/** The local error report: what is in it, and copy / save / clear. */
function ErrorReport(): React.JSX.Element {
  const [r, setR] = useState<{ count: number; report: string; enabled: boolean } | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const load = (): void => {
    window.fuyplex.errorsGet().then(setR, () => setR(null))
  }
  useEffect(load, [])
  if (!r) return <></>
  const copy = (): void => {
    navigator.clipboard.writeText(r.report).then(
      () => setStatus('Copied. Paste it into your message to support.'),
      () => setStatus('Could not copy.')
    )
  }
  return (
    <section className="about-section" aria-label="Error report">
      <h3 className="pane-subtitle">Error report</h3>
      <p className="dialog-text">
        {r.count === 0
          ? 'No errors recorded.'
          : `${r.count} error${r.count === 1 ? '' : 's'} recorded.`}{' '}
        {r.enabled
          ? 'The report stays on this PC and holds only Fuyplex’s own errors: no terminal text, host names or passwords.'
          : 'Recording is off (Settings > General).'}
      </p>
      <div className="dialog-actions start">
        <button type="button" onClick={copy}>
          Copy report
        </button>
        <button
          type="button"
          onClick={() =>
            void window.fuyplex.errorsSave().then(
              (ok) => ok && setStatus('Saved.'),
              () => setStatus('Could not save.')
            )
          }
        >
          Save report…
        </button>
        <button
          type="button"
          disabled={r.count === 0}
          onClick={() =>
            void window.fuyplex.errorsClear().then(() => {
              setStatus('Cleared.')
              load()
            })
          }
        >
          Clear
        </button>
      </div>
      {status && (
        <p className="hint" role="status">
          {status}
        </p>
      )}
    </section>
  )
}

export default function AboutPane(): React.JSX.Element {
  const [version, setVersion] = useState('')
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    window.fuyplex.getVersion().then(setVersion, () => setVersion(''))
  }, [])
  const openKeys = (): void => {
    window.fuyplex.openKeybindingsFile().catch(() => setError('Could not open keybindings.json'))
  }
  const openSettings = (): void => {
    window.fuyplex.openSettingsFile().catch(() => setError('Could not open settings.json'))
  }
  return (
    <div>
      <h2 className="pane-title">About</h2>
      <div className="about-head">
        <Logo size={48} />
        <div>
          <p className="about-name">Fuyplex</p>
          <p className="about-tagline">Secure SSH Client &amp; Terminal</p>
          <p className="about-version">{version && `Version ${version}`}</p>
        </div>
      </div>
      <p className="dialog-text">All data stays on this computer.</p>
      <button type="button" onClick={openKeys}>
        Open keybindings.json
      </button>{' '}
      <button type="button" onClick={openSettings}>
        Open settings.json
      </button>
      <p className="hint">
        Edits to these files apply the next time Fuyplex starts; saving Settings before that
        replaces settings.json.
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <section className="about-section" aria-label="Open source">
        <h3 className="pane-subtitle">Free and open source</h3>
        <p className="dialog-text">
          Fuyplex is free and open source under the Apache&nbsp;2.0 licence. Every feature is
          included for everyone — terminals, SSH, SFTP, Telnet, serial and Remote Desktop, port
          forwarding, jump hosts, macros, workspaces, session recordings, the local AI assistant,
          project mode and the reverse-shell listener. There is no account, no licence key and no
          host limit, and nothing is ever sent anywhere.
        </p>
        <div className="dialog-actions start">
          <button
            type="button"
            onClick={() => window.fuyplex.openExternal('https://github.com/fuysaal/fuyplex')}
          >
            View source on GitHub
          </button>
          <button
            type="button"
            onClick={() => window.fuyplex.openExternal('https://github.com/fuysaal/fuyplex/issues')}
          >
            Report an issue
          </button>
        </div>
      </section>
      <section className="about-section" aria-label="Getting started">
        <h3 className="pane-subtitle">Getting started</h3>
        <p className="dialog-text">A one-minute tour of tabs, splits, hosts and quick connect.</p>
        <div className="dialog-actions start">
          <button type="button" onClick={() => window.dispatchEvent(new Event('fuyplex:tour'))}>
            Start the guided tour
          </button>
        </div>
      </section>
      <ErrorReport />
    </div>
  )
}
