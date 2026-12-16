import { useEffect, useState } from 'react'
import type { KeyInfo } from '../../../../shared/ipc'
import type { Host } from '../../../../shared/types'

/** Settings > SSH keys: the pairs in ~/.ssh, a new ed25519 key, install on a server. */
export default function KeysPane(): React.JSX.Element {
  const [keys, setKeys] = useState<KeyInfo[] | null>(null)
  const [hosts, setHosts] = useState<Host[]>([])
  const [name, setName] = useState('id_ed25519_fuyplex')
  const [comment, setComment] = useState('')
  const [pass, setPass] = useState('')
  const [pass2, setPass2] = useState('')
  const [msg, setMsg] = useState<{ error: boolean; text: string } | null>(null)
  const [target, setTarget] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState<string | null>(null)

  const refresh = (): void => {
    window.fuyplex.listKeys().then(setKeys, () => setKeys([]))
  }
  useEffect(() => {
    refresh()
    window.fuyplex.listHosts().then(
      (h) => setHosts(h.filter((x) => x.protocol === 'ssh')),
      () => setHosts([])
    )
  }, [])

  const create = (): void => {
    if (pass !== pass2) return setMsg({ error: true, text: 'The passphrases differ' })
    window.fuyplex
      .generateKey({ name: name.trim(), comment: comment.trim(), passphrase: pass || null })
      .then(
        (k) => {
          setPass('')
          setPass2('')
          setMsg({ error: false, text: `Created ${k.name} (${k.fingerprint})` })
          refresh()
        },
        (err: unknown) =>
          setMsg({
            error: true,
            text:
              err instanceof Error && err.message === 'FS_EXISTS'
                ? 'A key with that name exists already'
                : 'Use letters, digits, . _ - for the name and comment'
          })
      )
  }

  const install = (k: KeyInfo): void => {
    const hostId = target[k.name] ?? hosts[0]?.id
    if (!hostId) return
    setBusy(k.name)
    setMsg(null)
    void window.fuyplex.installKey(hostId, k.name).then((r) => {
      setBusy(null)
      const host = hosts.find((h) => h.id === hostId)?.name ?? 'the server'
      setMsg(
        r.ok
          ? {
              error: false,
              text:
                r.result === 'added'
                  ? `Installed on ${host}. Edit the host to log in with this key.`
                  : `${host} already had this key.`
            }
          : { error: true, text: `Could not install on ${host}: ${r.reason}` }
      )
    })
  }

  return (
    <div>
      <h2 className="pane-title">SSH keys</h2>
      <p className="hint">
        Keys in your .ssh folder. The private key never leaves this PC; installing copies only the
        public key to the server&apos;s authorized_keys.
      </p>
      {msg && (
        <p className={msg.error ? 'form-error' : 'form-ok'} role="status">
          {msg.text}
        </p>
      )}
      {keys?.length === 0 && <p className="hint">No keys yet.</p>}
      {keys?.map((k) => (
        <section key={k.name} className="key-card" aria-label={`Key ${k.name}`}>
          <div className="key-head">
            <strong>{k.name}</strong>
            <span className="key-meta">
              {k.type.replace('ssh-', '')} · {k.encrypted ? 'passphrase' : 'no passphrase'}
              {k.comment ? ` · ${k.comment}` : ''}
            </span>
          </div>
          <code className="key-fp">{k.fingerprint}</code>
          <div className="key-actions">
            <button onClick={() => void navigator.clipboard.writeText(k.publicKey)}>
              Copy public key
            </button>
            {hosts.length > 0 && (
              <>
                <select
                  className="field"
                  aria-label={`Server for ${k.name}`}
                  value={target[k.name] ?? hosts[0].id}
                  onChange={(e) => setTarget((t) => ({ ...t, [k.name]: e.target.value }))}
                >
                  {hosts.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name}
                    </option>
                  ))}
                </select>
                <button disabled={busy !== null} onClick={() => install(k)}>
                  {busy === k.name ? 'Installing…' : 'Install on server'}
                </button>
              </>
            )}
          </div>
        </section>
      ))}
      <h3 className="pane-subtitle">New key (ed25519)</h3>
      <label>
        File name
        <input className="field mono" value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Comment
        <input
          className="field"
          value={comment}
          placeholder="you@pc"
          onChange={(e) => setComment(e.target.value)}
        />
      </label>
      <label>
        Passphrase (recommended)
        <input
          className="field"
          type="password"
          value={pass}
          onChange={(e) => setPass(e.target.value)}
        />
      </label>
      <label>
        Passphrase again
        <input
          className="field"
          type="password"
          value={pass2}
          onChange={(e) => setPass2(e.target.value)}
        />
      </label>
      <button className="primary" onClick={create}>
        Create key
      </button>
    </div>
  )
}
