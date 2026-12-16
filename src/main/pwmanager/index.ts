import type { AuthPrompt } from '../../shared/types'
import { csvRows } from '../backup/foreign'
import { toVaultItem, type VaultItem, type VaultListSource } from '../../shared/vaultItems'
import {
  VAULT_KINDS,
  VAULT_LABELS,
  VAULT_TOOLS,
  isVaultRef,
  vaultSummary,
  type VaultKind,
  type VaultRef,
  type VaultToolStatus
} from '../../shared/vault'

/** How a tool is started: a program, or a script run by Fuyplex's own Node. */
export interface ToolCommand {
  file: string
  /** Put before the tool's own arguments (e.g. the script path). */
  prefix: string[]
  env?: Record<string, string>
}

export interface RunResult {
  code: number | null
  stdout: string
  stderr: string
  timedOut: boolean
}

export interface VaultDeps {
  /** Whether a file is there: keepassxc-cli fails without a word when one is not. */
  exists?(file: string): boolean
  /** Locates a manager's tool; null when it is not installed. */
  find(kind: VaultKind): ToolCommand | null
  /** Runs it. Secrets go in `env` or `input`, never in `args`. */
  run(
    cmd: ToolCommand,
    args: string[],
    o: { env?: Record<string, string>; input?: string; timeoutMs: number }
  ): Promise<RunResult>
  /** Fuyplex's password dialog; null = cancelled. */
  ask(p: AuthPrompt): Promise<string | null>
  now(): number
}

export type VaultErrorCode =
  'NOT_INSTALLED' | 'NOT_SIGNED_IN' | 'LOCKED' | 'CANCELLED' | 'NOT_FOUND' | 'TIMEOUT' | 'FAILED'

/** A failure with a message fit to show the user (never contains the secret). */
export class VaultError extends Error {
  constructor(
    readonly code: VaultErrorCode,
    message: string
  ) {
    super(message)
  }
}

/** Unlocked vaults are remembered this long, then asked again. */
export const UNLOCK_TTL_MS = 15 * 60 * 1000
/** 1Password may wait for the user to approve in its app (Windows Hello). */
const OP_TIMEOUT_MS = 90_000
const TIMEOUT_MS = 20_000
/** Wrong database password: ask again this many times. */
const KEEPASS_TRIES = 3

const firstLine = (s: string): string =>
  s
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l !== '') ?? ''
const stripEol = (s: string): string => s.replace(/\r?\n$/, '')

const MAX_ENTRIES = 5000
const text = (v: unknown): string => (typeof v === 'string' ? v : '')
const records = (json: string): Array<Record<string, unknown>> => {
  const v = JSON.parse(json) as unknown
  return Array.isArray(v)
    ? v.filter((x): x is Record<string, unknown> => typeof x === 'object' && x !== null)
    : []
}
const usable = (items: VaultItem[]): VaultItem[] =>
  items.filter((i) => i.title !== '' && isVaultRef(i.ref)).slice(0, MAX_ENTRIES)

/**
 * `keepassxc-cli export -f csv`: the only way to read every entry's address at once. It also
 * prints the passwords; that column is dropped here and never leaves this function.
 */
export function keepassItems(csv: string, database: string, keyFile: string | null): VaultItem[] {
  const rows = csvRows(csv.replace(/^\ufeff/, ''))
  const head = (rows.shift() ?? []).map((h) => h.trim().toLowerCase())
  const cell = (r: string[], name: string): string => r[head.indexOf(name)] ?? ''
  const seen = new Map<string, VaultItem>()
  const out: VaultItem[] = []
  for (const r of rows) {
    // "Passwords/Lab/Web": the first part is the database's root group, not in entry paths.
    const folders = cell(r, 'group').split('/').slice(1)
    if (/^(Recycle Bin|Geri Dönüşüm Kutusu)$/i.test(folders[0] ?? '')) continue
    const title = cell(r, 'title')
    const entry = [...folders, title].join('/')
    const item = toVaultItem(
      { kind: 'keepassxc', database, entry, keyFile },
      {
        title,
        username: cell(r, 'username'),
        urls: [cell(r, 'url')],
        group: folders.join('/')
      }
    )
    // keepassxc-cli finds entries by path: it would answer for the first one only.
    if (seen.has(entry)) item.problem = 'duplicate'
    else seen.set(entry, item)
    out.push(item)
  }
  return usable(out)
}

