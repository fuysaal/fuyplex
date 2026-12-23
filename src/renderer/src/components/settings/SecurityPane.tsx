import { useEffect, useState } from 'react'
import { MANAGED_HINT, useManaged } from '../../policy'
import type { Draft } from './draft'
import type { LockState } from '../../../../shared/ipc'
import { Section } from './Section'
import PasswordManagersSection from './PasswordManagersSection'

const IDLE_CHOICES = [0, 1, 5, 10, 15, 30, 60, 120]
const MIN_MASTER = 8

/** Settings > Security: app lock (Windows Hello) and the optional master password. */
export default function SecurityPane({
  draft,
  onChange
}: {
  draft: Draft
  onChange(d: Draft): void
}): React.JSX.Element {
  const [lock, setLock] = useState<LockState | null>(null)
  const managed = useManaged()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [msg, setMsg] = useState<{ text: string; error: boolean } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    void window.fuyplex.lockState().then(setLock)
    return window.fuyplex.onLockChanged(setLock)
  }, [])

  const master = lock?.masterEnabled ?? false
  const hello = lock?.helloAvailable ?? false
  // Looked up only here (and when the lock is on): it starts Windows PowerShell.
  const lookUp = lock !== null && !lock.masterEnabled && !lock.helloKnown
  useEffect(() => {
    if (lookUp) void window.fuyplex.checkHello().then(setLock)
  }, [lookUp])
  const canLock = hello || master
  const nextError =
    next === ''
      ? null
      : next.length < MIN_MASTER
        ? `At least ${MIN_MASTER} characters`
        : again !== '' && again !== next
          ? 'The two entries differ'
          : null

  const run = (p: Promise<LockState>, done: string): void => {
    setBusy(true)
    setMsg(null)
    p.then(
      (s) => {
        setLock(s)
        setCurrent('')
        setNext('')
        setAgain('')
        setMsg({ text: done, error: false })
      },
      (e: unknown) =>
        setMsg({
          text:
            e instanceof Error && e.message === 'WRONG_PASSWORD'
              ? 'The current master password is wrong'
              : 'Could not change the master password',
          error: true
        })
    ).finally(() => setBusy(false))
  }

  return (
    <div>
      <h2 className="pane-title">Security</h2>

      <Section title="Lock">
        <label className="check">
          <input
            type="checkbox"
            // A master password always locks: shown on and fixed.
            checked={draft.lockEnabled || master}
            disabled={master || managed('lockEnabled') || (!canLock && !draft.lockEnabled)}
            onChange={(e) => onChange({ ...draft, lockEnabled: e.target.checked })}
          />
          Lock Fuyplex when it starts and when I am away
        </label>
        <p className="hint feature-hint">
          {master
            ? 'Always on while a master password is set; it unlocks with that password.'
            : hello
              ? 'Unlocks with Windows Hello (face, fingerprint or PIN). Open sessions keep running while locked.'
              : !lock?.helloKnown
                ? 'Checking Windows Hello…'
                : 'Windows Hello is not set up on this PC: set a master password below to use the lock.'}
        </p>
        <label className="field-row">
          Lock after
          <select
            className="field"
            aria-label="Lock after"
            value={draft.lockIdleMinutes}
            disabled={managed('lockIdleMinutes') || (!draft.lockEnabled && !master)}
            onChange={(e) => onChange({ ...draft, lockIdleMinutes: Number(e.target.value) })}
          >
            {IDLE_CHOICES.map((m) => (
              <option key={m} value={m}>
                {m === 0 ? 'Never (only at start and with Ctrl+Alt+L)' : `${m} min without input`}
              </option>
            ))}
          </select>
        </label>
        {(managed('lockEnabled') || managed('lockIdleMinutes')) && (
          <p className="hint managed-hint">{MANAGED_HINT}</p>
        )}
        <p className="hint feature-hint">
          It also locks when Windows locks or the PC goes to sleep. Ctrl+Alt+L locks at once.
        </p>
        <div className="dialog-actions start">
          <button
            type="button"
            disabled={!(lock && (master || draft.lockEnabled))}
            onClick={() => void window.fuyplex.lockNow()}
          >
            Lock now
          </button>
        </div>
      </Section>
      <Section title="Master password">
        <p className="hint">
          Saved passwords are always encrypted for your Windows account. A master password encrypts
          them a second time, so even a program running as you cannot read them, and it is then
          needed to unlock Fuyplex. <strong>If you forget it, the saved passwords are lost</strong>{' '}
          (hosts, keys and settings stay).
        </p>
        <p className="hint" role="status" aria-label="Master password state">
          {master ? 'A master password is set.' : 'No master password.'}
        </p>
        {master && (
          <input
            className="field"
            type="password"
            aria-label="Current master password"
            placeholder="Current master password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        )}
        <input
          className="field"
          type="password"
          aria-label="New master password"
          placeholder={master ? 'New master password' : 'Master password'}
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
        />
        <input
          className="field"
          type="password"
          aria-label="Repeat the master password"
          placeholder="Repeat it"
          autoComplete="new-password"
          value={again}
          onChange={(e) => setAgain(e.target.value)}
        />
        {nextError && <p className="form-error">{nextError}</p>}
        <div className="dialog-actions start">
          <button
            type="button"
            className="primary"
            disabled={
              busy || next.length < MIN_MASTER || again !== next || (master && current === '')
            }
            onClick={() =>
              run(
                window.fuyplex.setMasterPassword(master ? current : null, next),
                master
                  ? 'Master password changed'
                  : 'Master password set; saved passwords re-encrypted'
              )
            }
          >
            {master ? 'Change master password' : 'Set master password'}
          </button>
          {master && (
            <button
              type="button"
              className="danger-text"
              disabled={busy || current === ''}
              onClick={() =>
                run(window.fuyplex.removeMasterPassword(current), 'Master password removed')
              }
            >
              Remove master password
            </button>
          )}
        </div>
        {msg && (
          <p className={msg.error ? 'form-error' : 'hint'} role="alert">
            {msg.text}
          </p>
        )}
      </Section>
      {draft.passwordManagersEnabled && <PasswordManagersSection title="Password managers" />}
    </div>
  )
}
