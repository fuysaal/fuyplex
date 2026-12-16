import { useRef, useState } from 'react'
import Dialog from './Dialog'
import { licenseMessage } from '../licenseText'
import { VAULT_KINDS, VAULT_LABELS, type VaultKind } from '../../../shared/vault'
import type { VaultItem } from '../../../shared/vaultItems'
import type { Host } from '../../../shared/types'
import { entryOf } from './vaultDraft'

const PROBLEMS: Record<Exclude<VaultItem['problem'], null | 'website'>, string> = {
  address: 'No server address: put host:port in its URL field',
  username: 'No usable user name in this entry',
  duplicate: 'Another entry has the same name: rename one'
}

const address = (i: VaultItem): string =>
  i.host === ''
    ? ''
    : `${i.username ? `${i.username}@` : ''}${i.host.includes(':') ? `[${i.host}]` : i.host}:${i.port}`

/**
 * Hosts straight from a password manager: the entry's title, URL and user name become the
 * host, and its password stays in the manager (asked there at every connect).
 */
export default function VaultImport({
  hosts,
  active,
  onSaved,
  onCancel
}: {
  hosts: Host[]
  active: boolean
  onSaved(): void
  onCancel(): void
}): React.JSX.Element {
  // The manager and database used last are the likely ones again.
  const last = [...hosts].reverse().find((h) => h.vault)?.vault
  const [kind, setKind] = useState<VaultKind>(last?.kind ?? 'keepassxc')
  const [database, setDatabase] = useState(last?.kind === 'keepassxc' ? last.database : '')
  const [keyFile, setKeyFile] = useState(last?.kind === 'keepassxc' ? (last.keyFile ?? '') : '')
  const [items, setItems] = useState<VaultItem[] | null>(null)
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** A changed source makes a list still being read out of date. */
  const turn = useRef(0)
  /** Some hosts were saved although others failed: closing must refresh the list. */
  const anySaved = useRef(false)
  const close = (): void => (anySaved.current ? onSaved() : onCancel())

  const reset = (): void => {
    turn.current++
    setItems(null)
    setChosen(new Set())
    setError(null)
    setBusy(false)
  }
  const pick = (what: 'database' | 'keyFile'): void => {
    void window.fuyplex.pickVaultFile(what).then((p) => {
      if (!p) return
      reset()
      if (what === 'database') setDatabase(p)
      else setKeyFile(p)
    })
  }
  const list = (): void => {
    reset()
    const at = turn.current
    setBusy(true)
    window.fuyplex
      .pwmItems({ kind, database: database.trim(), keyFile: keyFile.trim() || null })
      .then(
        (r) => {
          if (at !== turn.current) return
          setBusy(false)
          if (r.ok) setItems(r.items)
          else setError(r.error)
        },
        () => {
          if (at !== turn.current) return
          setBusy(false)
          setError('The entries could not be read.')
        }
      )
  }

  const websites = items?.filter((i) => i.problem === 'website').length ?? 0
  const shown = (items ?? [])
    .filter((i) => i.problem !== 'website')
    .sort((a, b) => Number(a.problem !== null) - Number(b.problem !== null))
  const savedAs = (i: VaultItem): Host | undefined =>
    hosts.find(
      (h) =>
        h.protocol === i.protocol &&
        h.host.toLowerCase() === i.host.toLowerCase() &&
        h.port === i.port &&
        h.username === i.username
    )
  const toggle = (key: string): void =>
    setChosen((c) => {
      const n = new Set(c)
      if (!n.delete(key)) n.add(key)
      return n
    })

  const add = async (): Promise<void> => {
    setBusy(true)
    setError(null)
    const failed: string[] = []
    let added = 0
    for (const i of shown.filter((x) => x.problem === null && chosen.has(entryOf(x.ref)))) {
      try {
        await window.fuyplex.saveHost({
          protocol: i.protocol,
          name: i.title,
          host: i.host,
          port: i.port,
          username: i.username,
          group: i.group,
          auth: 'password',
          keyPath: null,
          vault: i.ref
        })
        added++
        anySaved.current = true
        // Not added twice when another one fails and the user presses Add again.
        setChosen((c) => new Set([...c].filter((k) => k !== entryOf(i.ref))))
      } catch (e) {
        const code = e instanceof Error ? e.message : ''
        failed.push(`${i.title}: ${licenseMessage(code) ?? 'invalid host details'}`)
      }
    }
    setBusy(false)
    if (failed.length === 0) onSaved()
    else setError(`${added > 0 ? `${added} added. ` : ''}Not added: ${failed.join('; ')}`)
  }

  const count = chosen.size
  return (
    <Dialog
      active={active}
      label="Add from a password manager"
      onEscape={close}
      className="editor vault-import"
    >
      <h2 className="dialog-title">Add from a password manager</h2>
      <p className="hint">
        Title becomes the host&apos;s name, URL its address (<code>192.168.1.10:22</code>,{' '}
        <code>rdp://server</code>), then user name. The password stays in the manager and is read
        when you connect.
      </p>
      <label>
        Password manager
        <select
          className="field"
          value={kind}
          onChange={(e) => {
            reset()
            setKind(e.target.value as VaultKind)
          }}
        >
          {VAULT_KINDS.map((k) => (
            <option key={k} value={k}>
              {VAULT_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      {kind === 'keepassxc' && (
        <>
          <label>
            Database
            <span className="row">
              <input
                className="field"
                value={database}
                placeholder="C:\\Users\\me\\Passwords.kdbx"
                spellCheck={false}
                onChange={(e) => {
                  reset()
                  setDatabase(e.target.value)
                }}
              />
              <button type="button" onClick={() => pick('database')}>
                Browse…
              </button>
            </span>
          </label>
          <label>
            Key file (optional)
            <span className="row">
              <input
                className="field"
                value={keyFile}
                spellCheck={false}
                onChange={(e) => {
                  reset()
                  setKeyFile(e.target.value)
                }}
              />
              <button type="button" onClick={() => pick('keyFile')}>
                Browse…
              </button>
            </span>
          </label>
        </>
      )}
      <div className="vault-test">
        <button
          type="button"
          className={items === null ? 'primary' : undefined}
          disabled={busy || (kind === 'keepassxc' && database.trim() === '')}
          onClick={list}
        >
          {busy && items === null ? 'Opening…' : items === null ? 'Show entries' : 'Read again'}
        </button>
        <span className="hint" role="status">
          {items === null
            ? `Asks to unlock ${VAULT_LABELS[kind]}.`
            : shown.length === 0
              ? 'No entry with a server address. Put host:port in the URL field of an entry, save, then Read again.'
              : `${shown.length} found${websites > 0 ? `; ${websites} web ${websites === 1 ? 'login' : 'logins'} hidden` : ''}.`}
        </span>
      </div>
      {shown.length > 0 && (
        <ul className="vault-items" aria-label="Entries">
          {shown.map((i, n) => {
            const key = entryOf(i.ref)
            const same = i.problem === null ? savedAs(i) : undefined
            return (
              <li key={`${key}-${n}`}>
                <label className={i.problem ? 'check unusable' : 'check'}>
                  <input
                    type="checkbox"
                    disabled={i.problem !== null || busy}
                    checked={i.problem === null && chosen.has(key)}
                    onChange={() => toggle(key)}
                  />
                  <span className="vault-item-name">
                    {i.title}
                    {i.group && <span className="vault-item-group"> {i.group}</span>}
                  </span>
                  <span className="vault-item-address">
                    {i.problem && i.problem !== 'website'
                      ? PROBLEMS[i.problem]
                      : `${i.protocol.toUpperCase()} ${address(i)}`}
                    {same && <em> already saved as {same.name}</em>}
                  </span>
                </label>
              </li>
            )
          })}
        </ul>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" onClick={close}>
          Cancel
        </button>
        <button
          type="button"
          className={items === null ? undefined : 'primary'}
          disabled={busy || count === 0}
          onClick={() => void add()}
        >
          {count > 1 ? `Add ${count} hosts` : 'Add host'}
        </button>
      </div>
    </Dialog>
  )
}