/** `bw list items`: logins only; passwords and notes in the answer are dropped here. */
export function bitwardenItems(json: string): VaultItem[] {
  return usable(
    records(json)
      .filter((i) => i.type === 1)
      .map((i) => {
        const login = (i.login ?? {}) as { username?: unknown; uris?: unknown }
        const uris = Array.isArray(login.uris) ? (login.uris as Array<{ uri?: unknown }>) : []
        return toVaultItem(
          { kind: 'bitwarden', item: text(i.id) },
          {
            title: text(i.name),
            username: text(login.username),
            urls: uris.map((u) => text(u?.uri))
          }
        )
      })
  )
}

/** `op item list`: holds no secrets; the user name is its "additional information". */
export function onePasswordItems(json: string): VaultItem[] {
  return usable(
    records(json).map((i) => {
      const vault = (i.vault ?? {}) as { id?: unknown }
      const urls = Array.isArray(i.urls) ? (i.urls as Array<{ href?: unknown }>) : []
      const user = text(i.additional_information)
      return toVaultItem(
        { kind: 'onepassword', ref: `op://${text(vault.id)}/${text(i.id)}/password` },
        {
          title: text(i.title),
          username: user === '—' ? '' : user,
          urls: urls.map((u) => text(u?.href))
        }
      )
    })
  )
}

export class PasswordManagers {
  /** Bitwarden session key and KeePassXC database passwords, with their expiry. */
  private bwSession: { key: string; until: number } | null = null
  private kdbx = new Map<string, { password: string; until: number }>()
  // Two connects at once ask for a master password once: the second waits for the first.
  private bwPending: Promise<string> | null = null
  private kdbxQueue = new Map<string, Promise<unknown>>()

  constructor(private d: VaultDeps) {}

  /** Drops every remembered unlock (Fuyplex locked, quitting, or the user asked). */
  forget(): void {
    this.bwSession = null
    this.kdbx.clear()
  }

  private tool(kind: VaultKind): ToolCommand {
    const tool = this.d.find(kind)
    if (!tool)
      throw new VaultError(
        'NOT_INSTALLED',
        `${VAULT_LABELS[kind]} command-line tool not found. ${VAULT_TOOLS[kind].get}`
      )
    return tool
  }

  /** The password the reference points to. Throws VaultError. */
  async fetch(ref: VaultRef): Promise<string> {
    const tool = this.tool(ref.kind)
    switch (ref.kind) {
      case 'onepassword':
        return this.onePassword(tool, ref.ref)
      case 'bitwarden':
        return this.bitwarden(tool, ref.item)
      case 'keepassxc':
        return this.oneAtATime(ref.database, () => this.keepass(tool, ref))
    }
  }

  /** Every entry as a host to add, without its password. Throws VaultError. */
  async items(src: VaultListSource): Promise<VaultItem[]> {
    const tool = this.tool(src.kind)
    try {
      switch (src.kind) {
        case 'onepassword': {
          const args = ['item', 'list', '--categories', 'Login', '--format', 'json']
          return onePasswordItems(await this.op(tool, args, 'the item list'))
        }
        case 'bitwarden':
          return bitwardenItems(await this.bw(tool, ['list', 'items'], ''))
        case 'keepassxc': {
          const database = src.database ?? ''
          const keyFile = src.keyFile ?? null
          const csv = await this.oneAtATime(database, () =>
            this.keepassRun(tool, database, keyFile, ['export', '-q', '-f', 'csv'], [])
          )
          return keepassItems(csv, database, keyFile)
        }
      }
    } catch (e) {
      // JSON.parse quotes its input, which can hold passwords: never pass that on.
      if (e instanceof VaultError) throw e
      throw new VaultError('FAILED', `${VAULT_LABELS[src.kind]}: unexpected answer.`)
    }
  }

  /** Which tools are installed, with their versions. */
  async status(): Promise<VaultToolStatus[]> {
    return Promise.all(
      VAULT_KINDS.map(async (kind) => {
        const tool = this.d.find(kind)
        if (!tool) return { kind, path: null, version: null }
        const r = await this.d.run(tool, ['--version'], { timeoutMs: 8000 }).catch(() => null)
        const version =
          r && r.code === 0 ? firstLine(r.stdout).replace(/^keepassxc-cli\s+/i, '') : null
        return { kind, path: tool.file === process.execPath ? tool.prefix[0] : tool.file, version }
      })
    )
  }

