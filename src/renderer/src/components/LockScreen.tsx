import { useEffect, useRef, useState } from 'react'
import type { LockState } from '../../../shared/ipc'

const HELLO_TEXT: Record<string, string> = {
  canceled: 'Windows Hello was cancelled.',
  unavailable: 'Windows Hello is not available. Set it up in Windows Settings > Accounts.',
  failed: 'Windows Hello did not confirm it is you.'
}

/** Covers the whole window while Fuyplex is locked. */
export default function LockScreen({
  state,
  autoHello
}: {
  state: LockState
  /** Ask Windows Hello at once (at start); after an idle lock the person clicks. */
  autoHello: boolean
}): React.JSX.Element {
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const box = useRef<HTMLInputElement>(null)
  const asked = useRef(false)

  const hello = (): void => {
    setBusy(true)
    setError(null)
    window.fuyplex
      .unlockHello()
      .then((r) => {
        if (r !== 'verified') setError(HELLO_TEXT[r] ?? 'Could not unlock.')
      })
      .finally(() => setBusy(false))
  }
  useEffect(() => {
    if (state.method === 'password') box.current?.focus()
    else if (state.method === 'hello' && autoHello && !asked.current) {
      asked.current = true
      hello()
    }
  }, [state.method, autoHello])

  const submit = (): void => {
    if (!password || busy) return
    setBusy(true)
    setError(null)
    window.fuyplex
      .unlockPassword(password)
      .then((ok) => {
        if (!ok) {
          setError(
            state.failures >= 3
              ? 'Wrong password. Wait a few seconds before trying again.'
              : 'Wrong password.'
          )
          setPassword('')
          box.current?.focus()
        }
      })
      .finally(() => setBusy(false))
  }

  return (
    <div className="lock-screen" role="dialog" aria-modal="true" aria-label="Fuyplex is locked">
      <div className="lock-card">
        <div className="lock-logo" aria-hidden="true">
          <span>Fuy</span>
          <span>plex</span>
        </div>
        <h2 className="pane-title">Fuyplex is locked</h2>
        {state.method === 'password' && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
          >
            <input
              ref={box}
              className="field"
              type="password"
              aria-label="Master password"
              placeholder="Master password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            <button type="submit" className="primary" disabled={busy || !password}>
              Unlock
            </button>
          </form>
        )}
        {state.method === 'hello' && (
          <button type="button" className="primary" disabled={busy} onClick={hello}>
            {busy ? 'Waiting for Windows Hello…' : 'Unlock with Windows Hello'}
          </button>
        )}
        {state.method === 'none' && <p className="hint">Checking how to unlock…</p>}
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <p className="hint">Open sessions keep running in the background.</p>
      </div>
    </div>
  )
}
