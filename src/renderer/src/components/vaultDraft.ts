import { isVaultRef, type VaultKind, type VaultRef } from '../../../shared/vault'

/** The host editor's password-manager fields while they are being typed. */
export interface VaultDraft {
  kind: VaultKind | ''
  ref: string
  item: string
  database: string
  entry: string
  /** The entry as listed or saved: its spaces belong to the name. A typed one is trimmed. */
  exact?: string
  keyFile: string
}

export function refToDraft(r: VaultRef | null | undefined): VaultDraft {
  return {
    kind: r?.kind ?? '',
    ref: r?.kind === 'onepassword' ? r.ref : '',
    item: r?.kind === 'bitwarden' ? r.item : '',
    database: r?.kind === 'keepassxc' ? r.database : '',
    entry: r?.kind === 'keepassxc' ? r.entry : '',
    ...(r?.kind === 'keepassxc' ? { exact: r.entry } : {}),
    keyFile: r?.kind === 'keepassxc' ? (r.keyFile ?? '') : ''
  }
}

/** The reference the fields describe; null when none is chosen or it is not complete. */
export function draftToRef(d: VaultDraft): VaultRef | null {
  let r: VaultRef
  switch (d.kind) {
    case 'onepassword':
      r = { kind: 'onepassword', ref: d.ref.trim() }
      break
    case 'bitwarden':
      r = { kind: 'bitwarden', item: d.item.trim() }
      break
    case 'keepassxc':
      r = {
        kind: 'keepassxc',
        database: d.database.trim(),
        entry: d.entry === d.exact ? d.entry : d.entry.trim(),
        keyFile: d.keyFile.trim() === '' ? null : d.keyFile.trim()
      }
      break
    default:
      return null
  }
  return isVaultRef(r) ? r : null
}

/** Why the fields cannot be saved yet, for the editor's error line. */
export function draftProblem(d: VaultDraft): string | null {
  if (d.kind === '' || draftToRef(d)) return null
  switch (d.kind) {
    case 'onepassword':
      return '1Password: enter a secret reference like op://Vault/Item/password'
    case 'bitwarden':
      return 'Bitwarden: enter the item name or id'
    case 'keepassxc':
      return 'KeePassXC: choose the database and enter the entry'
  }
}

/** The draft field that names the entry of each manager. */
export const entryKey = (kind: VaultKind | ''): 'ref' | 'item' | 'entry' =>
  kind === 'onepassword' ? 'ref' : kind === 'bitwarden' ? 'item' : 'entry'

export const entryOf = (r: VaultRef): string =>
  r.kind === 'onepassword' ? r.ref : r.kind === 'bitwarden' ? r.item : r.entry
