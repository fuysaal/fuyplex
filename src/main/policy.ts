/**
 * Administrator policy (Group Policy / Intune). Windows: values under
 * HKLM\SOFTWARE\Policies\Fuyplex, else HKCU\SOFTWARE\Policies\Fuyplex (machine
 * wins; see build/policies/fuyplex.admx). Linux: /etc/fuyplex/policy.json with
 * the same names. Read once at start; a changed policy applies after a restart.
 * A policy value always beats the user's setting, and the setting shows as managed.
 */
import { execFile, execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { Settings } from '../shared/types'
import { testHooksAllowed } from './testHooks'

export interface Policy {
  disableAI?: boolean
  disableCli?: boolean
  disableListener?: boolean
  requireSecurityCheck?: boolean
  requireLock?: boolean
  lockIdleMinutes?: number
  disablePasswordSaving?: boolean
  requireSessionLogging?: boolean
  sessionLogFolder?: string
  disableOsc52?: boolean
  blockShellTelemetry?: boolean
  disableTelnet?: boolean
  disableAgentForwarding?: boolean
  disableUpdateCheck?: boolean
}

/** Registry / JSON value name → policy field and its type. */
export const POLICY_NAMES: Record<string, [keyof Policy, 'bool' | 'int' | 'string']> = {
  DisableAI: ['disableAI', 'bool'],
  DisableLocalCLI: ['disableCli', 'bool'],
  DisableReverseShellListener: ['disableListener', 'bool'],
  RequireServerSecurityCheck: ['requireSecurityCheck', 'bool'],
  RequireLock: ['requireLock', 'bool'],
  LockIdleMinutes: ['lockIdleMinutes', 'int'],
  DisablePasswordSaving: ['disablePasswordSaving', 'bool'],
  RequireSessionLogging: ['requireSessionLogging', 'bool'],
  SessionLogFolder: ['sessionLogFolder', 'string'],
  DisableClipboardFromPrograms: ['disableOsc52', 'bool'],
  BlockShellTelemetry: ['blockShellTelemetry', 'bool'],
  DisableTelnet: ['disableTelnet', 'bool'],
  DisableAgentForwarding: ['disableAgentForwarding', 'bool'],
  DisableUpdateCheck: ['disableUpdateCheck', 'bool']
}

/** Builds a Policy from name → raw value pairs; unknown names and bad values are ignored. */
export function policyFrom(values: Record<string, unknown>): Policy {
  const p: Policy = {}
  for (const [name, raw] of Object.entries(values)) {
    const def = POLICY_NAMES[name]
    if (!def) continue
    const [field, type] = def
    if (type === 'bool' && (raw === 0 || raw === 1 || typeof raw === 'boolean'))
      (p as Record<string, unknown>)[field] = raw === true || raw === 1
    else if (
      type === 'int' &&
      Number.isInteger(raw) &&
      (raw as number) >= 1 &&
      (raw as number) <= 480
    )
      (p as Record<string, unknown>)[field] = raw
    else if (
      type === 'string' &&
      typeof raw === 'string' &&
      raw.trim() !== '' &&
      raw.length <= 4096
    )
      (p as Record<string, unknown>)[field] = raw.trim()
  }
  return p
}

/** Values of `reg query <key>` output: REG_DWORD as numbers, REG_SZ / REG_EXPAND_SZ as text. */
export function parseRegQuery(out: string): Record<string, unknown> {
  const values: Record<string, unknown> = {}
  for (const line of out.split(/\r?\n/)) {
    const m = /^\s{4}(\S+)\s{4}(REG_\w+)\s{4}(.*)$/.exec(line)
    if (!m) continue
    const [, name, type, data] = m
    if (type === 'REG_DWORD') values[name] = Number.parseInt(data, 16)
    else if (type === 'REG_SZ' || type === 'REG_EXPAND_SZ') values[name] = data
  }
  return values
}

const regExe = (): string =>
  path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'reg.exe')
const REG_OPTIONS = { windowsHide: true, timeout: 5000, encoding: 'utf8' } as const

function readRegistry(key: string): Record<string, unknown> {
  try {
    return parseRegQuery(execFileSync(regExe(), ['query', key], REG_OPTIONS))
  } catch {
    return {} // key absent: no policy
  }
}

