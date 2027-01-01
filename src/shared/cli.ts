/** Local CLI protocol. Untrusted requests are validated here and again at authorization. */
export const CLI_MAX_ARGS = 128
export const CLI_MAX_COMMAND = 16_384
export const CLI_MAX_TIMEOUT = 300
export const CLI_MAX_RETRIES = 2
export const CLI_OUTPUT_LIMIT = 8 * 1024 * 1024
export type CliRequest =
  | { kind: 'hosts' }
  | {
      kind: 'exec'
      host: string
      args: string[]
      timeout: number
      retries: number
      elevate: boolean
    }
export interface CliInvocation {
  request: CliRequest
  json: boolean
}
export type CliFailure =
  | 'INVALID_ARGS'
  | 'CLI_DISABLED'
  | 'APP_CLOSED'
  | 'LOCKED'
  | 'HOST_NOT_ALLOWED'
  | 'AMBIGUOUS_HOST'
  | 'INTERACTION_REQUIRED'
  | 'POLICY_DENIED'
  | 'UNSUPPORTED_HOST'
  | 'ELEVATION_NOT_ALLOWED'
  | 'HOST_KEY_REFUSED'
  | 'AUTHENTICATION_FAILED'
  | 'CONNECT_FAILED'
  | 'DISCONNECTED_AFTER_SEND'
  | 'TIMEOUT'
  | 'OUTPUT_LIMIT'
  | 'BUSY'
  | 'AUDIT_UNAVAILABLE'
  | 'CANCELLED'
  | 'IPC_FAILED'
export interface CliHost {
  id: string
  name: string
}
export type CliResult =
  | { ok: true; hosts: CliHost[] }
  | { ok: true; exitCode: number; stdout: string; stderr: string }
  | { ok: false; code: CliFailure }

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const hasControl = (s: string): boolean => {
  for (const ch of s) {
    const n = ch.charCodeAt(0)
    if (n < 32 || n === 127) return true
  }
  return false
}
const safeText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.length > 0 && v.length <= max && !hasControl(v)
const numberIn = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max
export const isCliHostIds = (v: unknown): v is string[] =>
  Array.isArray(v) &&
  v.length <= 1000 &&
  v.every((id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id)) &&
  new Set(v).size === v.length

export function parseCliRequest(v: unknown): CliRequest | null {
  if (!isRecord(v)) return null
  if (v.kind === 'hosts' && Object.keys(v).length === 1) return { kind: 'hosts' }
  if (
    v.kind !== 'exec' ||
    Object.keys(v).length !== 6 ||
    !safeText(v.host, 200) ||
    !Array.isArray(v.args) ||
    v.args.length < 1 ||
    v.args.length > CLI_MAX_ARGS ||
    !v.args.every((a) => typeof a === 'string' && a.length <= CLI_MAX_COMMAND && !hasControl(a)) ||
    !v.args[0] ||
    v.args.reduce((n, a) => n + a.length, 0) > CLI_MAX_COMMAND ||
    !numberIn(v.timeout, 1, CLI_MAX_TIMEOUT) ||
    !numberIn(v.retries, 0, CLI_MAX_RETRIES) ||
    typeof v.elevate !== 'boolean'
  )
    return null
  return {
    kind: 'exec',
    host: v.host,
    args: [...v.args],
    timeout: v.timeout,
    retries: v.retries,
    elevate: v.elevate
  }
}

/** Commands and their arguments are never reinterpreted by a local shell. */
export function parseCliArgs(argv: string[]): CliInvocation | null {
  const [kind, host, ...tail] = argv
  if (kind === 'hosts' && (argv.length === 1 || (argv.length === 2 && host === '--json')))
    return { request: { kind: 'hosts' }, json: host === '--json' }
  if (kind !== 'exec' || !host || host.startsWith('-')) return null
  const divider = tail.indexOf('--')
  if (divider < 0) return null
  const options = tail.slice(0, divider)
  const args = tail.slice(divider + 1)
  let json = false
  let elevate = false
  let timeout = 30
  let retries = 0
  const seen = new Set<string>()
  for (let i = 0; i < options.length; i++) {
    const option = options[i]
    const key = option === '--no-elevate' ? '--elevate' : option
    if (seen.has(key)) return null
    seen.add(key)
    if (option === '--json') json = true
    else if (option === '--elevate' || option === '--no-elevate') elevate = option === '--elevate'
    else if (option === '--timeout' || option === '--retry') {
      const value = options[++i]
      if (!value || !/^\d+$/.test(value)) return null
      if (option === '--timeout') timeout = Number(value)
      else retries = Number(value)
    } else return null
  }
  const request = parseCliRequest({ kind: 'exec', host, args, timeout, retries, elevate })
  return request ? { request, json } : null
}

export const cliFailure = (code: CliFailure): CliResult => ({ ok: false, code })

/** POSIX SSH exec: preserve argv boundaries; shell syntax requires explicit sh -c. */
export const quoteRemoteArg = (arg: string): string => "'" + arg.replace(/'/g, "'\\''") + "'"
export function remoteCliCommand(args: string[], elevate: boolean): string {
  const command = args.map(quoteRemoteArg).join(' ')
  // No password prompt, no PTY, no fallback to an interactive root shell.
  return elevate ? 'sudo -n -- sh -c ' + quoteRemoteArg(command) : command
}