  private onePassword(tool: ToolCommand, ref: string): Promise<string> {
    return this.op(tool, ['read', '--no-newline', ref], ref)
  }

  private async op(tool: ToolCommand, args: string[], what: string): Promise<string> {
    const r = await this.d.run(tool, args, { timeoutMs: OP_TIMEOUT_MS })
    if (r.timedOut) throw new VaultError('TIMEOUT', '1Password did not answer in time.')
    if (r.code === 0) return r.stdout
    const err = r.stderr.toLowerCase()
    if (/dismissed|denied|cancel/.test(err))
      throw new VaultError('CANCELLED', '1Password: the request was not approved.')
    if (/not signed in|sign in|no accounts configured|session expired|authorization/.test(err))
      throw new VaultError(
        'NOT_SIGNED_IN',
        '1Password is locked or not linked to its CLI. Unlock the 1Password app and turn on Settings > Developer > "Integrate with 1Password CLI".'
      )
    if (
      /isn't an item|not found|could not find|no item|invalid secret reference|isn't a field/.test(
        err
      )
    )
      throw new VaultError('NOT_FOUND', `1Password: nothing at ${what}.`)
    throw new VaultError('FAILED', `1Password: ${firstLine(r.stderr) || 'the CLI failed'}`)
  }

  private async bitwarden(tool: ToolCommand, item: string): Promise<string> {
    return stripEol(await this.bw(tool, ['get', 'password', item], item))
  }

  private async bw(tool: ToolCommand, args: string[], item: string): Promise<string> {
    if (!this.bwPending)
      this.bwPending = this.bwUnlock(tool).finally(() => {
        this.bwPending = null
      })
    const session = await this.bwPending
    const r = await this.d.run(tool, [...args, '--nointeraction'], {
      env: { BW_SESSION: session },
      timeoutMs: TIMEOUT_MS
    })
    if (r.timedOut) throw new VaultError('TIMEOUT', 'Bitwarden did not answer in time.')
    if (r.code === 0 && r.stdout !== '') return r.stdout
    const err = r.stderr.toLowerCase()
    if (/more than one result/.test(err))
      throw new VaultError(
        'NOT_FOUND',
        `Bitwarden: more than one item matches "${item}". Use the item id instead.`
      )
    if (/not found/.test(err)) throw new VaultError('NOT_FOUND', `Bitwarden: no item "${item}".`)
    if (/locked|session/.test(err)) {
      this.bwSession = null
      throw new VaultError('LOCKED', 'Bitwarden: the vault is locked. Try again to unlock it.')
    }
    throw new VaultError('FAILED', `Bitwarden: ${firstLine(r.stderr) || 'the CLI failed'}`)
  }

  /** Runs fetches from one KeePass database in turn, so a cached password is reused. */
  private oneAtATime<T>(key: string, run: () => Promise<T>): Promise<T> {
    const before = this.kdbxQueue.get(key) ?? Promise.resolve()
    const next = before.catch(() => undefined).then(run)
    const tail = next.catch(() => undefined)
    this.kdbxQueue.set(key, tail)
    void tail.then(() => {
      if (this.kdbxQueue.get(key) === tail) this.kdbxQueue.delete(key)
    })
    return next
  }

