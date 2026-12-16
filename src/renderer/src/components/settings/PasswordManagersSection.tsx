import { useEffect, useState } from 'react'
import type { PasswordManagerStatus } from '../../../../shared/ipc'
import { VAULT_LABELS, VAULT_TOOLS } from '../../../../shared/vault'
import { Section } from './Section'

/**
 * Settings > Security: which password managers' tools are on this PC, the SSH agent's
 * keys, and how to make a manager hold SSH keys itself. Looked up when the group opens.
 */
export default function PasswordManagersSection({ title }: { title: string }): React.JSX.Element {
  const [st, setSt] = useState<PasswordManagerStatus | null>(null)
  const [busy, setBusy] = useState(true)
  const [forgot, setForgot] = useState(false)
  const refresh = (): void => {
    setBusy(true)
    window.fuyplex.pwmStatus().then(
      (s) => {
        setSt(s)
        setBusy(false)
      },
      () => setBusy(false)
    )
  }
  // First look when the pane opens; busy starts true so nothing is set synchronously.
  useEffect(() => {
    let live = true
    window.fuyplex.pwmStatus().then(
      (s) => {
        if (!live) return
        setSt(s)
        setBusy(false)
      },
      () => live && setBusy(false)
    )
    return () => {
      live = false
    }
  }, [])

  const found = st?.tools.filter((t) => t.path !== null).length ?? 0
  return (
    <Section
      title={title}
      summary={st === null ? undefined : found === 0 ? 'None found' : `${found} found`}
    >
      <p className="hint">
        A host can take its password or key passphrase from 1Password, Bitwarden or KeePassXC when
        it connects (Edit host → Password from). Nothing of it is saved in Fuyplex.
      </p>
      <ul className="pwm-tools" aria-label="Password manager tools">
        {(st?.tools ?? []).map((t) => (
          <li key={t.kind}>
            <strong>{VAULT_LABELS[t.kind]}</strong>{' '}
            {t.path ? (
              <span className="pwm-found">found{t.version ? ` (${t.version})` : ''}</span>
            ) : (
              <span className="hint">not found. {VAULT_TOOLS[t.kind].get}</span>
            )}
          </li>
        ))}
      </ul>
      <div className="row">
        <button type="button" disabled={busy} onClick={refresh}>
          {busy ? 'Checking…' : 'Check again'}
        </button>
        <button
          type="button"
          onClick={() => {
            void window.fuyplex.pwmForget().then(() => setForgot(true))
          }}
        >
          Lock password managers now
        </button>
        {forgot && <span className="hint">Done: they ask again on the next connect.</span>}
      </div>

      <h4 className="set-subtitle">SSH keys in a password manager</h4>
      <p className="hint" aria-label="SSH agent status">
        {st === null
          ? 'Checking the SSH agent…'
          : st.agent.running
            ? `${st.agent.name}: ${st.agent.keys.length} key${st.agent.keys.length === 1 ? '' : 's'}${
                st.agent.keys.length ? ` (${st.agent.keys.slice(0, 4).join(', ')})` : ''
              }.`
            : `${st.agent.name === 'no SSH agent' ? 'No SSH agent' : st.agent.name} is not answering.`}
      </p>
      <p className="hint">
        Hosts set to “SSH agent” log in with whatever keys the agent holds. A password manager can
        be that agent, so the private key never leaves it:
      </p>
      <ul className="hint pwm-howto">
        <li>
          1Password: Settings → Developer → Use the SSH agent. It takes the Windows OpenSSH agent’s
          place: stop the “OpenSSH Authentication Agent” service first.
        </li>
        <li>Bitwarden desktop: Settings → Enable SSH agent (also in the OpenSSH agent’s place).</li>
        <li>
          KeePassXC: Tools → Settings → SSH Agent → Enable, next to the Windows OpenSSH agent or
          Pageant; keys attached to entries load when the database unlocks.
        </li>
      </ul>
    </Section>
  )
}
