/**
 * Where a host's password comes from when it is not saved in Fuyplex: a password
 * manager, asked at connect time through its own command-line tool. Only the
 * reference is stored; the password never touches Fuyplex's files.
 */
export type VaultRef =
  /** 1Password secret reference, e.g. op://Private/web-01/password (`op read`). */
  | { kind: 'onepassword'; ref: string }
  /** Bitwarden item name or id (`bw get password`). */
  | { kind: 'bitwarden'; item: string }
  /** KeePassXC database file and entry path, e.g. "Servers/web-01" (`keepassxc-cli show`). */
  | { kind: 'keepassxc'; database: string; entry: string; keyFile: string | null }

export type VaultKind = VaultRef['kind']
export const VAULT_KINDS: readonly VaultKind[] = ['onepassword', 'bitwarden', 'keepassxc']

export const VAULT_LABELS: Record<VaultKind, string> = {
  onepassword: '1Password',
  bitwarden: 'Bitwarden',
  keepassxc: 'KeePassXC'
}

/** The command-line tool each manager needs, and where to get it. */
export const VAULT_TOOLS: Record<VaultKind, { exe: string; get: string }> = {
  onepassword: {
    exe: 'op',
    get: '1Password CLI: winget install AgileBits.1Password.CLI, then turn on "Integrate with 1Password CLI" in the 1Password app (Settings > Developer).'
  },
  bitwarden: {
    exe: 'bw',
    get: 'Bitwarden CLI: winget install Bitwarden.CLI (or npm install -g @bitwarden/cli), then sign in once with bw login.'
  },
  keepassxc: {
    exe: 'keepassxc-cli',
    get: 'KeePassXC: winget install KeePassXCTeam.KeePassXC (keepassxc-cli comes with it).'
  }
}

const MAX = 1024
const str = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '' && v.length <= MAX
// Control characters would let a reference smuggle extra lines into a tool's input.
const clean = (v: string): boolean => ![...v].some((c) => c.charCodeAt(0) < 0x20 || c === '\u007f')

/** A well-formed reference; anything else (from a file or the renderer) is refused. */
export function isVaultRef(v: unknown): v is VaultRef {
  if (typeof v !== 'object' || v === null) return false
  const r = v as Record<string, unknown>
  switch (r.kind) {
    case 'onepassword':
      return str(r.ref) && clean(r.ref) && /^op:\/\/[^/]+\/[^/]+\/.+/.test(r.ref)
    case 'bitwarden':
      return str(r.item) && clean(r.item) && !r.item.startsWith('-')
    case 'keepassxc':
      return (
        str(r.database) &&
        clean(r.database) &&
        !r.database.startsWith('-') &&
        str(r.entry) &&
        clean(r.entry) &&
        !r.entry.startsWith('-') &&
        (r.keyFile === null || (str(r.keyFile) && clean(r.keyFile) && !r.keyFile.startsWith('-')))
      )
    default:
      return false
  }
}

/** One line for lists and the title of prompts: "KeePassXC: Servers/web-01". */
export function vaultSummary(r: VaultRef): string {
  const what = r.kind === 'onepassword' ? r.ref : r.kind === 'bitwarden' ? r.item : r.entry
  return `${VAULT_LABELS[r.kind]}: ${what}`
}

/** Result of the host editor's Test button: never the password itself. */
export type VaultTestResult = { ok: true; length: number } | { ok: false; error: string }

/** What Settings shows for each manager's tool. */
export interface VaultToolStatus {
  kind: VaultKind
  path: string | null
  version: string | null
}
