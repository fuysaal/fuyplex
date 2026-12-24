import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'
import { systemTool } from '../programPath'
import type { ShellKind } from '../../shared/types'

/** How long WSL may take to translate a path (it may have to start first). */
const WSL_WAIT_MS = 8000

export interface PathContext {
  kind: ShellKind
  /** Arguments that choose the WSL distribution. */
  wslArgs?: readonly string[]
  platform?: NodeJS.Platform
  home?: string
  exists?(p: string): boolean
  /** Runs wsl.exe with these arguments and returns what it prints. */
  wsl?(args: string[]): Promise<string>
}

const runWsl = (args: string[]): Promise<string> =>
  new Promise((resolve, reject) => {
    execFile(
      systemTool('wsl.exe'),
      args,
      { encoding: 'utf8', timeout: WSL_WAIT_MS, windowsHide: true },
      (err, out) => (err ? reject(err) : resolve(out))
    )
  })

// eslint-disable-next-line no-control-regex
const BAD = /[\x00-\x1f\x7f-\x9f"]/

/** A drive path without a device or stream part. */
const isDrivePath = (p: string): boolean => /^[A-Za-z]:\\[^:]*$/.test(p)
const isWslShare = (p: string): boolean => /^\\\\wsl(?:\.localhost|\$)\\[^:]*$/i.test(p)

/** /c/x, /C:/x and /cygdrive/c/x (Git Bash, MSYS2, Cygwin) as C:\x. */
function fromUnixDrive(p: string): string {
  const m = /^\/(?:cygdrive\/)?([A-Za-z]):?(?:\/(.*))?$/.exec(p)
  return m ? `${m[1].toUpperCase()}:\\${(m[2] ?? '').replace(/\//g, '\\')}` : p
}

/**
 * The file a path printed in a local terminal means, as this system names it; null when
 * there is none. The path comes from program output, so it is not trusted: network paths
 * are refused (looking at one would send the user's Windows sign-in to that server).
 */
export async function localPath(
  p: string,
  cwd: string | null,
  ctx: PathContext
): Promise<string | null> {
  const platform = ctx.platform ?? process.platform
  const home = ctx.home ?? homedir()
  const exists = ctx.exists ?? existsSync
  if (!p || p.length > 4096 || BAD.test(p) || /^[\\/]{2}/.test(p)) return null
  if (cwd !== null && (cwd.length > 4096 || BAD.test(cwd))) cwd = null

  if (platform !== 'win32') {
    const full = /^~\//.test(p)
      ? posix.join(home, p.slice(2))
      : p.startsWith('/')
        ? posix.normalize(p)
        : cwd?.startsWith('/')
          ? posix.resolve(cwd, p)
          : null
    return full && exists(full) ? full : null
  }

  if (ctx.kind === 'wsl' && !/^[A-Za-z]:[\\/]/.test(p)) {
    if (p.includes('\\')) return null
    const inHome = p.startsWith('~/')
    if (!inHome && !p.startsWith('/') && !cwd?.startsWith('/')) return null
    const target = inHome ? './' + p.slice(2) : posix.resolve(cwd ?? '/', p)
    const args = [
      ...(ctx.wslArgs ?? []),
      ...(inHome ? ['--cd', '~'] : []),
      '--exec',
      'wslpath',
      '-aw',
      target
    ]
    const out = await (ctx.wsl ?? runWsl)(args).then(
      (s) => s.trim(),
      () => ''
    )
    // wslpath also answers for files that do not exist.
    return (isDrivePath(out) || isWslShare(out)) && exists(out) ? out : null
  }

  const unixLike = ctx.kind === 'gitbash' || ctx.kind === 'bash' || ctx.kind === 'other'
  const native = (s: string): string => (unixLike ? fromUnixDrive(s) : s)
  const base = cwd === null ? null : native(cwd)
  const q = native(p)
  let full: string
  if (/^~[\\/]/.test(q)) full = win32.join(home, q.slice(2))
  else if (/^[A-Za-z]:[\\/]/.test(q)) full = win32.normalize(q)
  else if (base !== null && /^[A-Za-z]:[\\/]/.test(base)) full = win32.resolve(base, q)
  else return null
  return isDrivePath(full) && exists(full) ? full : null
}
