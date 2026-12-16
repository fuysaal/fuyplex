import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { VAULT_TOOLS, type VaultKind } from '../../shared/vault'
import type { RunResult, ToolCommand } from './index'

/** Usual install places besides PATH (an app started from the Start menu has a short PATH). */
function knownPlaces(kind: VaultKind, env: NodeJS.ProcessEnv): string[] {
  const local = env.LOCALAPPDATA ?? ''
  const roaming = env.APPDATA ?? ''
  const pf = env.ProgramFiles ?? 'C:\\Program Files'
  if (process.platform === 'win32') {
    const links = path.join(local, 'Microsoft', 'WinGet', 'Links')
    switch (kind) {
      case 'onepassword':
        return [path.join(links, 'op.exe'), path.join(pf, '1Password CLI', 'op.exe')]
      case 'bitwarden':
        return [path.join(links, 'bw.exe'), path.join(roaming, 'npm', 'bw.cmd')]
      case 'keepassxc':
        return [path.join(pf, 'KeePassXC', 'keepassxc-cli.exe')]
    }
  }
  if (process.platform === 'darwin' && kind === 'keepassxc')
    return ['/Applications/KeePassXC.app/Contents/MacOS/keepassxc-cli']
  return ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'].map((d) =>
    path.join(d, VAULT_TOOLS[kind].exe)
  )
}

/**
 * An npm-installed Bitwarden CLI is a .cmd shim; running a .cmd needs a shell, which
 * would let an item name inject commands. Run the CLI's script with Fuyplex's own Node
 * instead (ELECTRON_RUN_AS_NODE).
 */
function fromNpmShim(shim: string): ToolCommand | null {
  const script = path.join(
    path.dirname(shim),
    'node_modules',
    '@bitwarden',
    'cli',
    'build',
    'bw.js'
  )
  if (!fs.existsSync(script)) return null
  return { file: process.execPath, prefix: [script], env: { ELECTRON_RUN_AS_NODE: '1' } }
}

function asCommand(file: string): ToolCommand | null {
  if (!fs.existsSync(file)) return null
  if (/\.(cmd|bat)$/i.test(file)) return fromNpmShim(file)
  return { file, prefix: [] }
}

/** The manager's tool: first on PATH, then the usual install places. */
export function findTool(
  kind: VaultKind,
  env: NodeJS.ProcessEnv = process.env
): ToolCommand | null {
  const exe = VAULT_TOOLS[kind].exe
  const exts = process.platform === 'win32' ? ['.exe', '.cmd'] : ['']
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter((d) => d.trim() !== '')
  for (const dir of dirs)
    for (const ext of exts) {
      const c = asCommand(path.join(dir, exe + ext))
      if (c) return c
    }
  for (const p of knownPlaces(kind, env)) {
    const c = asCommand(p)
    if (c) return c
  }
  return null
}

/** Fuyplex's own switches must not reach the tools (test profiles, Node mode). */
function baseEnv(): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(process.env)) {
    if (v === undefined || /^FUYPLEX_|^ELECTRON_/i.test(k)) continue
    out[k] = v
  }
  return out
}

/** A whole vault's item list can be many megabytes. */
const LIMIT = 64 * 1024 * 1024

/** Runs a tool with no window and no shell; stdin gets `input` (or is closed at once). */
export function runTool(
  cmd: ToolCommand,
  args: string[],
  o: { env?: Record<string, string>; input?: string; timeoutMs: number }
): Promise<RunResult> {
  return new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let timedOut = false
    let done = false
    const child = spawn(cmd.file, [...cmd.prefix, ...args], {
      env: { ...baseEnv(), ...cmd.env, ...o.env },
      windowsHide: true,
      shell: false
    })
    const finish = (code: number | null): void => {
      if (done) return
      done = true
      clearTimeout(timer)
      resolve({ code, stdout, stderr, timedOut })
    }
    const timer = setTimeout(() => {
      timedOut = true
      child.kill()
      finish(null)
    }, o.timeoutMs)
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (d: string) => {
      if (stdout.length < LIMIT) stdout += d
    })
    child.stderr.on('data', (d: string) => {
      if (stderr.length < LIMIT) stderr += d
    })
    child.on('error', (e) => {
      stderr += e.message
      finish(null)
    })
    child.on('close', (code) => finish(code))
    child.stdin.on('error', () => {})
    child.stdin.end(o.input ?? '')
  })
}
