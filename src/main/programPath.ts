import { existsSync, lstatSync } from 'node:fs'
import { extname, win32 } from 'node:path'
import { isAbsoluteWinPath, isNetworkPath } from '../shared/keyPath'

/**
 * Where programs are started from. Windows looks for a bare name ("reg.exe") in the working
 * folder before PATH, and a "." on PATH means the same: a program planted in the folder
 * Fuyplex was opened from would run. So every program gets its full path.
 */

type Env = Record<string, string | undefined>

const IS_WIN = process.platform === 'win32'

/**
 * A single lookup also sees Microsoft Store aliases (WindowsApps\pwsh.exe).
 * These reparse points can deny stat, but lstat sees the alias itself.
 */
export function fileExists(p: string): boolean {
  try {
    return lstatSync(p, { throwIfNoEntry: false }) !== undefined
  } catch {
    return existsSync(p)
  }
}

const system32 = (env: Env): string =>
  win32.join(env.SystemRoot ?? env.WINDIR ?? 'C:\\Windows', 'System32')

/** Full path of a program that ships with Windows. */
export function systemTool(name: string, env: Env = process.env): string {
  return /^powershell(\.exe)?$/i.test(name)
    ? win32.join(system32(env), 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : win32.join(system32(env), name)
}

/** Search each local directory once. Probing a UNC share can send Windows credentials. */
export function pathDirs(env: Env = process.env, win: boolean = IS_WIN): string[] {
  const dirs = (env.PATH ?? env.Path ?? '').split(win ? ';' : ':')
  const local = win
    ? dirs.map((d) => d.trim().replace(/^"(.*)"$/, '$1')).filter((d) => isAbsoluteWinPath(d) && !isNetworkPath(d))
    : dirs.filter((d) => d.startsWith('/'))
  return [...new Set(local)]
}

/**
 * The full path of a bare program name ("wsl.exe"); a name found nowhere stays as it is.
 * node-pty refuses a bare name that also exists in Fuyplex's own working folder ("File not
 * found"): with Fuyplex started in System32 neither WSL nor cmd opened. System32 comes
 * first, as Windows does it: another wsl.exe or bash.exe on PATH does not replace it.
 */
export function programPath(
  exe: string,
  env: Env = process.env,
  exists: (p: string) => boolean = fileExists,
  win: boolean = IS_WIN
): string {
  if (!win || /[\\/]/.test(exe)) return exe
  const names = /\.exe$/i.test(exe) ? [exe] : extname(exe) ? [exe, `${exe}.exe`] : [`${exe}.exe`]
  for (const d of [system32(env), ...pathDirs(env, true)])
    for (const n of names) if (exists(win32.join(d, n))) return win32.join(d, n)
  return exe
}

/** programPath for a program that is started directly: a name found nowhere is an error. */
export function requireProgram(exe: string): string {
  const file = programPath(exe)
  if (IS_WIN && !/[\\/]/.test(file)) throw new Error(`${exe} was not found`)
  return file
}
