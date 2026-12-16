import { useRef, useState } from 'react'
import {
  VAULT_KINDS,
  VAULT_LABELS,
  type VaultKind,
  type VaultRef,
  type VaultTestResult
} from '../../../shared/vault'
import type { VaultDraft } from './vaultDraft'
import { draftToRef, entryKey, entryOf } from './vaultDraft'
import type { VaultItem } from '../../../shared/vaultItems'
import { ComboBox } from './ComboBox'

const ENTRY: Record<VaultKind, { label: string; example: string }> = {
  onepassword: { label: 'Secret reference', example: 'op://Private/web-01/password' },
  bitwarden: { label: 'Item name or id', example: 'web-01' },
  keepassxc: { label: 'Entry', example: 'Servers/web-01' }
}

/**
 * Host editor: where the password (or key passphrase) comes from. "Fuyplex" keeps the
 * saved-password field; a password manager replaces it with the entry's reference, and
 * Test fetches it once to show that it works (only its length comes back).
 */
export default function VaultSource({
  draft,
  onChange,
  onFill,
  secretLabel
}: {
  draft: VaultDraft
  onChange: (d: VaultDraft) => void
  /** An entry was picked from the list: its name, address and user for the empty fields. */
  onFill: (item: VaultItem) => void
  secretLabel: string
}): React.JSX.Element {
  const [test, setTest] = useState<VaultTestResult | 'busy' | null>(null)
  // The manager's entries, once they were read with "Choose entry…".
  const [entries, setEntries] = useState<{ source: string; list: VaultItem[] } | null>(null)
  const [listing, setListing] = useState<'busy' | string | null>(null)
  /** Any edit makes a list still being read out of date. */
  const edits = useRef(0)
  const set = (patch: Partial<VaultDraft>): void => {
    edits.current++
    setTest(null)
    setListing(null)
    onChange({ ...draft, ...patch })
  }
  const pick = (what: 'database' | 'keyFile'): void => {
    void window.fuyplex.pickVaultFile(what).then((p) => {
      if (p) set(what === 'database' ? { database: p } : { keyFile: p })
    })
  }
  const ref: VaultRef | null = draftToRef(draft)
  const runTest = (): void => {
    if (!ref) return
    setTest('busy')
    window.fuyplex
      .pwmTest(ref)
      .then(setTest, () => setTest({ ok: false, error: 'The test could not run.' }))
  }

  const source = JSON.stringify([draft.kind, draft.database.trim(), draft.keyFile.trim()])
  const choices = entries && entries.source === source ? entries.list : []
  const setEntry = (value: string): void => {
    const item = choices.find((i) => entryOf(i.ref) === value)
    set({ [entryKey(draft.kind)]: value, ...(item ? { exact: value } : {}) })
    if (item) {
      onFill(item)
      setListing(
        item.host
          ? 'Name, address and user name were filled in where they were empty. Press Test.'
          : 'This entry has no server address in its URL field: type the host yourself. Press Test.'
      )
    }
  }
  const listEntries = (): void => {
    if (draft.kind === '') return
    const at = ++edits.current
    setTest(null)
    setListing('busy')
    window.fuyplex
      .pwmItems({
        kind: draft.kind,
        database: draft.database.trim(),
        keyFile: draft.keyFile.trim() || null
      })
      .then(
        (r) => {
          if (at !== edits.current) return
          if (!r.ok) return setListing(r.error)
          setEntries({ source, list: r.items })
          setListing(
            r.items.length === 0
              ? 'There are no entries yet: add one in the password manager, save it, then try again.'
              : `${r.items.length} ${r.items.length === 1 ? 'entry' : 'entries'}: pick one in the Entry box, then press Test.`
          )
        },
        () => {
          if (at === edits.current) setListing('The entries could not be read.')
        }
      )
  }

  return (
    <>
      <label>
        {secretLabel} from
        <select
          className="field"
          value={draft.kind}
          onChange={(e) => set({ kind: e.target.value as VaultKind | '' })}
        >
          <option value="">Saved in Fuyplex, or asked when connecting</option>
          {VAULT_KINDS.map((k) => (
            <option key={k} value={k}>
              {VAULT_LABELS[k]}
            </option>
          ))}
        </select>
      </label>
      {draft.kind === 'keepassxc' && (
        <>
          <label>
            Database
            <span className="row">
              <input
                className="field"
                value={draft.database}
                placeholder="C:\Users\me\Passwords.kdbx"
                spellCheck={false}
                onChange={(e) => set({ database: e.target.value })}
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
                value={draft.keyFile}
                spellCheck={false}
                onChange={(e) => set({ keyFile: e.target.value })}
              />
              <button type="button" onClick={() => pick('keyFile')}>
                Browse…
              </button>
            </span>
          </label>
        </>
      )}
      {draft.kind !== '' && (
        <>
          <label>
            {ENTRY[draft.kind].label}
            <span className="row">
              <ComboBox
                value={draft[entryKey(draft.kind)]}
                placeholder={ENTRY[draft.kind].example}
                spellCheck={false}
                aria-label={ENTRY[draft.kind].label}
                options={choices.map((i) => ({
                  value: entryOf(i.ref),
                  text: draft.kind === 'keepassxc' ? undefined : i.title,
                  label: i.host ? `${i.username ? `${i.username}@` : ''}${i.host}` : undefined
                }))}
                onChange={setEntry}
              />
              <button
                type="button"
                disabled={
                  listing === 'busy' || (draft.kind === 'keepassxc' && draft.database.trim() === '')
                }
                onClick={listEntries}
              >
                {listing === 'busy' ? 'Opening…' : 'Choose entry…'}
              </button>
            </span>
          </label>
          <p className="hint" role="note">
            {listing !== null && listing !== 'busy'
              ? listing
              : `Choose entry… unlocks ${VAULT_LABELS[draft.kind]} and lists its entries. The password inside the chosen entry is the one sent to the server.`}
          </p>
        </>
      )}
      {draft.kind !== '' && (
        <div className="vault-test">
          <button type="button" disabled={!ref || test === 'busy'} onClick={runTest}>
            {test === 'busy' ? 'Testing…' : 'Test'}
          </button>
          <span
            role="status"
            className={test && test !== 'busy' ? (test.ok ? 'vault-ok' : 'vault-error') : 'hint'}
          >
            {test === null || test === 'busy'
              ? 'Asked when connecting; the unlock is kept in memory for 15 minutes.'
              : test.ok
                ? `Works: a ${test.length}-character password.`
                : test.error}
          </span>
        </div>
      )}
    </>
  )
}
