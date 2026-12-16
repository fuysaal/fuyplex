import { execFile } from 'node:child_process'
import path from 'node:path'
import type { ShellInfo } from '../../shared/types'

/**
 * UAC helpers for administrator tabs (see elevatedPty.ts): which shells can elevate,
 * and the PowerShell that starts a program through the UAC prompt.
 */

/**
 * Only shells that start from their executable and arguments: an environment
 * (MSYS2, Cygwin) or a start-up script (Developer PowerShell) cannot pass through UAC.
 */
export function canElevate(s: ShellInfo, platform: NodeJS.Platform = process.platform): boolean {
  return platform === 'win32' && !s.env && !s.prelude
}

/** One argument quoted the way Windows programs split their command line. */
export function winQuote(arg: string): string {
  if (arg !== '' && !/[\s"]/.test(arg)) return arg
  let out = '"'
  let slashes = 0
  for (const ch of arg) {
    if (ch === '\\') {
      slashes++
      continue
    }
    if (ch === '"') {
      out += '\\'.repeat(slashes * 2 + 1) + '"'
    } else {
      out += '\\'.repeat(slashes) + ch
    }
    slashes = 0
  }
  return out + '\\'.repeat(slashes * 2) + '"'
}

const psLiteral = (s: string): string => `'${s.replace(/'/g, "''")}'`

/** Exit code of the script when the user says No at the UAC prompt. */
export const ELEVATE_CANCELLED_EXIT = 3

/**
 * PowerShell that starts the shell elevated. Exit 0 when it started,
 * ELEVATE_CANCELLED_EXIT when the UAC prompt was declined (ERROR_CANCELLED, 1223), 1 otherwise.
 */
export function elevateScript(
  s: Pick<ShellInfo, 'value' | 'args'>,
  startIn?: string,
  opts: { hidden?: boolean; elevate?: boolean; wait?: boolean } = {}
): string {
  // .NET rather than Start-Process: Start-Process drops the Windows error code, so a
  // No at the UAC prompt (ERROR_CANCELLED) could not be told from a failure.
  const lines = [
    "$ErrorActionPreference = 'Stop'",
    '$p = New-Object System.Diagnostics.ProcessStartInfo',
    `$p.FileName = ${psLiteral(s.value)}`,
    '$p.UseShellExecute = $true'
  ]
  if (s.args && s.args.length > 0)
    lines.push(`$p.Arguments = ${psLiteral(s.args.map(winQuote).join(' '))}`)
  if (opts.elevate !== false) lines.push("$p.Verb = 'runas'")
  if (opts.hidden) lines.push("$p.WindowStyle = 'Hidden'")
  if (startIn && path.win32.isAbsolute(startIn))
    lines.push(`$p.WorkingDirectory = ${psLiteral(startIn)}`)
  return [
    ...lines,
    `try { $x = [System.Diagnostics.Process]::Start($p)${opts.wait ? '; $x.WaitForExit()' : ''}; exit 0 }`,
    'catch {',
    '  $e = $_.Exception',
    `  while ($e) { if ($e.NativeErrorCode -eq 1223) { exit ${ELEVATE_CANCELLED_EXIT} }; $e = $e.InnerException }`,
    '  exit 1',
    '}'
  ].join('\n')
}

export type RunPs = (script: string) => Promise<number>

const windowsPowerShell = (): string =>
  path.win32.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32',
    'WindowsPowerShell',
    'v1.0',
    'powershell.exe'
  )

/** Runs a script with Windows PowerShell (always present) and resolves its exit code. */
export const runPowerShell: RunPs = (script) =>
  new Promise((resolve) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64')
    execFile(
      windowsPowerShell(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: 5 * 60_000 },
      (err) => {
        if (!err) return resolve(0)
        const code = (err as { code?: unknown }).code
        resolve(typeof code === 'number' ? code : 1)
      }
    )
  })