/** Like readRegistry, without blocking; the same answer for an absent key. */
function readRegistryAsync(key: string): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    try {
      execFile(regExe(), ['query', key], REG_OPTIONS, (err, out) =>
        resolve(err ? {} : parseRegQuery(out))
      )
    } catch {
      resolve({})
    }
  })
}

const USER_KEY = 'HKCU\\SOFTWARE\\Policies\\Fuyplex'
const MACHINE_KEY = 'HKLM\\SOFTWARE\\Policies\\Fuyplex'

/** The policy in force: machine first, then user (machine values win). */
export function readPolicy(env: Record<string, string | undefined> = process.env): Policy {
  if (process.platform === 'win32') {
    // Tests point this at a private key so they never touch real policies.
    if (testHooksAllowed(env) && env.FUYPLEX_POLICY_KEY)
      return policyFrom(readRegistry(env.FUYPLEX_POLICY_KEY))
    const user = readRegistry(USER_KEY)
    const machine = readRegistry(MACHINE_KEY)
    return policyFrom({ ...user, ...machine })
  }
  const file =
    testHooksAllowed(env) && env.FUYPLEX_POLICY_FILE
      ? env.FUYPLEX_POLICY_FILE
      : '/etc/fuyplex/policy.json'
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown
    return typeof j === 'object' && j !== null ? policyFrom(j as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

let cached: Policy | null = null
let reading: Promise<void> | null = null

/** The policy read at start (cached for the life of the process). */
export function policy(): Policy {
  cached ??= readPolicy()
  return cached
}

/**
 * Reads the policy while the app's modules load, so the first window does not wait for
 * two reg.exe runs in a row. The app awaits this before it uses any setting; a caller
 * that cannot wait still gets the policy from the blocking read in policy().
 */
export function preloadPolicy(): Promise<void> {
  return (reading ??= preload(process.env))
}

async function preload(env: Record<string, string | undefined>): Promise<void> {
  if (process.platform !== 'win32') {
    policy()
    return
  }
  const keys =
    testHooksAllowed(env) && env.FUYPLEX_POLICY_KEY
      ? [env.FUYPLEX_POLICY_KEY]
      : [USER_KEY, MACHINE_KEY]
  const read = await Promise.all(keys.map(readRegistryAsync))
  // Later keys win: machine over user.
  cached ??= policyFrom(Object.assign({}, ...read) as Record<string, unknown>)
}

/** For tests. */
export function setPolicyForTest(p: Policy | null): void {
  cached = p
  reading = null
}

/** Settings keys a policy fixes, with the value it forces. */
export function forcedSettings(p: Policy): Partial<Settings> {
  const f: Partial<Settings> = {}
  if (p.disableAI) f.aiEnabled = false
  if (p.disableCli) f.cliEnabled = false
  if (p.disableListener) f.listenerEnabled = false
  if (p.requireSecurityCheck) f.sshAuditEnabled = true
  if (p.requireLock) f.lockEnabled = true
  if (p.lockIdleMinutes !== undefined) f.lockIdleMinutes = p.lockIdleMinutes
  if (p.requireSessionLogging) f.sessionLogging = true
  if (p.sessionLogFolder !== undefined) f.logDir = p.sessionLogFolder
  if (p.disableOsc52) f.osc52Enabled = false
  if (p.blockShellTelemetry) f.shellTelemetryOff = true
  return f
}

/** `s` with every policy value applied. */
export function applyPolicy(s: Settings, p: Policy = policy()): Settings {
  return { ...s, ...forcedSettings(p) }
}

/** What the window needs: which settings are managed, and the non-setting rules. */
export function policySummary(p: Policy = policy()): {
  managed: string[]
  disablePasswordSaving: boolean
  disableTelnet: boolean
  disableAgentForwarding: boolean
  disableUpdateCheck: boolean
} {
  return {
    managed: Object.keys(forcedSettings(p)),
    disablePasswordSaving: p.disablePasswordSaving === true,
    disableTelnet: p.disableTelnet === true,
    disableAgentForwarding: p.disableAgentForwarding === true,
    disableUpdateCheck: p.disableUpdateCheck === true
  }
}