  /** A session key for an unlocked Bitwarden vault, asking the master password if needed. */
  private async bwUnlock(tool: ToolCommand): Promise<string> {
    const now = this.d.now()
    if (this.bwSession && this.bwSession.until > now) return this.bwSession.key
    this.bwSession = null
    const st = await this.d.run(tool, ['status'], { timeoutMs: TIMEOUT_MS })
    if (st.timedOut) throw new VaultError('TIMEOUT', 'Bitwarden did not answer in time.')
    let status: string
    try {
      status = String((JSON.parse(st.stdout) as { status?: unknown }).status ?? '')
    } catch {
      throw new VaultError('FAILED', `Bitwarden: ${firstLine(st.stderr) || 'unexpected status'}`)
    }
    if (status === 'unauthenticated')
      throw new VaultError(
        'NOT_SIGNED_IN',
        'Bitwarden CLI is not signed in. Run bw login once in a terminal.'
      )
    const password = await this.d.ask({
      title: 'Bitwarden',
      prompt: 'Master password to unlock Bitwarden (kept in memory for 15 minutes)',
      echo: false
    })
    if (password === null) throw new VaultError('CANCELLED', 'Bitwarden unlock was cancelled.')
    const u = await this.d.run(tool, ['unlock', '--raw', '--passwordenv', 'FUYPLEX_BW_PASSWORD'], {
      env: { FUYPLEX_BW_PASSWORD: password },
      timeoutMs: TIMEOUT_MS
    })
    if (u.timedOut) throw new VaultError('TIMEOUT', 'Bitwarden did not answer in time.')
    const key = u.stdout.trim()
    if (u.code !== 0 || key === '')
      throw new VaultError('LOCKED', 'Bitwarden: wrong master password, the vault stays locked.')
    this.bwSession = { key, until: now + UNLOCK_TTL_MS }
    return key
  }

  private async keepass(
    tool: ToolCommand,
    ref: Extract<VaultRef, { kind: 'keepassxc' }>
  ): Promise<string> {
    const show = ['show', '-q', '-s', '-a', 'Password']
    return stripEol(await this.keepassRun(tool, ref.database, ref.keyFile, show, [ref.entry]))
  }

  /** Runs keepassxc-cli on a database, asking its password when it is not remembered. */
  private async keepassRun(
    tool: ToolCommand,
    database: string,
    keyFile: string | null,
    command: string[],
    rest: string[]
  ): Promise<string> {
    const args = [...command, ...(keyFile ? ['-k', keyFile] : []), database, ...rest]
    for (const f of [database, keyFile])
      if (f && this.d.exists && !this.d.exists(f))
        throw new VaultError('NOT_FOUND', `KeePassXC: ${f} was not found on this PC.`)
    for (let i = 0; i < KEEPASS_TRIES; i++) {
      const now = this.d.now()
      const cached = this.kdbx.get(database)
      let password = cached && cached.until > now ? cached.password : null
      if (password === null) {
        this.kdbx.delete(database)
        password = await this.d.ask({
          title: 'KeePassXC',
          prompt:
            (i > 0 ? 'Wrong password. ' : '') +
            `Password of ${database} (kept in memory for 15 minutes)`,
          echo: false
        })
        if (password === null) throw new VaultError('CANCELLED', 'KeePassXC unlock was cancelled.')
      }
      const r = await this.d.run(tool, args, { input: password + '\n', timeoutMs: TIMEOUT_MS })
      if (r.timedOut) throw new VaultError('TIMEOUT', 'KeePassXC did not answer in time.')
      if (r.code === 0) {
        this.kdbx.set(database, { password, until: now + UNLOCK_TTL_MS })
        return r.stdout
      }
      const err = r.stderr.toLowerCase()
      if (rest.length > 0 && /could not find entry|not found/.test(err) && !/database/.test(err)) {
        // The database opened, so its password was right: keep it for the next try.
        this.kdbx.set(database, { password, until: now + UNLOCK_TTL_MS })
        throw new VaultError(
          'NOT_FOUND',
          `KeePassXC: no entry "${rest[0]}" in this database (capital letters count). Use “Choose entry…” to pick it from the list.`
        )
      }
      // With -q a wrong password prints nothing at all; without -q it says "Invalid credentials".
      if (
        err.trim() === '' ||
        /invalid credentials|wrong key|hmac|key file|credentials/.test(err)
      ) {
        this.kdbx.delete(database)
        continue
      }
      if (/no such file|does not exist|failed to open|cannot open/.test(err))
        throw new VaultError('NOT_FOUND', `KeePassXC: cannot open ${database}.`)
      throw new VaultError('FAILED', `KeePassXC: ${firstLine(r.stderr) || 'the CLI failed'}`)
    }
    throw new VaultError(
      'LOCKED',
      keyFile
        ? 'KeePassXC: wrong database password or key file.'
        : 'KeePassXC: wrong database password (or the database also needs a key file).'
    )
  }
}

/** For prompts and logs: what is being fetched, without any secret. */
export const describeRef = vaultSummary
